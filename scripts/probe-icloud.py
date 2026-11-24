#!/usr/bin/env python3
"""iCloud CalDAV scratch probe. Read-only unless a write test is selected and confirmed."""

import argparse
import base64
from datetime import datetime, timedelta, timezone
import getpass
import http.client
import json
import re
import sys
import warnings
import xml.etree.ElementTree as ET
from urllib.parse import urljoin, urlsplit
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

ROOT = "https://caldav.icloud.com/"
HOST = re.compile(r"(?:p[0-9]+-)?caldav\.icloud\.com")
DAV = "{DAV:}"
CALDAV = "{urn:ietf:params:xml:ns:caldav}"
RESPONSE_LIMIT = 2 * 1024 * 1024
STRONG_ETAG = re.compile(r'"[\x21\x23-\x7e\x80-\xff]*"')
TEST_TITLE = b"MyCal iCloud test"
EDITED_TITLE = TEST_TITLE + " — edited".encode()


class ProbeError(Exception):
    pass


def checked_url(base, href):
    url = urlsplit(urljoin(base, href))
    host = url.netloc.removesuffix(":443")
    if url.scheme != "https" or not HOST.fullmatch(host) or url.query or url.fragment:
        raise ProbeError("iCloud returned a URL outside the allowed CalDAV hosts.")
    return url._replace(netloc=host).geturl()


def propfind_body(properties):
    root = ET.Element(f"{DAV}propfind")
    prop = ET.SubElement(root, f"{DAV}prop")
    for name in properties:
        ET.SubElement(prop, name)
    return ET.tostring(root, encoding="utf-8")


def dav_request(url, auth, method, body=None, headers=None):
    headers = {**(headers or {}), "Authorization": auth}
    for _ in range(5):
        url = checked_url(ROOT, url)
        target = urlsplit(url)
        conn = http.client.HTTPSConnection(target.hostname, timeout=15)
        try:
            conn.request(method, target.path or "/", body, headers)
            response = conn.getresponse()
            if response.status in (301, 302, 303, 307, 308):
                location = response.getheader("Location")
                if not location:
                    raise ProbeError("iCloud returned a redirect with no target.")
                url = checked_url(url, location)
                continue
            if response.status != 207:
                return url, response.status, response.getheader("DAV", ""), []
            data = response.read(RESPONSE_LIMIT + 1)
            if len(data) > RESPONSE_LIMIT:
                raise ProbeError("iCloud returned a response larger than the probe limit.")
            return url, response.status, response.getheader("DAV", ""), multistatus(data)
        finally:
            conn.close()
    raise ProbeError("iCloud returned too many redirects.")


def propfind(url, auth, depth, properties):
    return dav_request(
        url, auth, "PROPFIND", propfind_body(properties),
        {"Depth": str(depth), "Content-Type": "application/xml"},
    )


def multistatus(data):
    xml = data.decode("utf-8-sig")
    if "<!DOCTYPE" in xml or "\x00" in xml:
        raise ProbeError("iCloud returned an unsupported XML document.")
    root = ET.fromstring(xml)
    if root.tag != f"{DAV}multistatus":
        raise ProbeError("Expected a DAV multistatus response.")
    records = []
    for row in root.findall(f"{DAV}response"):
        props = {}
        for result in row.findall(f"{DAV}propstat"):
            status = (result.findtext(f"{DAV}status") or "").split()
            prop = result.find(f"{DAV}prop")
            if len(status) > 1 and status[1] == "200" and prop is not None:
                props.update({element.tag: element for element in prop})
        records.append((row.findtext(f"{DAV}href"), props))
    return records


def props_at(stage, url, rows):
    expected = url.rstrip("/")
    expected_path = urlsplit(url).path.rstrip("/")
    same_path = 0
    for href, props in rows:
        if not href:
            continue
        found = checked_url(url, href)
        if found.rstrip("/") == expected:
            return props
        if urlsplit(found).path.rstrip("/") == expected_path:
            same_path += 1
    successful = sum(bool(props) for _, props in rows)
    raise ProbeError(
        f"{stage}: iCloud did not return a row for the requested resource "
        f"(HTTP 207, {len(rows)} rows, {successful} with successful properties, "
        f"{same_path} same-path rows on a different host)."
    )


def hrefs(props, name):
    element = props.get(name)
    return [] if element is None else [child.text for child in element.findall(f"{DAV}href") if child.text]


