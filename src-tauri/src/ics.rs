use crate::{iso, repeat, time, Range};
use anyhow::{ensure, Context, Result};
use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, TimeDelta, TimeZone};
use rrule::{RRule, RRuleSet, Tz, Unvalidated};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub const MAX_BYTES: usize = 25 * 1024 * 1024;
type Moment = DateTime<Tz>;

pub fn unfold(input: &str) -> Vec<String> {
    let mut lines: Vec<String> = vec![];
    for line in input.trim_start_matches('\u{feff}').lines() {
        if let (Some(tail), Some(last)) = (line.strip_prefix([' ', '\t']), lines.last_mut()) {
            last.push_str(tail);
        } else if !line.is_empty() {
            lines.push(line.into())
        }
    }
    lines
}

pub fn escape(raw: &str) -> String {
    raw.replace('\\', "\\\\")
        .replace(';', "\\;")
        .replace(',', "\\,")
        .replace("\r\n", "\n")
        .replace(['\r', '\n'], "\\n")
}

fn unescape(raw: &str) -> String {
    let mut s = String::new();
    let mut chars = raw.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            s.push(c);
            continue;
        }
        match chars.next() {
            Some('n' | 'N') => s.push('\n'),
            Some(other) => s.push(other),
            None => s.push('\\'),
        }
    }
    s
}

#[derive(Clone, Debug)]
pub struct Property {
    pub name: String,
    pub params: HashMap<String, String>,
    pub value: String,
    pub line: String,
}

impl Property {
    pub fn parse(line: &str) -> Option<Self> {
        let mut quoted = false;
        let mut start = 0;
        let mut parts = vec![];
        for (i, c) in line.char_indices() {
            match c {
                '"' => quoted = !quoted,
                ';' | ':' if !quoted => {
                    parts.push(&line[start..i]);
                    start = i + 1;
                    if c == ':' {
                        let params = parts[1..]
                            .iter()
                            .filter_map(|s| s.split_once('='))
                            .map(|(k, v)| (k.to_ascii_uppercase(), v.trim_matches('"').to_owned()))
                            .collect();
                        return Some(Self {
                            name: parts[0].to_ascii_uppercase(),
                            params,
                            value: line[start..].into(),
                            line: line.into(),
                        });
                    }
                }
                _ => (),
            }
        }
        None
    }

    pub fn param(&self, key: &str) -> &str {
        self.params.get(key).map(String::as_str).unwrap_or_default()
    }
    fn moment(&self, value: &str) -> Result<Moment> {
        let tz = if value.ends_with('Z') {
            Tz::Tz(chrono_tz::UTC)
        } else if self.param("TZID").is_empty() {
            Tz::Local(Local)
        } else {
            Tz::Tz(
                self.param("TZID")
                    .trim_start_matches('/')
                    .parse()
                    .context("Unsupported calendar time zone")?,
            )
        };
        let naive = if value.len() == 8 {
            NaiveDate::parse_from_str(value, "%Y%m%d")?
                .and_hms_opt(0, 0, 0)
                .unwrap()
        } else {
            NaiveDateTime::parse_from_str(value.trim_end_matches('Z'), "%Y%m%dT%H%M%S")?
        };
        tz.from_local_datetime(&naive)
            .earliest()
            .context("Invalid event time")
    }
    pub fn address(&self) -> Option<String> {
        let (scheme, email) = self.value.split_once(':')?;
        scheme
            .eq_ignore_ascii_case("mailto")
            .then(|| email.to_lowercase())
    }
}

fn duration(s: &str) -> Option<i64> {
    let mut seconds = 0i64;
    let mut number = 0i64;
    for c in s.trim_start_matches(['-', '+']).strip_prefix('P')?.chars() {
        if c == 'T' {
            continue;
        }
        if let Some(n) = c.to_digit(10) {
            number = number.checked_mul(10)?.checked_add(i64::from(n))?;
            continue;
        }
        seconds = seconds.checked_add(number.checked_mul(match c {
            'W' => 604800,
            'D' => 86400,
            'H' => 3600,
            'M' => 60,
            'S' => 1,
            _ => return None,
        })?)?;
        number = 0;
    }
    Some(if s.starts_with('-') {
        -seconds
    } else {
        seconds
    })
}

