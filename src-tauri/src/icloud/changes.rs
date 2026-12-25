use super::{
    series::{define_zones, update_series, when, zone},
    *,
};
use crate::{ics, items, queue::Pending, repeat};
use chrono::{NaiveDate, Utc};

const UNCERTAIN: &str =
    "iCloud may have applied this change. Refresh and check the calendar before trying again.";

fn uncertain() -> Refusal {
    Refusal(0, UNCERTAIN.into())
}

fn conflict() -> Refusal {
    Refusal(412, CHANGED.into())
}

/// The original strong validator is still current, unlike a generic server 503.
#[derive(Debug)]
pub struct NotApplied;
impl std::fmt::Display for NotApplied {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("iCloud did not apply this change yet.")
    }
}

fn not_applied() -> anyhow::Error {
    anyhow::Error::new(Refusal(503, NotApplied.to_string())).context(NotApplied)
}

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

fn serialize(mut lines: Vec<String>) -> Result<String> {
    define_zones(&mut lines)?;
    let body = render(&lines)?;
    Calendar::resource(&body)?;
    Ok(body)
}

fn changed_guests(fields: &Value, old: Option<&Value>) -> bool {
    fn sorted(value: &Value) -> Vec<&str> {
        let mut emails: Vec<_> = items(&value["guests"])
            .iter()
            .filter_map(Value::as_str)
            .collect();
        emails.sort_unstable();
        emails
    }
    fields.get("guests").is_some() && old.is_none_or(|old| sorted(old) != sorted(fields))
}