def required_href(base, props, name):
    values = hrefs(props, name)
    if len(values) != 1:
        raise ProbeError(f"Expected one {name.split('}')[-1]} URL from iCloud.")
    return checked_url(base, values[0])


def required_props(stage, url, status, rows):
    if status != 207:
        raise ProbeError(f"{stage}: iCloud refused the property request (HTTP {status}).")
    return props_at(stage, url, rows)


def has_child(props, name, path):
    element = props.get(name)
    return element is not None and element.find(path) is not None


def check_event_range(url, auth, diagnose=False, rename_candidates=None, test_start=None):
    etag = f"{DAV}getetag"
    query = ET.Element(f"{CALDAV}calendar-query")
    ET.SubElement(ET.SubElement(query, f"{DAV}prop"), etag)
    filters = ET.SubElement(query, f"{CALDAV}filter")
    calendar = ET.SubElement(filters, f"{CALDAV}comp-filter", name="VCALENDAR")
    events = ET.SubElement(calendar, f"{CALDAV}comp-filter", name="VEVENT")
    if rename_candidates is None:
        start = datetime.now(timezone.utc)
        end = start + timedelta(days=7)
    else:
        start = test_start or datetime(2026, 11, 25, 12, 30, tzinfo=timezone.utc)
        end = start + timedelta(minutes=30)
    window = ET.SubElement(events, f"{CALDAV}time-range", start=f"{start:%Y%m%dT%H%M%SZ}", end=f"{end:%Y%m%dT%H%M%SZ}")

    def report():
        return dav_request(
            url, auth, "REPORT", ET.tostring(query, encoding="utf-8"),
            {"Depth": "1", "Content-Type": "application/xml"},
        )

    final_url, status, _, rows = report()
    if rename_candidates is not None:
        if status != 207 or final_url != url:
            raise ProbeError("Could not verify the target calendar. Nothing written.")
        parent = url.rstrip("/") + "/"
        for href, props in rows:
            tag = props[etag].text if etag in props else None
            resource = checked_url(parent, href) if href else ""
            name = resource.removeprefix(parent)
            if not (tag and STRONG_ETAG.fullmatch(tag) and resource.startswith(parent)
                    and re.fullmatch(r"[a-zA-Z0-9_-][a-zA-Z0-9._-]*", name)):
                raise ProbeError("Cannot verify the event resource and its version. Nothing written.")
            rename_candidates.append((resource, tag))
    strong = sum(
        STRONG_ETAG.fullmatch((props[etag].text or "").strip()) is not None
        for _, props in rows if etag in props
    )
    result = {
        "reportStatus": status,
        "resourceRows": len(rows) if status == 207 else None,
        "strongETagCount": strong if status == 207 else None,
    }
    if diagnose:
        result["rangeUTC"] = window.attrib
        events.remove(window)
        _, all_status, _, all_rows = report()
        result["noDateFilter"] = {
            "reportStatus": all_status,
            "resourceRows": len(all_rows) if all_status == 207 else None,
        }
    return result