fn shown(at: Moment, all: bool) -> Result<String> {
    if all {
        Ok(at.date_naive().to_string())
    } else {
        iso(at.timestamp_millis())
    }
}

#[derive(Clone, Default)]
pub struct Event {
    pub props: Vec<Property>,
    pub alarms: Vec<i64>,
}
impl Event {
    pub fn prop(&self, name: &str) -> Option<&Property> {
        self.props.iter().find(|p| p.name == name)
    }
    pub fn value(&self, name: &str) -> &str {
        self.prop(name)
            .map(|p| p.value.as_str())
            .unwrap_or_default()
    }
    pub fn all(&self, name: &str) -> Vec<&Property> {
        self.props.iter().filter(|p| p.name == name).collect()
    }
    pub fn cancelled(&self) -> bool {
        self.value("STATUS").eq_ignore_ascii_case("CANCELLED")
    }
    pub fn recurring(&self) -> bool {
        self.prop("RRULE").is_some() || self.prop("RDATE").is_some()
    }
    pub fn all_day(&self) -> bool {
        self.value("DTSTART").len() == 8
    }
    fn start(&self) -> Result<Moment> {
        self.prop("DTSTART")
            .context("Missing start")?
            .moment(self.value("DTSTART"))
    }
    pub fn slot(&self) -> Result<Option<String>> {
        let Some(p) = self.prop("RECURRENCE-ID") else {
            return Ok(None);
        };
        Ok(Some(shown(p.moment(&p.value)?, p.value.len() == 8)?))
    }
    fn length(&self, start: Moment) -> Result<TimeDelta> {
        let all = self.all_day();
        let delta = if let Some(end) = self.prop("DTEND") {
            let at = end.moment(&end.value)?;
            if all {
                at.date_naive() - start.date_naive()
            } else {
                at - start
            }
        } else {
            TimeDelta::try_seconds(duration(self.value("DURATION")).unwrap_or(if all {
                86400
            } else {
                0
            }))
            .context("Invalid duration")?
        };
        Ok(delta)
    }
    fn dates(&self, name: &str) -> Result<Vec<Moment>> {
        let mut output = vec![];
        for p in self.all(name) {
            for value in p.value.split(',') {
                output.push(p.moment(value)?)
            }
        }
        Ok(output)
    }
    fn occurrences(&self, range: Option<Range>) -> Result<Vec<Moment>> {
        let start = self.start()?;
        if !self.recurring() {
            return Ok(vec![start]);
        }
        let mut set = RRuleSet::new(start).rdate(start);
        for line in self.all("RRULE") {
            let rule = line.value.parse::<RRule<Unvalidated>>()?.validate(start)?;
            set = set.rrule(rule);
        }
        for date in self.dates("RDATE")? {
            set = set.rdate(date)
        }
        for date in self.dates("EXDATE")? {
            set = set.exdate(date)
        }
        let mut dates = vec![];
        for at in (&set.limit()).into_iter().take(100001) {
            if range.is_some_and(|r| at.timestamp_millis() >= r.end) {
                break;
            }
            if range.is_none() && dates.len() > 5000 {
                break;
            }
            if dates.last() != Some(&at) {
                dates.push(at)
            }
        }
        ensure!(dates.len() <= 100000, "The series is too long to expand.");
        Ok(dates)
    }
    fn basic(&self, at: Moment) -> Result<Value> {
        let length = self.length(self.start()?)?;
        let all = self.all_day();
        let end = if all {
            at.checked_add_days(chrono::Days::new(length.num_days().max(1) as u64))
        } else {
            at.checked_add_signed(length)
        }
        .context("Invalid end")?;
        let mut event = json!({"uid":self.value("UID"),"start":shown(at,all)?,"end":shown(end,all)?,"allDay":all,"busy":!self.value("TRANSP").eq_ignore_ascii_case("TRANSPARENT"),"title":"(no title)"});
        for (property, key) in [
            ("SUMMARY", "title"),
            ("LOCATION", "location"),
            ("DESCRIPTION", "description"),
        ] {
            let value = self.value(property);
            if !value.is_empty() {
                event[key] = json!(unescape(value))
            }
        }
        Ok(event)
    }

