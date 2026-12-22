use super::*;
use crate::{
    ics::{self, Calendar, Property},
    items,
    queue::Pending,
    repeat,
};
use chrono::{DateTime, NaiveDate, Utc};

fn fingerprint(body: &str) -> String {
    use std::fmt::Write;
    let mut hex = String::with_capacity(64);
    for byte in Sha256::digest(body.as_bytes()) {
        write!(&mut hex, "{byte:02x}").unwrap()
    }
    hex
}

pub fn resource_name(uid: &str) -> String {
    format!("{}.ics", fingerprint(uid))
}

fn when(key: &str, value: &str, zone: Option<&str>) -> Result<String> {
    if value.len() == 10 {
        return Ok(format!(
            "{key};VALUE=DATE:{}",
            value.parse::<NaiveDate>()?.format("%Y%m%d")
        ));
    }
    let at = DateTime::parse_from_rfc3339(value)?;
    if let Some(zone) = zone {
        let tz = zone.parse::<chrono_tz::Tz>()?;
        Ok(format!(
            "{key};TZID={tz}:{}",
            at.with_timezone(&tz).format("%Y%m%dT%H%M%S")
        ))
    } else {
        Ok(format!("{key}:{}", at.to_utc().format("%Y%m%dT%H%M%SZ")))
    }
}

fn render(lines: &[String]) -> Result<String> {
    let mut output = String::new();
    for line in lines {
        ensure!(
            !line.contains(['\r', '\n', '\0']),
            "Invalid calendar property"
        );
        let mut bytes = 0;
        for c in line.chars() {
            if bytes + c.len_utf8() > 75 {
                output.push_str("\r\n ");
                bytes = 1
            }
            output.push(c);
            bytes += c.len_utf8();
        }
        output.push_str("\r\n");
    }
    Ok(output)
}

fn changed(
    lines: &mut Vec<String>,
    fields: &Value,
    old: Option<&Value>,
    email: &str,
) -> Result<()> {
    ensure!(
        fields["special"].is_null(),
        "iCloud does not support this event type."
    );
    let differs = |key: &str| old.is_none_or(|o| o[key] != fields[key]);
    let timing = ["start", "end", "allDay"].iter().any(|key| differs(key));
    let mut add = vec![format!("DTSTAMP:{}", Utc::now().format("%Y%m%dT%H%M%SZ"))];
    let mut remove = HashSet::from(["DTSTAMP"]);
    if timing {
        remove.extend(["DTSTART", "DTEND", "DURATION"]);
        let zone = if fields["repeat"].is_object() || fields["series"].is_object() {
            Some(
                fields["timeZone"]
                    .as_str()
                    .map(str::to_owned)
                    .unwrap_or(iana_time_zone::get_timezone()?),
            )
        } else {
            None
        };
        for (field, key) in [("start", "DTSTART"), ("end", "DTEND")] {
            add.push(when(key, text(fields, field), zone.as_deref())?)
        }
    }
    for (field, key) in [
        ("title", "SUMMARY"),
        ("location", "LOCATION"),
        ("description", "DESCRIPTION"),
    ] {
        if differs(field) {
            remove.insert(key);
            if !text(fields, field).is_empty() {
                add.push(format!("{key}:{}", ics::escape(text(fields, field))))
            }
        }
    }
    if differs("busy") {
        remove.insert("TRANSP");
        add.push(format!(
            "TRANSP:{}",
            if fields["busy"] == true {
                "OPAQUE"
            } else {
                "TRANSPARENT"
            }
        ));
    }
    if let Some(rule) = fields.get("repeat") {
        remove.insert("RRULE");
        if !rule.is_null() {
            add.push(format!(
                "RRULE:{}",
                repeat::encode(rule, fields["allDay"] == true)?
            ))
        } else {
            remove.extend(["RDATE", "EXDATE"]);
        }
    }
    if let Some(series) = fields.get("series") {
        for line in items(&series["lines"]) {
            let raw = line.as_str().context(INVALID)?;
            ensure!(
                raw.starts_with("RRULE:") || raw.starts_with("RDATE:") || raw.starts_with("RDATE;"),
                INVALID
            );
            add.push(raw.into());
        }
        for skip in items(&series["skipped"]) {
            add.push(when("EXDATE", skip.as_str().context(INVALID)?, None)?)
        }
    }
    let guests = fields["guests"].as_array().filter(|_| differs("guests"));
    let mut addresses = HashSet::new();
    let mut organizer = false;
    let mut nested = false;
    lines.retain(|line| {
        if line.starts_with("BEGIN:") {
            nested = true
        }
        if line.starts_with("END:") {
            nested = false
        }
        if nested {
            return true;
        }
        let Some(p) = Property::parse(line) else {
            return true;
        };
        if p.name == "ORGANIZER" {
            organizer = true
        }
        if p.name == "ATTENDEE" {
            if let (Some(list), Some(address)) = (guests, p.address()) {
                if address != email
                    && !list
                        .iter()
                        .any(|v| v.as_str().is_some_and(|s| s.eq_ignore_ascii_case(&address)))
                {
                    return false;
                }
                addresses.insert(address);
            }
        }
        if differs("location")
            && (p.name == "X-APPLE-STRUCTURED-LOCATION" || p.name.starts_with("X-APPLE-TRAVEL-"))
        {
            return false;
        }
        !remove.contains(p.name.as_str())
    });
    if let Some(list) = guests {
        if !list.is_empty() && !organizer {
            add.push(format!("ORGANIZER:mailto:{email}"))
        }
        for entry in list {
            let address = entry.as_str().context("Invalid attendee")?.to_lowercase();
            ensure!(
                address.contains('@') && !address.contains([';', ',', ':', '\n', '\r']),
                "Invalid attendee"
            );
            if addresses.insert(address.clone()) {
                add.push(format!(
                    "ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:{address}"
                ))
            }
        }
    }
    let index = lines
        .iter()
        .position(|s| s.starts_with("BEGIN:"))
        .unwrap_or(lines.len());
    lines.splice(index..index, add);
    Ok(())
}