def discover(auth, check_events=False, diagnose=False, rename_candidates=None, create_targets=None, test_start=None, invite_addresses=None):
    principal_property = f"{DAV}current-user-principal"
    result = propfind(urljoin(ROOT, ".well-known/caldav"), auth, 0, [principal_property])
    if result[1] in (404, 405):
        result = propfind(ROOT, auth, 0, [principal_property])
    url, status, _, rows = result
    if status != 207:
        raise ProbeError(f"iCloud refused principal discovery (HTTP {status}).")
    # iCloud can return the principal's row instead of a row for the discovery URL.
    principals = {
        checked_url(url, href)
        for _, props in rows
        for href in hrefs(props, principal_property)
    }
    if len(principals) != 1:
        raise ProbeError("iCloud did not return one current-user-principal URL during discovery.")
    (principal,) = principals

    home_property = f"{CALDAV}calendar-home-set"
    addresses = f"{CALDAV}calendar-user-address-set"
    inbox = f"{CALDAV}schedule-inbox-URL"
    outbox = f"{CALDAV}schedule-outbox-URL"
    principal, status, _, rows = propfind(principal, auth, 0, [home_property, addresses, inbox, outbox])
    props = required_props("Principal lookup", principal, status, rows)
    home = required_href(principal, props, home_property)
    if invite_addresses is not None:
        invite_addresses.extend(address[7:] for address in hrefs(props, addresses) if address.lower().startswith("mailto:"))

    resource_type = f"{DAV}resourcetype"
    privileges = f"{DAV}current-user-privilege-set"
    reports = f"{DAV}supported-report-set"
    components = f"{CALDAV}supported-calendar-component-set"
    properties = [resource_type, privileges, reports, components]
    if create_targets is not None:
        properties.append(f"{DAV}displayname")
    if invite_addresses is not None:
        properties.append(f"{DAV}owner")
    home, status, _, rows = propfind(home, auth, 1, properties)
    required_props("Calendar home listing", home, status, rows)
    calendars = []
    for href, calendar in rows:
        if not has_child(calendar, resource_type, f"{CALDAV}calendar"):
            continue
        if not href:
            raise ProbeError("A calendar in the discovery response has no URL.")
        calendar_url = checked_url(home, href)
        allowed = calendar.get(components)
        event_support = None if allowed is None else any(
            element.get("name") == "VEVENT" for element in allowed.findall(f"{CALDAV}comp")
        )
        if event_support is False:
            continue
        # RFC 6638 advertises scheduling on an OPTIONS response, not a PROPFIND response.
        _, status, dav, _ = dav_request(calendar_url, auth, "OPTIONS")
        capabilities = {value.strip() for value in dav.split(",")}
        entry = {
            "listsEventSupport": event_support,
            "optionsStatus": status,
            "listsAutoScheduling": "calendar-auto-schedule" in capabilities if 200 <= status < 300 else None,
            "listsWriteContent": None if privileges not in calendar else has_child(
                calendar, privileges, f"{DAV}privilege/{DAV}write-content"
            ),
            "listsCollectionSync": None if reports not in calendar else has_child(
                calendar, reports, f"{DAV}supported-report/{DAV}report/{DAV}sync-collection"
            ),
        }
        if check_events or diagnose or rename_candidates is not None:
            entry["rangeRead"] = check_event_range(calendar_url, auth, diagnose, rename_candidates, test_start)
            if rename_candidates is not None and entry["rangeRead"]["resourceRows"] and entry["listsWriteContent"] is not True:
                raise ProbeError("The matching calendar does not advertise write-content. Nothing written.")
        if create_targets is not None and event_support and entry["listsWriteContent"]:
            label = calendar.get(f"{DAV}displayname")
            eligible = True
            if invite_addresses is not None:
                owners = hrefs(calendar, f"{DAV}owner")
                eligible = len(owners) == 1 and entry["listsAutoScheduling"] is True and (
                    urlsplit(checked_url(home, owners[0])).path.rstrip("/") == urlsplit(principal).path.rstrip("/")
                )
            if eligible and label is not None and label.text:
                create_targets.append((label.text, calendar_url))
        calendars.append(entry)

    return {
        "schedulingAddressCount": len(hrefs(props, addresses)),
        "listsInbox": bool(hrefs(props, inbox)),
        "listsOutbox": bool(hrefs(props, outbox)),
        "eventCalendarCandidates": calendars,
    }


def matches_time(line, key, utc_time):
    head, _, value = line.partition(b":")
    if head == key:
        return value == utc_time.strftime("%Y%m%dT%H%M%SZ").encode()
    prefix = key + b";TZID="
    if not head.startswith(prefix):
        return False
    zone = head[len(prefix):].decode("ascii").strip('"')
    try:
        return value == utc_time.astimezone(ZoneInfo(zone)).strftime("%Y%m%dT%H%M%S").encode()
    except (ZoneInfoNotFoundError, ValueError):
        return False