    fn import(&self, exceptions: &[&Event]) -> Result<Value> {
        let start = self.start()?;
        let all = self.all_day();
        let mut event = self.basic(start)?;
        event["guests"] = json!(self.all("ATTENDEE").len());
        if let Some(org) = self.prop("ORGANIZER") {
            if !org.param("CN").is_empty() {
                event["organizer"] = json!(org.param("CN"))
            } else if let Some(email) = org.address() {
                event["organizer"] = json!(email)
            }
        }
        if !all && !matches!(start.timezone(), Tz::Local(_)) {
            event["timeZone"] = json!(start.timezone().name())
        }
        if let Some(slot) = self.slot()? {
            event["uid"] = json!(format!("{}-{slot}", self.value("UID")))
        }
        if self.recurring() {
            let lines: Vec<_> = self
                .props
                .iter()
                .filter(|p| matches!(p.name.as_str(), "RRULE" | "RDATE"))
                .map(|p| p.line.clone())
                .collect();
            let rule = repeat::decode(&lines, start.date_naive());
            let mut skipped = self
                .dates("EXDATE")?
                .into_iter()
                .map(|d| shown(d, all))
                .collect::<Result<Vec<_>>>()?;
            for exception in exceptions {
                if let Some(slot) = exception.slot()? {
                    if !skipped.contains(&slot) {
                        skipped.push(slot)
                    }
                }
            }
            let mut series = json!({"lines":lines,"rule":if rule=="other"{Value::Null}else{rule},"skipped":skipped,"moved":exceptions.iter().filter(|e|!e.cancelled()).count()});
            if self
                .all("RRULE")
                .iter()
                .all(|p| p.value.contains("COUNT=") || p.value.contains("UNTIL="))
            {
                let dates = self.occurrences(None)?;
                if dates.len() <= 5000 {
                    if let Some(&last) = dates.last() {
                        series["count"] = json!(dates.len());
                        series["last"] = json!(shown(last, all)?)
                    }
                }
            }
            event["series"] = series;
        }
        Ok(event)
    }
    fn project(&self, at: Moment, source: &str, slot: Option<&str>) -> Result<Value> {
        let mut event = self.basic(at)?;
        event["sourceId"] = json!(source);
        event["id"] = json!(match slot {
            None => self.value("UID").into(),
            Some(_) => format!(
                "{}_{}",
                self.value("UID"),
                event["start"].as_str().unwrap_or_default()
            ),
        });
        event["recurring"] = json!(slot.is_some());
        event["editable"] = json!(false);
        if !self.alarms.is_empty() {
            event["reminders"] = json!(self.alarms)
        }
        if let Ok(url) = url::Url::parse(self.value("URL")) {
            if matches!(url.scheme(), "http" | "https")
                && url.username().is_empty()
                && url.password().is_none()
            {
                event["url"] = json!(url.as_str())
            }
        }
        let mut guests = vec![];
        for p in self.all("ATTENDEE") {
            let Some(email) = p.address() else { continue };
            let mut guest = json!({"email":email,"response":match p.param("PARTSTAT"){"ACCEPTED"=>"accepted","DECLINED"=>"declined","TENTATIVE"=>"maybe",_=>"pending"}});
            if !p.param("CN").is_empty() {
                guest["name"] = json!(p.param("CN"))
            }
            guests.push(guest);
        }
        if !guests.is_empty() {
            event["guests"] = Value::Array(guests)
        }
        Ok(event)
    }
}