pub fn fresh(uid: &str, fields: &Value, email: &str) -> Result<String> {
    let mut lines = vec![
        "BEGIN:VCALENDAR".into(),
        "VERSION:2.0".into(),
        "PRODID:-//MyCal//MyCal Calendar//EN".into(),
        "BEGIN:VEVENT".into(),
        format!("UID:{}", ics::escape(uid)),
    ];
    let mut props = vec![];
    changed(&mut props, fields, None, email)?;
    lines.extend(props);
    lines.extend(["END:VEVENT".into(), "END:VCALENDAR".into()]);
    render(&lines)
}

fn patch(
    data: &str,
    slot: Option<&str>,
    update: impl FnOnce(&mut Vec<String>) -> Result<()>,
) -> Result<String> {
    let mut lines = ics::unfold(data);
    let calendar = Calendar::parse(data)?;
    let mut spans = vec![];
    let mut begin = None;
    for (i, line) in lines.iter().enumerate() {
        if line.eq_ignore_ascii_case("BEGIN:VEVENT") {
            begin = Some(i + 1)
        }
        if line.eq_ignore_ascii_case("END:VEVENT") {
            spans.push((begin.take().context(INVALID)?, i))
        }
    }
    ensure!(spans.len() == calendar.events.len(), INVALID);
    let mut selected = None;
    let mut master = None;
    for (event, span) in calendar.events.iter().zip(spans) {
        let key = event.slot()?;
        if key.is_none() {
            ensure!(master.replace(span).is_none(), INVALID)
        }
        if key.as_deref() == slot {
            ensure!(selected.replace(span).is_none(), INVALID)
        }
    }
    if let Some((from, to)) = selected {
        let mut props = lines[from..to].to_vec();
        update(&mut props)?;
        lines.splice(from..to, props);
    } else {
        let key = slot.context(INVALID)?;
        let (from, to) = master.context(INVALID)?;
        let mut props = lines[from..to]
            .iter()
            .filter(|s| {
                !["RRULE", "EXDATE", "RDATE"]
                    .iter()
                    .any(|prefix| s.starts_with(prefix))
            })
            .cloned()
            .collect::<Vec<_>>();
        props.insert(0, when("RECURRENCE-ID", key, None)?);
        update(&mut props)?;
        props.insert(0, "BEGIN:VEVENT".into());
        props.push("END:VEVENT".into());
        lines.splice(to + 1..to + 1, props);
    }
    render(&lines)
}

impl Session {
    pub async fn read(&self, source: &str, name: &str) -> Result<Option<(String, String)>> {
        let url = member(&self.collection(source)?.url, name)?;
        let reply = response(self.dav.request("GET", &url)?).await?;
        if reply.status() == 404 {
            return Ok(None);
        }
        let reply = accepted(reply, &[200]).await?;
        let tag = reply
            .headers()
            .get("etag")
            .context(CHANGED)?
            .to_str()?
            .to_owned();
        ensure!(strong(&tag), CHANGED);
        Ok(Some((tag, body(reply).await?)))
    }