def renamed_event(data):
    # Inspect unfolded lines, but send the original bytes except for the one summary.
    lines = re.sub(rb"\r?\n[ \t]", b"", data).splitlines()
    upper = [line.upper() for line in lines]
    if upper.count(b"BEGIN:VEVENT") != 1 or upper.count(b"END:VEVENT") != 1:
        raise ProbeError("Expected a single event. Nothing written.")
    event = lines[upper.index(b"BEGIN:VEVENT") + 1:upper.index(b"END:VEVENT")]
    fields = {}
    for line in event:
        key = re.split(rb"[:;]", line, maxsplit=1)[0].upper()
        if not re.fullmatch(rb"[A-Z0-9-]+", key):
            raise ProbeError("Unexpected event field. Nothing written.")
        fields.setdefault(key, []).append(line)
    forbidden = {b"ATTENDEE", b"ORGANIZER", b"RRULE", b"RDATE", b"EXRULE", b"EXDATE", b"RECURRENCE-ID"}
    start = datetime(2026, 11, 25, 12, 30, tzinfo=timezone.utc)
    summary = b"SUMMARY:" + TEST_TITLE
    failed = [key.decode() + " present" for key in sorted(forbidden.intersection(fields))]
    if b"STATUS:CANCELLED" in upper:
        failed.append("cancelled event")
    if upper[:1] != [b"BEGIN:VCALENDAR"] or upper[-1:] != [b"END:VCALENDAR"]:
        failed.append("VCALENDAR boundaries")
    if any(line != b"BEGIN:VALARM" for line in fields.get(b"BEGIN", [])):
        failed.append("unexpected nested component")
    if any(line.startswith(b"METHOD:") for line in upper):
        failed.append("METHOD present")
    summaries = fields.get(b"SUMMARY", [])
    pattern = rb"(?m)^" + re.escape(summary) + rb"(?=\r?$)"
    if len(summaries) != 1:
        failed.append(f"SUMMARY count {len(summaries)} (including nested components)")
    elif summaries[0] != summary:
        failed.append("SUMMARY parameters or value differ")
    elif len(re.findall(pattern, data)) != 1:
        failed.append("no unique literal SUMMARY line")
    for key, expected in ((b"DTSTART", start), (b"DTEND", start + timedelta(minutes=30))):
        values = fields.get(key, [])
        if len(values) != 1:
            failed.append(f"{key.decode()} count {len(values)}")
        elif not matches_time(values[0], key, expected):
            failed.append(f"{key.decode()} time or format differs")
    if failed:
        raise ProbeError("Rename refused: " + "; ".join(failed) + ". Nothing written.")
    return re.sub(pattern, b"SUMMARY:" + EDITED_TITLE, data, count=1)


def rename_test(auth, candidates):
    if len(candidates) != 1:
        raise ProbeError("Expected exactly one event overlapping the test time across the calendars. Nothing written.")
    url, tag = candidates[0]
    target = urlsplit(checked_url(ROOT, url))
    conn = http.client.HTTPSConnection(target.hostname, timeout=15)
    try:
        headers = {"Authorization": auth}
        conn.request("GET", target.path, headers=headers)
        res = conn.getresponse()
        if res.status != 200 or res.getheader("ETag") != tag:
            raise ProbeError(f"Could not confirm the event version (GET {res.status}). Nothing written.")
        data = res.read(RESPONSE_LIMIT + 1)
        if len(data) > RESPONSE_LIMIT:
            raise ProbeError("Event is larger than the probe limit. Nothing written.")
        body = renamed_event(data)
        if input("Rename MyCal iCloud test (25 Nov, 13:30–14:00 CET) to MyCal iCloud test — edited? Type RENAME: ") != "RENAME":
            raise ProbeError("Cancelled. Nothing written.")
        # A redirect or timeout after a PUT is not permission to send it again.
        try:
            conn.request("PUT", target.path, body, {**headers, "If-Match": tag, "Content-Type": "text/calendar; charset=utf-8"})
            status = conn.getresponse().status
        except (OSError, http.client.HTTPException):
            raise ProbeError("PUT outcome unknown. Check iCloud.com before doing anything else.") from None
        if status == 412:
            raise ProbeError("The event changed before the write. iCloud rejected the rename.")
        if status not in (200, 204):
            raise ProbeError(f"Unexpected PUT status {status}. Check iCloud.com; no retry was sent.")
        print(f"iCloud accepted the rename (HTTP {status}). Verify the title on iCloud.com.")
    finally:
        conn.close()


def scratch_request(auth, url, method, headers=None, body=None):
    target = urlsplit(checked_url(ROOT, url))
    conn = http.client.HTTPSConnection(target.hostname, timeout=15)
    try:
        conn.request(method, target.path, body, {**(headers or {}), "Authorization": auth})
        res = conn.getresponse()
        data = res.read(RESPONSE_LIMIT + 1) if method == "GET" and res.status == 200 else b""
        if len(data) > RESPONSE_LIMIT:
            raise ProbeError("Event exceeds the probe limit. No delete attempted.")
        return res.status, res.getheader("ETag"), data
    except (OSError, http.client.HTTPException):
        raise ProbeError(f"{method} did not complete. Check iCloud.com; no retry was sent.") from None
    finally:
        conn.close()