pub struct Calendar {
    pub name: String,
    pub events: Vec<Event>,
}
impl Calendar {
    pub fn parse(input: &str) -> Result<Self> {
        ensure!(input.len() <= MAX_BYTES, "Calendar too large");
        let mut stack = vec![];
        let mut calendar = Self {
            name: String::new(),
            events: vec![],
        };
        let mut event = Event::default();
        let mut done = false;
        for line in unfold(input) {
            let Some(prop) = Property::parse(&line) else {
                continue;
            };
            if prop.name == "BEGIN" {
                ensure!(
                    !done && (!stack.is_empty() || prop.value.eq_ignore_ascii_case("VCALENDAR")),
                    "Not a calendar"
                );
                stack.push(prop.value.to_ascii_uppercase());
            } else if prop.name == "END" {
                ensure!(
                    stack.pop().as_deref() == Some(&prop.value.to_ascii_uppercase()),
                    "Incomplete calendar"
                );
                if prop.value.eq_ignore_ascii_case("VEVENT") {
                    if !event.value("UID").is_empty()
                        && (event.prop("DTSTART").is_some() || event.cancelled())
                    {
                        calendar.events.push(std::mem::take(&mut event))
                    }
                    event = Event::default();
                }
                done = stack.is_empty();
            } else {
                match stack.last().map(String::as_str) {
                    Some("VCALENDAR") if prop.name == "X-WR-CALNAME" => {
                        calendar.name = unescape(&prop.value)
                    }
                    Some("VEVENT") => event.props.push(prop),
                    Some("VALARM") if prop.name == "TRIGGER" && prop.param("RELATED") != "END" => {
                        if let Some(secs) = duration(&prop.value).filter(|s| *s <= 0) {
                            event.alarms.push((-secs + 30) / 60)
                        }
                    }
                    _ => (),
                }
            }
        }
        ensure!(done, "This is not an iCalendar file.");
        Ok(calendar)
    }

    fn exceptions(&self, master: &Event) -> Vec<&Event> {
        self.events
            .iter()
            .filter(|e| e.value("UID") == master.value("UID") && e.prop("RECURRENCE-ID").is_some())
            .collect()
    }
    pub fn import(&self) -> Result<Vec<Value>> {
        let mut rows = vec![];
        for e in &self.events {
            if !e.cancelled() {
                rows.push(e.import(&self.exceptions(e))?)
            }
        }
        rows.sort_by_cached_key(|e| time(crate::text(e, "start")).unwrap_or_default());
        Ok(rows)
    }

    pub fn expand(&self, source: &str, range: Range) -> Result<Vec<Value>> {
        let mut out = vec![];
        for event in &self.events {
            if event.cancelled() {
                continue;
            }
            let slots: HashSet<_> = if event.recurring() {
                self.exceptions(event)
                    .iter()
                    .map(|e| e.slot())
                    .collect::<Result<Vec<_>>>()?
                    .into_iter()
                    .flatten()
                    .collect()
            } else {
                HashSet::new()
            };
            let original = event.slot()?;
            for at in event.occurrences(Some(range))? {
                let key = shown(at, event.all_day())?;
                if slots.contains(&key) {
                    continue;
                }
                let slot = if event.recurring() {
                    Some(key.as_str())
                } else {
                    original.as_deref()
                };
                let mut row = event.project(at, source, slot)?;
                if range.overlaps(&row) {
                    if let Some(id) = slot {
                        row["slot"] = json!(id)
                    }
                    out.push(row);
                    ensure!(out.len() <= 50000, "Too many calendar events.");
                }
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn moved_instance_replaces_its_slot_and_preserves_dst() -> Result<()> {
        let cal=Calendar::parse("BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nSUMMARY:Plan\\, \n ning\nDTSTART;TZID=Europe/Berlin:20260322T090000\nDTEND;TZID=Europe/Berlin:20260322T100000\nRRULE:FREQ=WEEKLY;COUNT=4\nEXDATE;TZID=Europe/Berlin:20260405T090000\nEND:VEVENT\nBEGIN:VEVENT\nUID:a\nRECURRENCE-ID;TZID=Europe/Berlin:20260412T090000\nDTSTART:20260412T120000Z\nDTEND:20260412T130000Z\nEND:VEVENT\nEND:VCALENDAR")?;
        let rows = cal.expand("ics:a", Range::parse("2026-03-01", "2026-05-01")?)?;
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0]["title"], "Plan, ning");
        assert_eq!(rows[1]["start"], "2026-03-29T07:00:00.000Z");
        let import = cal.import()?;
        assert_eq!(import[0]["series"]["count"], 3);
        assert_eq!(import[0]["series"]["moved"], 1);
        assert_eq!(import[1]["uid"], "a-2026-04-12T07:00:00.000Z");
        Ok(())
    }
}