    pub async fn conditional(
        &self,
        source: &str,
        name: &str,
        tag: Option<&str>,
        data: Option<&str>,
    ) -> Result<()> {
        let collection = self.collection(source)?;
        let url = member(&collection.url, name)?;
        let mut req = if let Some(value) = data {
            ensure!(
                if tag.is_none() {
                    collection.create
                } else {
                    collection.edit
                },
                "This calendar is read-only."
            );
            self.dav
                .request("PUT", &url)?
                .header("Content-Type", "text/calendar; charset=utf-8")
                .body(value.to_owned())
        } else {
            ensure!(
                collection.remove && tag.is_some(),
                "This calendar does not allow deletes."
            );
            self.dav.request("DELETE", &url)?
        };
        if let Some(rev) = tag {
            ensure!(strong(rev), CHANGED);
            req = req.header("If-Match", rev)
        } else {
            req = req.header("If-None-Match", "*")
        }
        accepted(response(req).await?, &[200, 201, 204]).await?;
        Ok(())
    }

    pub async fn perform(
        &self,
        row: &mut Pending,
        keep: impl Fn(&Pending) -> Result<()>,
    ) -> Result<()> {
        let w = &row.write;
        let target = row.target();
        let source = row.source().to_owned();
        let create = w["kind"] == "create";
        let delete = w["kind"] == "delete";
        let uid = text(&w["icloud"], "uid");
        ensure!(!uid.is_empty(), CHANGED);
        let (name, slot) = text(target, "id")
            .split_once('/')
            .map_or((text(target, "id"), None), |(name, key)| (name, Some(key)));
        let name = if create {
            resource_name(uid)
        } else {
            name.into()
        };
        let before = self.read(&source, &name).await?;
        let revision = target["revision"].as_str().map(str::to_owned);
        if w["icloud"]["attempt"].is_object() {
            let sent = &w["icloud"]["attempt"]["digest"];
            if let Some((_, data)) = &before {
                if sent == &fingerprint(data) {
                    return Ok(());
                }
            } else if delete && sent.is_null() {
                return Ok(());
            }
            // An absent create might already have been deleted. Only an unchanged
            // pre-existing revision proves that a conditional edit did not land.
            ensure!(
                !create && before.as_ref().is_some_and(|(tag,_)|Some(tag)==revision.as_ref()),
                "iCloud may have applied this change. Refresh and check the calendar before trying again."
            );
        } else if create {
            ensure!(before.is_none(), CHANGED);
        }
        let collection = self.collection(&source)?;
        let data = if create {
            ensure!(
                items(&target["fields"]["guests"]).is_empty()
                    || (collection.invite
                        && target["fields"]["notifyGuests"] == true
                        && target["fields"]["repeat"].is_null()),
                "This iCloud calendar cannot send these invitations from MyCal."
            );
            Some(fresh(uid, &target["fields"], &self.dav.email)?)
        } else {
            let (tag, data) = before.context(CHANGED)?;
            ensure!(revision.as_ref() == Some(&tag), CHANGED);
            let calendar = Calendar::parse(&data)?;
            ensure!(
                !calendar.events.is_empty()
                    && calendar
                        .events
                        .iter()
                        .all(|e| e.value("UID") == uid && e.all("UID").len() == 1),
                CHANGED
            );
            let scheduled = calendar
                .events
                .iter()
                .any(|e| e.prop("ATTENDEE").is_some() || e.prop("ORGANIZER").is_some());
            if scheduled || !items(&target["fields"]["guests"]).is_empty() {
                let changes = if delete { target } else { &target["fields"] };
                ensure!(
                    collection.invite
                        && changes["notifyGuests"] == true
                        && changes["repeat"].is_null()
                        && calendar.events.iter().all(|e| !e.recurring()
                            && (!scheduled
                                || e.prop("ORGANIZER")
                                    .filter(|org| matches!(
                                        org.param("SCHEDULE-AGENT"),
                                        "" | "SERVER"
                                    ))
                                    .and_then(Property::address)
                                    .is_some_and(|email| self.addresses.contains(&email)))),
                    "This iCloud meeting cannot be changed by this account in MyCal."
                );
            }
            let single = slot.filter(|_| target["scope"] == "this");
            if delete {
                if let Some(slot) = single {
                    let mut lines = ics::unfold(&data);
                    let mut index = 0;
                    let mut omit = false;
                    lines.retain(|line| {
                        if line.eq_ignore_ascii_case("BEGIN:VEVENT") {
                            omit = calendar
                                .events
                                .get(index)
                                .is_some_and(|e| e.slot().ok().flatten().as_deref() == Some(slot));
                            index += 1;
                        }
                        let keep = !omit;
                        if line.eq_ignore_ascii_case("END:VEVENT") {
                            omit = false
                        }
                        keep
                    });
                    Some(patch(&render(&lines)?, None, |lines| {
                        lines.push(when("EXDATE", slot, None)?);
                        Ok(())
                    })?)
                } else {
                    None
                }
            } else {
                let mut old = target["previous"].clone();
                let mut next = target["fields"].clone();
                if single.is_some() {
                    ensure!(
                        next.get("repeat").is_none(),
                        "Change the repeat rule for the whole series."
                    );
                    old["start"] = Value::Null;
                } else if slot.is_some()
                    && (old["start"] != next["start"] || old["end"] != next["end"])
                {
                    let master = calendar
                        .import()?
                        .into_iter()
                        .find(|e| e["uid"] == uid)
                        .context(INVALID)?;
                    for key in ["start", "end"] {
                        let delta = repeat::wall_shift(&old, &next, key)?;
                        let original = text(&master, key);
                        next[key] = if original.len() == 10 {
                            json!((original.parse::<NaiveDate>()?
                                + chrono::TimeDelta::seconds(delta))
                            .to_string())
                        } else {
                            json!(crate::iso(crate::time(original)? + delta * 1000)?)
                        };
                        old[key] = master[key].clone();
                    }
                }
                Some(patch(&data, single, |lines| {
                    changed(lines, &next, Some(&old), &self.dav.email)
                })?)
            }
        };
        row.write["icloud"]["attempt"] = json!({"digest":data.as_deref().map(fingerprint)});
        keep(row)?;
        let result = self
            .conditional(&source, &name, revision.as_deref(), data.as_deref())
            .await;
        if result
            .as_ref()
            .is_err_and(|e| crate::network::status(e) == Some(429))
        {
            // A throttle explicitly refuses the write, unlike a lost response.
            row.write["icloud"]
                .as_object_mut()
                .context(INVALID)?
                .remove("attempt");
            keep(row)?;
        }
        result
    }