def choose_calendar(targets):
    if not targets:
        raise ProbeError("No named writable event calendar found. Nothing written.")
    for i, (label, _) in enumerate(targets, 1):
        print(f"{i}: {ascii(label)}")
    choice = input("Scratch calendar number: ")
    if choice not in {str(i) for i in range(1, len(targets) + 1)}:
        raise ProbeError("No calendar selected. Nothing written.")
    return targets[int(choice) - 1][1]


def create_scratch(auth, calendar, kind, organizer=None, guest=None):
    uid = uuid4().hex
    title = f"MyCal {kind} test {uid[:8]}"
    url = calendar.rstrip("/") + f"/{uid}.ics"
    now = datetime.now(timezone.utc)
    start = (now + timedelta(days=1)).replace(hour=12, minute=0, second=0)
    body = "\r\n".join([
        "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MyCal//Scratch probe//EN", "BEGIN:VEVENT",
        f"UID:{uid}", f"DTSTAMP:{now:%Y%m%dT%H%M%SZ}", f"DTSTART:{start:%Y%m%dT%H%M%SZ}",
        f"DTEND:{start + timedelta(minutes=30):%Y%m%dT%H%M%SZ}", f"SUMMARY:{title}",
        *([] if guest is None else [f"ORGANIZER:mailto:{organizer}", f"ATTENDEE;RSVP=TRUE;PARTSTAT=NEEDS-ACTION:mailto:{guest}"]),
        "END:VEVENT", "END:VCALENDAR", "",
    ]).encode()
    action = "CREATE" if guest is None else "SEND ONE"
    warning = "" if guest is None else f" iCloud may send a real invitation from {organizer} to {guest}."
    if input(f"Create {title} on {start:%Y-%m-%d} at 12:00 UTC?{warning} Type {action}: ") != action:
        raise ProbeError("Cancelled. Nothing written.")
    status, created_tag, _ = scratch_request(auth, url, "PUT", {"If-None-Match": "*", "Content-Type": "text/calendar; charset=utf-8"}, body)
    if status != 201:
        raise ProbeError(f"Unexpected create status {status}. Check iCloud.com; no delete or retry attempted.")
    return url, uid, title, created_tag


def invite_test(auth, targets, addresses):
    calendar = choose_calendar(targets)
    email = re.compile(r"[a-zA-Z0-9._+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+")
    senders = sorted({a for a in addresses if email.fullmatch(a)})
    if not senders:
        raise ProbeError("No usable organizer email advertised. Nothing written.")
    for i, sender in enumerate(senders, 1):
        print(f"{i}: {sender}")
    choice = input("Organizer address number: ")
    if choice not in {str(i) for i in range(1, len(senders) + 1)}:
        raise ProbeError("No organizer selected. Nothing written.")
    guest = input("Address of ONE separate test account you control: ").strip()
    if not email.fullmatch(guest) or guest.lower() in {a.lower() for a in addresses}:
        raise ProbeError("Expected a single, separate test address. Nothing written.")
    _, _, title, _ = create_scratch(auth, calendar, "invitation", senders[int(choice)-1], guest)
    print(f"Create HTTP 201. Check {title} in the organizer calendar and guest calendar or inbox. Do not rerun to check delivery.")


def create_delete_test(auth, targets):
    url, uid, title, created_tag = create_scratch(auth, choose_calendar(targets), "create-delete")
    status, tag, data = scratch_request(auth, url, "GET")
    lines = re.sub(rb"\r?\n[ \t]", b"", data).splitlines()
    keys = {re.split(rb"[:;]", line, maxsplit=1)[0].upper() for line in lines}
    if (status != 200 or not STRONG_ETAG.fullmatch(tag or "") or (created_tag and created_tag != tag)
        or lines.count(b"BEGIN:VEVENT") != 1 or f"UID:{uid}".encode() not in lines
        or f"SUMMARY:{title}".encode() not in lines
        or keys.intersection({b"ATTENDEE", b"ORGANIZER", b"METHOD", b"RRULE", b"RDATE", b"RECURRENCE-ID"})):
        raise ProbeError("Created the event but could not verify it. No delete attempted.")
    if input(f"Created (201). Refresh iCloud.com. Only after you see {title}, type DELETE: ") != "DELETE":
        raise ProbeError("Stopped. The new scratch event was not deleted.")
    status, _, _ = scratch_request(auth, url, "DELETE", {"If-Match": tag})
    if status not in (200, 204):
        raise ProbeError(f"Unexpected delete status {status}. Check iCloud.com; no retry attempted.")
    after, _, _ = scratch_request(auth, url, "GET")
    print(f"Delete HTTP {status}; read-back HTTP {after}. Refresh iCloud.com to confirm disappearance.")
    if after not in (404, 410):
        raise ProbeError("Could not verify deletion. No retry attempted.")