fn changed(
    lines: &mut Vec<String>,
    fields: &Value,
    old: Option<&Value>,
    email: &str,
    session: Option<&Session>,
    calendar: Option<&Calendar>,
) -> Result<()> {
    ensure!(
        fields["special"].is_null(),
        "iCloud does not support this event type."
    );
    let differs = |key: &str| old.is_none_or(|o| o[key] != fields[key]);
    let timing = ["start", "end", "allDay"].iter().any(|key| differs(key));
    let mut add = vec![format!("DTSTAMP:{}", Utc::now().format("%Y%m%dT%H%M%SZ"))];
    let mut remove = HashSet::from(["DTSTAMP"]);
    let prop = |name: &str| {
        lines
            .iter()
            .filter_map(|line| Property::parse(line))
            .find(|p| p.name == name)
    };
    let start = prop("DTSTART");
    let adding_rule = fields["repeat"].is_object() && prop("RRULE").is_none();
    if timing || adding_rule {
        remove.extend(["DTSTART", "DTEND", "DURATION"]);
        crate::Range::parse(text(fields, "start"), text(fields, "end"))?;
        for key in ["start", "end"] {
            ensure!(
                (text(fields, key).len() == 10) == (fields["allDay"] == true),
                "The iCloud event has an invalid date or time."
            );
        }
        let local;
        let start_zone = if fields["allDay"] == true {
            None
        } else if (adding_rule && start.as_ref().is_none_or(|p| p.param("TZID").is_empty()))
            || fields["series"].is_object()
        {
            local = match fields["timeZone"].as_str() {
                Some(id) => id.to_owned(),
                None => iana_time_zone::get_timezone()?,
            };
            Some(series::Clock::named(&local, calendar)?)
        } else {
            start
                .as_ref()
                .map(|p| zone(p, calendar))
                .transpose()?
                .flatten()
        };
        let end = prop("DTEND");
        let end_zone = match end.as_ref() {
            Some(p) if !adding_rule && fields["allDay"] != true => zone(p, calendar)?,
            _ => start_zone,
        };
        add.push(when("DTSTART", text(fields, "start"), start_zone)?);
        if prop("DURATION").is_some() {
            let duration = if fields["allDay"] == true {
                let days = text(fields, "end").parse::<NaiveDate>()?
                    - text(fields, "start").parse::<NaiveDate>()?;
                format!("P{}D", days.num_days())
            } else {
                let seconds = (crate::time(text(fields, "end"))?
                    - crate::time(text(fields, "start"))?)
                    / 1000;
                ensure!(seconds > 0, INVALID);
                format!("PT{seconds}S")
            };
            add.push(format!("DURATION:{duration}"));
        } else {
            add.push(when("DTEND", text(fields, "end"), end_zone)?);
        }
        if let Some(series) = fields.get("series") {
            for skip in items(&series["skipped"]) {
                add.push(when("EXDATE", skip.as_str().context(INVALID)?, start_zone)?)
            }
        }
        if timing && prop("ORGANIZER").is_some() {
            let sequence = prop("SEQUENCE")
                .map(|p| p.value.parse::<u32>())
                .transpose()?
                .unwrap_or(0);
            remove.insert("SEQUENCE");
            add.push(format!(
                "SEQUENCE:{}",
                sequence.checked_add(1).context(INVALID)?
            ));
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
    }
    let guests = fields["guests"]
        .as_array()
        .filter(|_| changed_guests(fields, old));
    let mut addresses = HashSet::new();
    let mut organizer = false;
    let owned = |address: &str| {
        address.eq_ignore_ascii_case(email)
            || session.is_some_and(|s| s.addresses.contains(address))
    };
    if guests.is_some() {
        for p in lines
            .iter()
            .filter_map(|line| Property::parse(line))
            .filter(|p| p.name == "ATTENDEE")
        {
            ensure!(
                server_agent(&p) && (session.is_some_and(|s| s.owned(&p)) || p.address().is_some()),
                "This iCloud guest list uses addresses MyCal cannot safely edit."
            );
        }
    }
    lines.retain(|line| {
        let Some(p) = Property::parse(line) else {
            return true;
        };
        if p.name == "ORGANIZER" {
            organizer = true
        }
        if p.name == "ATTENDEE" {
            if let (Some(list), Some(address)) = (guests, p.address()) {
                if !owned(&address)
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
        let valid = regex::Regex::new(r"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+$")?;
        for entry in list {
            let address = entry.as_str().context("Invalid attendee")?.to_lowercase();
            ensure!(
                valid.is_match(&address) && !owned(&address),
                "Invalid attendee"
            );
            if addresses.insert(address.clone()) {
                add.push(format!(
                    "ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:{address}"
                ))
            }
        }
    }
    lines.extend(add);
    Ok(())
}

pub fn fresh(uid: &str, fields: &Value, email: &str) -> Result<String> {
    ensure!(
        !uid.trim().is_empty() && !uid.contains(['\r', '\n']),
        INVALID
    );
    let mut lines = vec![
        "BEGIN:VCALENDAR".into(),
        "VERSION:2.0".into(),
        "PRODID:-//MyCal//MyCal Calendar//EN".into(),
        "BEGIN:VEVENT".into(),
        format!("UID:{}", ics::escape(uid)),
    ];
    let mut props = vec![];
    ensure!(
        items(&fields["guests"]).is_empty() || !email.is_empty(),
        "iCloud did not advertise an organizer email address for this account."
    );
    changed(&mut props, fields, None, email, None, None)?;
    lines.extend(props);
    lines.extend(["END:VEVENT".into(), "END:VCALENDAR".into()]);
    serialize(lines)
}

fn patch(
    data: &str,
    slot: Option<&str>,
    update: impl FnOnce(&mut Vec<String>, &Calendar) -> Result<()>,
) -> Result<String> {
    let mut lines = ics::unfold(data);
    let calendar = Calendar::resource(data)?;
    let master = calendar
        .master()
        .filter(|e| !e.cancelled())
        .context(conflict())?;
    let selected = calendar
        .events
        .iter()
        .position(|e| e.slot().ok().flatten().as_deref() == slot);
    let index = selected
        .or_else(|| {
            calendar
                .events
                .iter()
                .position(|e| e.prop("RECURRENCE-ID").is_none())
        })
        .context(INVALID)?;
    let event = &calendar.events[index];
    ensure!(!event.cancelled(), conflict());
    let from = lines
        .iter()
        .enumerate()
        .filter(|(_, l)| l.eq_ignore_ascii_case("BEGIN:VEVENT"))
        .nth(index)
        .context(INVALID)?
        .0
        + 1;
    let to = from
        + lines[from..]
            .iter()
            .position(|l| l.eq_ignore_ascii_case("END:VEVENT"))
            .context(INVALID)?;
    // Never edit an alarm's own DTSTART, DURATION, SUMMARY or ATTENDEE.
    let mut props: Vec<_> = event.props.iter().map(|p| p.line.clone()).collect();
    let mut nested = vec![];
    let mut depth = 0;
    for line in &lines[from..to] {
        let p = Property::parse(line).context(INVALID)?;
        if p.name == "BEGIN" {
            depth += 1;
        }
        if depth > 0 {
            nested.push(line.clone());
        }
        if p.name == "END" {
            depth -= 1;
        }
    }
    if selected.is_none() {
        let key = slot.context(INVALID)?;
        let actual = master.times(Some(key))?;
        let tz = zone(master.prop("DTSTART").context(INVALID)?, Some(&calendar))?;
        props.retain(|line| {
            Property::parse(line).is_some_and(|p| {
                !matches!(
                    p.name.as_str(),
                    "RRULE" | "EXDATE" | "RDATE" | "DTSTART" | "DTEND" | "DURATION"
                )
            })
        });
        props.push(when("RECURRENCE-ID", key, tz)?);
        props.push(when("DTSTART", key, tz)?);
        props.push(when("DTEND", text(&actual, "end"), tz)?);
    }
    update(&mut props, &calendar)?;
    props.extend(nested);
    if selected.is_some() {
        lines.splice(from..to, props);
    } else {
        props.insert(0, "BEGIN:VEVENT".into());
        props.push("END:VEVENT".into());
        lines.splice(to + 1..to + 1, props);
    }
    serialize(lines)
}

fn selected<'a>(calendar: &'a Calendar, slot: Option<&str>) -> Result<&'a Event> {
    let master = calendar
        .master()
        .filter(|e| !e.cancelled())
        .context(conflict())?;
    ensure!(master.recurring() == slot.is_some(), conflict());
    if let Some(key) = slot {
        if let Some(event) = calendar
            .events
            .iter()
            .find(|e| e.slot().ok().flatten().as_deref() == Some(key))
        {
            ensure!(!event.cancelled(), conflict());
            return Ok(event);
        }
        ensure!((key.len() == 10) == master.all_day(), conflict());
        master.times(Some(key))?;
    }
    Ok(master)
}

fn ordinary(calendar: &Calendar, uid: &str) -> bool {
    calendar.master().is_some_and(|master| {
        master.value("UID") == uid
            && !master.cancelled()
            && !master.recurring()
            && master.prop("EXDATE").is_none()
            && master.prop("EXRULE").is_none()
            && master.prop("X-MYCAL-BLOCK").is_none()
    }) && !meeting(calendar)
}

// A server error, timeout or lost answer may come after the mutation landed.
// A read-back must then match the entire resource, not just its UID.
async fn acknowledged(request: RequestBuilder, expected: &[u16]) -> Result<bool> {
    let Ok(reply) = response(request).await else {
        return Ok(false);
    };
    let code = reply.status().as_u16();
    if code == 408
        || code >= 500
        || (reply.status().is_success() && !expected.contains(&code))
        || reply.status().is_redirection()
    {
        return Ok(false);
    }
    accepted(reply, expected).await?;
    Ok(true)
}

impl Session {
    pub async fn read(&self, source: &str, name: &str) -> Result<Option<(String, String)>> {
        let found = self.get(source, name).await?;
        ensure!(
            found.as_ref().is_none_or(|(tag, _)| strong(tag)),
            conflict()
        );
        Ok(found)
    }

    async fn get(&self, source: &str, name: &str) -> Result<Option<(String, String)>> {
        let url = member(&self.collection(source)?.url, name)?;
        let reply = response(
            self.dav
                .request("GET", &url)?
                .header("Accept", "text/calendar"),
        )
        .await?;
        if reply.status() == 404 {
            return Ok(None);
        }
        let reply = accepted(reply, &[200]).await?;
        let tag = reply
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_owned();
        Ok(Some((tag, capped(reply, 4 * 1024 * 1024).await?)))
    }

    pub async fn conditional(
        &self,
        source: &str,
        name: &str,
        tag: Option<&str>,
        data: Option<&str>,
    ) -> Result<Option<(String, String)>> {
        self.mutate(source, name, tag, data, false)
            .await
            .map(|(after, _)| after)
    }

    async fn mutate(
        &self,
        source: &str,
        name: &str,
        tag: Option<&str>,
        data: Option<&str>,
        queued: bool,
    ) -> Result<(Option<(String, String)>, bool)> {
        let collection = self.collection(source)?;
        let url = member(&collection.url, name)?;
        let mut req = if let Some(value) = data {
            ensure!(
                if tag.is_none() {
                    collection.create
                } else {
                    collection.edit
                },
                "This iCloud calendar no longer allows this change."
            );
            self.dav
                .request("PUT", &url)?
                .header("Content-Type", "text/calendar; charset=utf-8")
                .body(value.to_owned())
        } else {
            ensure!(
                collection.remove && tag.is_some(),
                "This iCloud calendar does not allow removing events."
            );
            self.dav.request("DELETE", &url)?
        };
        if let Some(rev) = tag {
            ensure!(strong(rev), conflict());
            req = req.header("If-Match", rev)
        } else {
            req = req.header("If-None-Match", "*")
        }
        let sent = acknowledged(
            req,
            if data.is_some() {
                &[200, 201, 204]
            } else {
                &[200, 204]
            },
        )
        .await?;
        let after = self.get(source, name).await.map_err(|error| {
            // Only a journalled write can recover from a failed read-back.
            // A direct edit must invalidate the view, not retry the mutation.
            if !queued {
                uncertain().into()
            } else if network::retry(&error) {
                network::unavailable(error.context(uncertain()))
            } else {
                error.context(uncertain())
            }
        })?;
        if !sent
            && tag.is_some()
            && after
                .as_ref()
                .is_some_and(|(version, _)| Some(version.as_str()) == tag)
        {
            return Err(not_applied());
        }
        match (data, &after) {
            (None, None) => (),
            (Some(wanted), Some((_, actual))) => {
                let expected = Calendar::resource(wanted)?;
                let fresh = Calendar::resource(actual).context(uncertain())?;
                ensure!(
                    fresh.master().context(uncertain())?.value("UID")
                        == expected.master().context(uncertain())?.value("UID")
                        && (sent || ics::unfold(wanted) == ics::unfold(actual)),
                    uncertain()
                );
            }
            _ => anyhow::bail!(uncertain()),
        }
        Ok((after, sent))
    }

    pub async fn import(&self, source: &str, uid: &str, fields: &Value, keep: bool) -> Result<()> {
        let name = resource_name(uid);
        let body = fresh(uid, fields, "")?;
        match self.conditional(source, &name, None, Some(&body)).await {
            Err(e) if keep && network::status(&e) == Some(412) => {
                if let Some((_, data)) = self.read(source, &name).await? {
                    let existing = Calendar::resource(&data)?;
                    if existing.master().is_some_and(|m| m.value("UID") == uid)
                        && !meeting(&existing)
                    {
                        return Ok(());
                    }
                }
                Err(e)
            }
            result => result.map(|_| ()),
        }
    }

    fn saved_event(
        &self,
        source: &str,
        name: &str,
        uid: &str,
        version: &str,
        data: &str,
        queued: bool,
    ) -> Result<Value> {
        let calendar = Calendar::resource(data)?;
        ensure!(!queued || ordinary(&calendar, uid), uncertain());
        let master = calendar.master().context(uncertain())?;
        let start = crate::time(text(&master.times(None)?, "start"))?;
        self.project_calendar(
            source,
            name,
            version,
            &calendar,
            crate::Range {
                start,
                end: start + 1,
            },
        )?
        .into_iter()
        .find(|row| row["uid"] == uid)
        .context(uncertain())
    }

    // A view row may have been evicted between opening the editor and saving.
    // Only a direct write can recover its base, from the exact version shown.
    fn recover_base(&self, row: &mut Pending, before: Option<&(String, String)>) -> Result<()> {
        let (tag, body) = before.context(conflict())?;
        let target = row.target();
        ensure!(target["revision"] == tag.as_str(), conflict());
        let event = self.fact(row.source(), text(target, "id"), tag, body)?;
        ensure!(
            if row.write["kind"] == "update" {
                event["editable"] == true
            } else {
                event["deletable"] == true && event["uid"] == target["uid"]
            },
            conflict()
        );
        row.write["icloud"] = json!({"uid":event["uid"],"title":event["title"]});
        Ok(())
    }

    /// The flag records a provider acknowledgement, never just a matching read-back.
    pub async fn perform(
        &self,
        row: &mut Pending,
        keep: impl Fn(&Pending) -> Result<()>,
    ) -> Result<(Option<Value>, bool)> {
        let queued = row.key != 0;
        let target = row.target();
        let source = row.source().to_owned();
        let create = row.write["kind"] == "create";
        let delete = row.write["kind"] == "delete";
        let uid = text(&row.write["icloud"], "uid");
        let recover = !queued && !create && row.write.get("icloud").is_none();
        ensure!(recover || !uid.is_empty(), conflict());
        let (name, slot) = if create {
            (resource_name(uid), None)
        } else {
            let (name, slot) = split_event_id(text(target, "id"))?;
            (name.to_owned(), slot.map(str::to_owned))
        };
        if queued {
            let fields = &target["fields"];
            ensure!(
                slot.is_none()
                    && items(&fields["guests"]).is_empty()
                    && fields["notifyGuests"] != true
                    && fields["repeat"].is_null()
                    && fields["special"].is_null()
                    && target["notifyGuests"] != true,
                "Only single events without guests can wait for a connection to iCloud."
            );
        }
        let before = self.read(&source, &name).await?;
        if recover {
            self.recover_base(row, before.as_ref())?;
        }
        if !queued {
            row.validate()?;
        }
        let w = &row.write;
        let uid = text(&w["icloud"], "uid");
        let target = row.target();
        let slot = slot.as_deref();
        let revision = target["revision"].as_str().map(str::to_owned);
        if w["icloud"]["attempt"].is_object() {
            let sent = &w["icloud"]["attempt"]["digest"];
            if let Some((tag, data)) = &before {
                if !delete && sent == &fingerprint(data) {
                    return self
                        .saved_event(&source, &name, uid, tag, data, true)
                        .map(|event| (Some(event), false));
                }
            } else if delete && sent.is_null() {
                return Ok((None, false));
            }
            // An absent create might already have been deleted. Only an unchanged
            // pre-existing revision proves that a conditional edit did not land.
            ensure!(
                !create
                    && before
                        .as_ref()
                        .is_some_and(|(tag, _)| Some(tag) == revision.as_ref()),
                uncertain()
            );
            // A journalled turn can only reconcile. Clear the attempt after
            // seeing the original strong validator, then retry on a new turn.
            row.write["icloud"]
                .as_object_mut()
                .context(INVALID)?
                .remove("attempt");
            keep(row)?;
            return Err(not_applied());
        } else if create {
            ensure!(before.is_none(), conflict());
        }
        let collection = self.collection(&source)?;
        let organizer = self
            .addresses
            .get(&self.dav.email.to_lowercase())
            .or_else(|| {
                self.addresses
                    .iter()
                    .filter(|s| !s.starts_with("principal:"))
                    .min()
            })
            .map(String::as_str)
            .unwrap_or_default();
        let data = if create {
            ensure!(
                items(&target["fields"]["guests"]).is_empty()
                    || (collection.invite
                        && target["fields"]["notifyGuests"] == true
                        && target["fields"]["repeat"].is_null()),
                "This iCloud calendar cannot send these invitations from MyCal."
            );
            ensure!(
                items(&target["fields"]["guests"]).iter().all(|v| !self
                    .addresses
                    .contains(&v.as_str().unwrap_or_default().to_lowercase())),
                "An iCloud guest address is invalid or belongs to the organizer."
            );
            Some(fresh(uid, &target["fields"], organizer)?)
        } else {
            let (tag, data) = before.context(conflict())?;
            ensure!(revision.as_ref() == Some(&tag), conflict());
            let calendar = Calendar::resource(&data)?;
            let event = selected(&calendar, slot)?;
            ensure!(event.value("UID") == uid, conflict());
            ensure!(!queued || ordinary(&calendar, uid), conflict());
            let scheduled = meeting(&calendar);
            if scheduled || !items(&target["fields"]["guests"]).is_empty() {
                let changes = if delete { target } else { &target["fields"] };
                ensure!(
                    collection.invite
                        && changes["notifyGuests"] == true
                        && changes["repeat"].is_null()
                        && slot.is_none()
                        && (!scheduled
                            || event
                                .prop("ORGANIZER")
                                .filter(|p| server_agent(p))
                                .is_some_and(|p| self.owned(p))),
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
                    Some(patch(&render(&lines)?, None, |lines, calendar| {
                        let start = calendar
                            .master()
                            .and_then(|e| e.prop("DTSTART"))
                            .context(INVALID)?;
                        lines.push(when("EXDATE", slot, zone(start, Some(calendar))?)?);
                        Ok(())
                    })?)
                } else {
                    None
                }
            } else {
                let mut old = target["previous"].clone();
                let mut next = target["fields"].clone();
                if next.get("repeat").is_none()
                    && next["special"].is_null()
                    && !changed_guests(&next, Some(&old))
                    && [
                        "title",
                        "start",
                        "end",
                        "allDay",
                        "busy",
                        "description",
                        "location",
                    ]
                    .iter()
                    .all(|key| next[*key] == old[*key])
                {
                    if queued {
                        return self
                            .saved_event(&source, &name, uid, &tag, &data, true)
                            .map(|event| (Some(event), false));
                    }
                    return Ok((None, false));
                }
                if single.is_some() {
                    ensure!(
                        next.get("repeat").is_none(),
                        "Change the repeat rule for the whole series."
                    );
                } else if let Some(slot) = slot {
                    update_series(&calendar, slot, &mut old, &mut next)?;
                }
                Some(patch(&data, single, |lines, calendar| {
                    if slot.is_some() && single.is_none() {
                        series::shift_until(calendar, &old, &next, lines)?;
                    }
                    changed(
                        lines,
                        &next,
                        Some(&old),
                        organizer,
                        Some(self),
                        Some(calendar),
                    )
                })?)
            }
        };
        let uid = uid.to_owned();
        row.write["icloud"]["attempt"] = json!({"digest":data.as_deref().map(fingerprint)});
        keep(row)?;
        let result = self
            .mutate(&source, &name, revision.as_deref(), data.as_deref(), queued)
            .await;
        if result
            .as_ref()
            .is_err_and(|e| matches!(crate::network::status(e), Some(401 | 429)))
        {
            // Authentication and throttling explicitly refuse the write, unlike a lost response.
            row.write["icloud"]
                .as_object_mut()
                .context(INVALID)?
                .remove("attempt");
            keep(row)?;
        }
        let (after, acknowledged) = result?;
        let saved = match after {
            Some((tag, body)) if queued || create => {
                Some(self.saved_event(&source, &name, &uid, &tag, &body, queued)?)
            }
            _ => None,
        };
        Ok((saved, acknowledged))
    }

    pub async fn repeat(&self, source: &str, id: &str) -> Result<Value> {
        let (name, _) = split_event_id(id)?;
        let (_, data) = self.get(source, name).await?.context(conflict())?;
        let calendar = Calendar::resource(&data)?;
        let master = calendar.master().context(INVALID)?;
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
        let (name, key) = split_event_id(id)?;
        let (tag, data) = self.read(source, name).await?.context(conflict())?;
        ensure!(tag == revision, conflict());
        let status = match reply {
            "accepted" => "ACCEPTED",
            "declined" => "DECLINED",
            "maybe" => "TENTATIVE",
            _ => anyhow::bail!("Invalid reply"),
        };
        let (edited, slots) = self.answer(&data, key, all, status)?;
        if data == edited {
            return Ok(());
        }
        let (_, fresh) = self
            .conditional(source, name, Some(&tag), Some(&edited))
            .await?
            .context(uncertain())?;
        let calendar = Calendar::resource(&fresh)?;
        for slot in slots {
            let event = calendar
                .events
                .iter()
                .find(|e| e.slot().ok().flatten() == slot)
                .context(uncertain())?;
            ensure!(
                self.can_reply(&calendar, event)
                    && event
                        .all("ATTENDEE")
                        .iter()
                        .any(|a| self.owned(a) && a.param("PARTSTAT") == status),
                uncertain()
            );
        }
        Ok(())
    }

    fn answer(
        &self,
        data: &str,
        key: Option<&str>,
        all: bool,
        status: &str,
    ) -> Result<(String, Vec<Option<String>>)> {
        let cal = Calendar::resource(data)?;
        let event = selected(&cal, key)?;
        ensure!(
            self.can_reply(&cal, event),
            "The iCloud account cannot answer this invitation."
        );
        let slot = key.filter(|_| !all);
        let current = if all {
            cal.master().context(conflict())?
        } else {
            event
        };
        let mut slots = vec![];
        if !current
            .all("ATTENDEE")
            .iter()
            .any(|a| self.owned(a) && a.param("PARTSTAT") == status)
        {
            slots.push(slot.map(str::to_owned));
        }
        if all {
            for event in &cal.events {
                if let Some(key) = event.slot()? {
                    if self.can_reply(&cal, event)
                        && event.all("ATTENDEE").iter().any(|a| {
                            self.owned(a) && matches!(a.param("PARTSTAT"), "" | "NEEDS-ACTION")
                        })
                    {
                        slots.push(Some(key));
                    }
                }
            }
        }
        let mut edited = data.to_owned();
        for key in &slots {
            edited = patch(&edited, key.as_deref(), |lines, _| {
                for line in lines {
                    let p = Property::parse(line).context(INVALID)?;
                    if p.name == "ATTENDEE" && self.owned(&p) {
                        *line = p.reply(status)?;
                        return Ok(());
                    }
                }
                anyhow::bail!("The iCloud account cannot answer this invitation.")
            })?;
        }
        Ok((edited, slots))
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
            let (current, data) = self.read(source, id).await?.context(conflict())?;
            ensure!(current == expected, conflict());
            let cal = Calendar::resource(&data)?;
            selected(&cal, None)?;
            ensure!(!meeting(&cal), conflict());
            data
        } else {
            fresh(uid, fields, &self.dav.email)?
        };
        let edited = patch(&body, None, |lines, calendar| {
            if !fields.is_null() {
                changed(lines, fields, None, &self.dav.email, None, Some(calendar))?;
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
        self.conditional(source, id, version, Some(&edited))
            .await
            .map(|_| ())
    }

    pub async fn move_event(&self, source: &str, id: &str, revision: &str, to: &str) -> Result<()> {
        let from = self.collection(source)?;
        let target = self.collection(to)?;
        ensure!(
            source != to && from.movable && from.remove && target.create && strong(revision),
            "These iCloud calendars do not allow this move."
        );
        let url = member(&from.url, id)?;
        let destination = member(&target.url, id)?;
        ensure!(
            url.origin() == destination.origin(),
            "These iCloud calendars do not allow this move."
        );
        let (tag, data) = self.read(source, id).await?.context(conflict())?;
        ensure!(tag == revision, conflict());
        let cal = Calendar::resource(&data)?;
        let event = selected(&cal, None)?;
        ensure!(
            !meeting(&cal) && !event.props.iter().any(|p| p.name.starts_with("X-MYCAL-")),
            "iCloud series, meetings, and blocks cannot move between calendars."
        );
        let acknowledged = acknowledged(
            self.dav
                .request("MOVE", &url)?
                .header("If-Match", revision)
                .header("Destination", destination.as_str())
                .header("Overwrite", "F"),
            &[200, 201, 204],
        )
        .await?;
        // A dropped response may still have moved the resource. Do not retry,
        // and don't let the caller retarget block links on an uncertain move.
        let check = "iCloud may have moved this event. Check both calendars before trying again.";
        ensure!(self.read(source, id).await.context(check)?.is_none(), check);
        let (_, moved) = self.read(to, id).await.context(check)?.context(check)?;
        let after = Calendar::resource(&moved).context(check)?;
        ensure!(
            selected(&after, None)?.value("UID") == event.value("UID")
                && (acknowledged || ics::unfold(&data) == ics::unfold(&moved)),
            check
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const SERIES: &str = "BEGIN:VCALENDAR
BEGIN:VTIMEZONE
TZID:Office
BEGIN:STANDARD
DTSTART:20251026T030000
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:20260329T020000
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
UID:item
DTSTART;TZID=Office:20260322T090000
DTEND;TZID=Office:20260322T100000
RRULE:FREQ=WEEKLY;UNTIL=20260405T070000Z
END:VEVENT
END:VCALENDAR";
    const SLOT: &str = "2026-03-29T07:00:00.000Z";

    #[test]
    fn custom_and_overridden_clocks_survive_detaching_and_retiming() -> Result<()> {
        // New York has different rules. Neither its system rules nor a
        // generated replacement may take precedence over this resource.
        for name in ["Office", "America/New_York"] {
            let data = SERIES.replace("Office", name);
            let edited = patch(&data, Some(SLOT), |lines, calendar| {
                let old = calendar.master().unwrap().times(Some(SLOT))?;
                let mut next = old.clone();
                next["start"] = json!("2026-03-29T11:00:00Z");
                next["end"] = json!("2026-03-29T12:00:00Z");
                changed(lines, &next, Some(&old), "", None, Some(calendar))
            })?;
            assert_eq!(edited.matches("BEGIN:VTIMEZONE").count(), 1);
            assert!(edited.contains(&format!("RECURRENCE-ID;TZID={name}:20260329T090000")));
            assert!(edited.contains(&format!("DTSTART;TZID={name}:20260329T130000")));
            let cal = Calendar::resource(&edited)?;
            assert_eq!(cal.events[1].slot()?.as_deref(), Some(SLOT));
            assert_eq!(
                cal.events[1].times(None)?["end"],
                "2026-03-29T12:00:00.000Z"
            );
        }
        Ok(())
    }

    #[test]
    fn series_shift_and_inclusive_until_use_the_embedded_dst_clock() -> Result<()> {
        let edited = patch(SERIES, None, |lines, calendar| {
            let mut old = calendar.master().unwrap().times(Some(SLOT))?;
            let mut next = old.clone();
            next["start"] = json!("2026-03-29T08:00:00Z");
            next["end"] = json!("2026-03-29T09:00:00Z");
            update_series(calendar, SLOT, &mut old, &mut next)?;
            series::shift_until(calendar, &old, &next, lines)?;
            changed(lines, &next, Some(&old), "", None, Some(calendar))
        })?;
        assert!(edited.contains("DTSTART;TZID=Office:20260322T100000"));
        assert!(edited.contains("UNTIL=20260405T080000Z"));
        let rows = Calendar::resource(&edited)?.expand(
            "icloud:test",
            crate::Range::parse("2026-03-01", "2026-05-01")?,
        )?;
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0]["start"], "2026-03-22T09:00:00.000Z");
        assert_eq!(rows[2]["start"], "2026-04-05T08:00:00.000Z");
        Ok(())
    }

    #[test]
    fn embedded_zone_only_encodes_the_displayed_side_of_a_fold() -> Result<()> {
        let cal = Calendar::resource(SERIES)?;
        let clock = zone(cal.master().unwrap().prop("DTSTART").unwrap(), Some(&cal))?;
        assert_eq!(
            when("EXDATE", SLOT, clock)?,
            "EXDATE;TZID=Office:20260329T090000"
        );
        assert!(when("EXDATE", "2026-10-25T00:30:00Z", clock).is_err());
        assert_eq!(
            when("EXDATE", "2026-10-25T01:30:00Z", clock)?,
            "EXDATE;TZID=Office:20261025T023000"
        );
        Ok(())
    }

    #[test]
    fn title_edit_preserves_alarms_and_cannot_inject_properties() -> Result<()> {
        let input="BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:item\r\nSUMMARY:Before\r\nDTSTART:20260301T090000Z\r\nBEGIN:VALARM\r\nTRIGGER:-PT15M\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let edited = patch(input, None, |lines, calendar| {
            changed(
                lines,
                &json!({"title":"After\\\r\nATTENDEE:bad"}),
                Some(&json!({"title":"Before"})),
                "user@example.test",
                None,
                Some(calendar),
            )
        })?;
        let parsed = Calendar::parse(&edited)?;
        assert!(parsed.events[0].prop("ATTENDEE").is_none());
        assert_eq!(parsed.events[0].alarms, vec![15]);
        Ok(())
    }
}