    pub async fn repeat(&self, source: &str, id: &str) -> Result<Value> {
        let name = id.split('/').next().context(INVALID)?;
        let (_, data) = self.read(source, name).await?.context(CHANGED)?;
        let calendar = Calendar::parse(&data)?;
        let master = calendar
            .events
            .iter()
            .find(|e| e.prop("RECURRENCE-ID").is_none())
            .context(INVALID)?;
        if !master.recurring() {
            return Ok(Value::Null);
        }
        let lines: Vec<_> = master
            .props
            .iter()
            .filter(|p| matches!(p.name.as_str(), "RRULE" | "RDATE"))
            .map(|p| p.line.clone())
            .collect();
        Ok(repeat::decode(
            &lines,
            NaiveDate::parse_from_str(
                master.value("DTSTART").get(..8).context(INVALID)?,
                "%Y%m%d",
            )?,
        ))
    }

    pub async fn respond(
        &self,
        source: &str,
        id: &str,
        revision: &str,
        reply: &str,
        all: bool,
    ) -> Result<()> {
        let c = self.collection(source)?;
        ensure!(
            c.reply && c.edit,
            "The iCloud account cannot answer this invitation."
        );
        let (name, key) = id.split_once('/').map_or((id, None), |(n, k)| (n, Some(k)));
        let (tag, data) = self.read(source, name).await?.context(CHANGED)?;
        ensure!(tag == revision, CHANGED);
        let status = match reply {
            "accepted" => "ACCEPTED",
            "declined" => "DECLINED",
            "maybe" => "TENTATIVE",
            _ => anyhow::bail!("Invalid reply"),
        };
        let cal = Calendar::parse(&data)?;
        let slot = key.filter(|_| !all);
        let mut slots = vec![slot.map(str::to_owned)];
        if all {
            for event in &cal.events {
                if let Some(key) = event.slot()? {
                    if !event.cancelled()
                        && event.all("ATTENDEE").iter().any(|a| {
                            a.address().is_some_and(|s| self.addresses.contains(&s))
                                && matches!(a.param("PARTSTAT"), "" | "NEEDS-ACTION")
                        })
                    {
                        slots.push(Some(key));
                    }
                }
            }
        }
        let mut edited = data;
        for key in slots {
            let exists = cal.events.iter().any(|e| e.slot().ok().flatten() == key);
            edited = patch(&edited, key.as_deref(), |lines| {
                let mut count = 0;
                let mut other = false;
                for line in lines.iter_mut() {
                    let Some(p) = Property::parse(line) else {
                        continue;
                    };
                    if p.name == "ORGANIZER" {
                        other = p.address().is_some_and(|s| !self.addresses.contains(&s));
                    }
                    if p.name == "ATTENDEE"
                        && p.address().is_some_and(|s| self.addresses.contains(&s))
                    {
                        ensure!(
                            matches!(p.param("SCHEDULE-AGENT"), "" | "SERVER"),
                            "Unsupported scheduling agent"
                        );
                        let mut updated = String::from("ATTENDEE");
                        for (name, value) in &p.params {
                            if name != "PARTSTAT" && name != "RSVP" {
                                ensure!(!value.contains('"'), INVALID);
                                updated.push_str(&format!(";{name}=\"{value}\""));
                            }
                        }
                        *line = format!("{updated};PARTSTAT={status}:{}", p.value);
                        count += 1;
                    }
                }
                ensure!(
                    other && count == 1,
                    "The iCloud account cannot answer this invitation."
                );
                if !exists {
                    let start = key.as_deref().context(INVALID)?;
                    let t = crate::time(start)?;
                    let range = crate::Range {
                        start: t,
                        end: t + 1000,
                    };
                    let event = cal
                        .expand(source, range)?
                        .into_iter()
                        .find(|e| e["slot"] == start)
                        .context(CHANGED)?;
                    lines.retain(|l| {
                        !l.starts_with("DTSTART")
                            && !l.starts_with("DTEND")
                            && !l.starts_with("DURATION")
                    });
                    lines.insert(0, when("DTSTART", start, None)?);
                    lines.insert(1, when("DTEND", text(&event, "end"), None)?);
                }
                Ok(())
            })?;
        }
        self.conditional(source, name, Some(&tag), Some(&edited))
            .await
    }