SERIES_START = datetime(2026, 11, 25, 14, tzinfo=timezone.utc)


def middle_occurrence(data):
    # Leave the original series and its time zone bytes intact. Only append an override.
    newline = b"\r\n" if b"\r\n" in data else b"\n"
    lines = data.splitlines()
    if (not lines or lines[0] != b"BEGIN:VCALENDAR" or lines[-1] != b"END:VCALENDAR"
        or lines.count(b"BEGIN:VEVENT") != 1 or lines.count(b"END:VEVENT") != 1):
        raise ProbeError("Expected one unmodified series. Nothing written.")
    unfolded = re.sub(rb"\r?\n[ \t]", b"", data).upper().splitlines()
    if unfolded.count(b"BEGIN:VEVENT") != 1 or unfolded.count(b"END:VEVENT") != 1:
        raise ProbeError("Expected one event component. Nothing written.")
    master = lines[lines.index(b"BEGIN:VEVENT") + 1:lines.index(b"END:VEVENT")]
    logical = re.sub(rb"\n[ \t]", b"", b"\n".join(master)).splitlines()
    def keys_of(content):
        return {re.split(rb"[:;]", line, maxsplit=1)[0].upper() for line in content}
    blocked = keys_of(unfolded) & {b"ATTENDEE", b"ORGANIZER", b"METHOD"}
    # RDATE inside VTIMEZONE describes clock transitions, not extra event occurrences.
    blocked.update(keys_of(logical) & {b"RECURRENCE-ID", b"EXDATE", b"RDATE", b"EXRULE"})
    if b"STATUS:CANCELLED" in unfolded:
        blocked.add(b"STATUS:CANCELLED")
    if blocked:
        names = ", ".join(key.decode() for key in sorted(blocked))
        raise ProbeError(f"Series refused: {names} present. Nothing written.")
    def field(key):
        found = [line for line in logical if re.split(rb"[:;]", line, maxsplit=1)[0].upper() == key]
        if len(found) != 1 or master.count(found[0]) != 1:
            raise ProbeError(f"Expected one plain {key.decode()} field. Nothing written.")
        return found[0]
    title = field(b"SUMMARY")
    if title != b"SUMMARY:MyCal recurrence test" or not field(b"UID").startswith(b"UID:"):
        raise ProbeError("Series identity or title differs. Nothing written.")
    rule = field(b"RRULE")
    parts = rule.removeprefix(b"RRULE:").split(b";")
    if b"FREQ=DAILY" not in parts or len(parts) != len(set(parts)):
        raise ProbeError("Expected daily recurrence. Nothing written.")
    ends = [p for p in parts if p not in (b"FREQ=DAILY", b"INTERVAL=1") and not re.fullmatch(rb"WKST=(MO|TU|WE|TH|FR|SA|SU)", p)]
    if len(ends) != 1:
        raise ProbeError("Unexpected recurrence rule. Nothing written.")
    if ends[0] != b"COUNT=3":
        match = re.fullmatch(rb"UNTIL=(\d{8}T\d{6}Z)", ends[0])
        if not match or not b"20261127T140000Z" <= match[1] < b"20261128T140000Z":
            raise ProbeError("Expected recurrence ending after three occurrences. Nothing written.")
    start, end = field(b"DTSTART"), field(b"DTEND")
    if not matches_time(start, b"DTSTART", SERIES_START) or not matches_time(end, b"DTEND", SERIES_START + timedelta(minutes=30)):
        raise ProbeError("Series time differs. Nothing written.")
    def next_day(line):
        head, value = line.rsplit(b":", 1)
        if not value.startswith(b"20261125T"):
            raise ProbeError("Unsupported local date. Nothing written.")
        return head + b":20261126" + value[8:]
    middle_start = next_day(start)
    if not matches_time(middle_start, b"DTSTART", SERIES_START + timedelta(days=1)):
        raise ProbeError("Unsupported time zone transition. Nothing written.")
    changes = {start: middle_start, end: next_day(end), title: title + " — edited".encode(),
               field(b"DTSTAMP"): datetime.now(timezone.utc).strftime("DTSTAMP:%Y%m%dT%H%M%SZ").encode()}
    override = [b"BEGIN:VEVENT", middle_start.replace(b"DTSTART", b"RECURRENCE-ID", 1)]
    override.extend(changes.get(line, line) for line in master if line != rule)
    override.append(b"END:VEVENT")
    pos = data.rindex(b"END:VCALENDAR")
    return data[:pos] + newline.join(override) + newline + data[pos:]


def recurrence_test(auth, candidates):
    if len(candidates) != 1:
        raise ProbeError("Expected exactly one candidate at the middle occurrence's time. Nothing written.")
    url, tag = candidates[0]
    status, fresh_tag, data = scratch_request(auth, url, "GET")
    if status != 200 or tag != fresh_tag or not STRONG_ETAG.fullmatch(tag):
        raise ProbeError("Could not confirm the series version. Nothing written.")
    body = middle_occurrence(data)
    if input("Rename only the 26 Nov occurrence of MyCal recurrence test? Type EDIT ONE: ") != "EDIT ONE":
        raise ProbeError("Cancelled. Nothing written.")
    status, _, _ = scratch_request(auth, url, "PUT", {"If-Match": tag, "Content-Type": "text/calendar; charset=utf-8"}, body)
    if status not in (200, 204):
        raise ProbeError(f"Occurrence edit returned HTTP {status}. Check iCloud.com; no retry sent.")
    print(f"Occurrence edit HTTP {status}. Verify all three titles on iCloud.com.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-events", action="store_true", help="Check event resource ETags for the next seven days.")
    parser.add_argument("--diagnose-range", action="store_true", help="Compare the seven-day query with all event dates (ETags only).")
    parser.add_argument("--rename-test", action="store_true", help="Verify and conditionally rename the agreed scratch event once.")
    parser.add_argument("--create-delete-test", action="store_true", help="Create and delete a new guest-free scratch event with confirmation.")
    parser.add_argument("--edit-one-test", action="store_true", help="Rename only the middle occurrence of the scratch series.")
    parser.add_argument("--invite-test", action="store_true", help="Create one meeting with one approved scratch guest.")
    args = parser.parse_args()
    if (args.invite_test or args.rename_test or args.create_delete_test or args.edit_one_test) and sum(vars(args).values()) != 1:
        parser.error("Use each write test on its own.")
    if not sys.stdin.isatty() or not sys.stderr.isatty():
        raise ProbeError("Run the probe in a terminal so the password can be hidden.")
    email = input("Scratch Apple Account email: ").strip()
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        try:
            password = getpass.getpass("App-specific password: ")
        except getpass.GetPassWarning:
            raise ProbeError("The terminal could not hide the password.") from None
    if not email or ":" in email or not password:
        raise ProbeError("Enter the scratch account email and app-specific password.")
    auth = "Basic " + base64.b64encode(f"{email}:{password}".encode()).decode("ascii")
    if args.invite_test:
        targets, addresses = [], []
        discover(auth, create_targets=targets, invite_addresses=addresses)
        invite_test(auth, targets, addresses)
    elif args.edit_one_test:
        candidates = []
        discover(auth, rename_candidates=candidates, test_start=SERIES_START + timedelta(days=1))
        recurrence_test(auth, candidates)
    elif args.create_delete_test:
        targets = []
        discover(auth, create_targets=targets)
        create_delete_test(auth, targets)
    elif args.rename_test:
        candidates = []
        discover(auth, rename_candidates=candidates)
        rename_test(auth, candidates)
    else:
        print(json.dumps(discover(auth, args.check_events, args.diagnose_range), indent=2))


if __name__ == "__main__":
    try:
        main()
    except ProbeError as error:
        sys.exit(str(error))
    except (OSError, http.client.HTTPException, ValueError, ET.ParseError, EOFError):
        sys.exit("iCloud discovery failed: the connection or response could not be read.")