    pub async fn block_body(
        &self,
        source: &str,
        id: &str,
        version: Option<&str>,
        uid: &str,
        fields: &Value,
        tag: &Value,
    ) -> Result<()> {
        let body = if let Some(expected) = version {
            let (current, data) = self.read(source, id).await?.context(CHANGED)?;
            ensure!(current == expected, CHANGED);
            data
        } else {
            fresh(uid, fields, &self.dav.email)?
        };
        let edited = patch(&body, None, |lines| {
            if !fields.is_null() {
                changed(lines, fields, None, &self.dav.email)?;
            }
            lines.retain(|l| !l.to_uppercase().starts_with("X-MYCAL-"));
            if let Some(tag) = tag.as_object() {
                lines.insert(0, "X-MYCAL-BLOCK:1".into());
                for (key, value) in tag {
                    ensure!(key.bytes().all(|b| b.is_ascii_alphabetic()), INVALID);
                    lines.insert(
                        0,
                        format!(
                            "X-MYCAL-{}:{}",
                            key.to_ascii_uppercase(),
                            ics::escape(value.as_str().context(INVALID)?)
                        ),
                    );
                }
            }
            Ok(())
        })?;
        self.conditional(source, id, version, Some(&edited)).await
    }

    pub async fn move_event(&self, source: &str, id: &str, revision: &str, to: &str) -> Result<()> {
        let from = self.collection(source)?;
        let target = self.collection(to)?;
        ensure!(
            from.movable && from.remove && target.create && strong(revision),
            "Cannot move this event."
        );
        let url = member(&from.url, id)?;
        let destination = member(&target.url, id)?;
        ensure!(
            url.origin() == destination.origin(),
            "Cannot move between accounts."
        );
        let reply = response(
            self.dav
                .request("MOVE", &url)?
                .header("If-Match", revision)
                .header("Destination", destination.as_str())
                .header("Overwrite", "F"),
        )
        .await?;
        accepted(reply, &[201, 204]).await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn title_edit_preserves_alarms_and_cannot_inject_properties() -> Result<()> {
        let input="BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:item\r\nSUMMARY:Before\r\nDTSTART:20260301T090000Z\r\nBEGIN:VALARM\r\nTRIGGER:-PT15M\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let edited = patch(input, None, |lines| {
            changed(
                lines,
                &json!({"title":"After\\\r\nATTENDEE:bad"}),
                Some(&json!({"title":"Before"})),
                "user@example.test",
            )
        })?;
        let parsed = Calendar::parse(&edited)?;
        assert!(parsed.events[0].prop("ATTENDEE").is_none());
        assert_eq!(parsed.events[0].alarms, vec![15]);
        Ok(())
    }
}
