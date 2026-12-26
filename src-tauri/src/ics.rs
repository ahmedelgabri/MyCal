use crate::{iso, repeat, time, Range};
use anyhow::{ensure, Context, Result};
use chrono::{DateTime, Datelike, Local, NaiveDate, NaiveDateTime, TimeDelta, TimeZone, Utc};
use rrule::{RRule, RRuleSet, Tz, Unvalidated};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, OnceLock};

const NOT_A_CALENDAR: &str =
    "The link does not give a calendar. A page that asks to sign in is a common reason.";
const MAX_COUNTED: usize = 5000;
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

pub(crate) fn unescape(raw: &str) -> String {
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
    zone: Option<Arc<Zone>>,
}

/// A date line for a day, or for a moment in UTC.
pub(crate) fn dated(key: &str, value: &str) -> Result<String> {
    if value.len() == 10 {
        let day = value.parse::<NaiveDate>()?;
        return Ok(format!("{key};VALUE=DATE:{}", day.format("%Y%m%d")));
    }
    let at = DateTime::parse_from_rfc3339(value)?.to_utc();
    Ok(format!("{key}:{}", at.format("%Y%m%dT%H%M%SZ")))
}

impl Property {
    pub(crate) fn response(&self) -> &'static str {
        match self.param("PARTSTAT").to_ascii_uppercase().as_str() {
            "ACCEPTED" => "accepted",
            "DECLINED" => "declined",
            "TENTATIVE" => "maybe",
            _ => "pending",
        }
    }

    fn split(line: &str) -> Option<(Vec<&str>, &str)> {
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
                        return Some((parts, &line[start..]));
                    }
                }
                _ => (),
            }
        }
        None
    }

    pub fn parse(line: &str) -> Option<Self> {
        let (parts, value) = Self::split(line)?;
        let mut params = HashMap::new();
        for part in &parts[1..] {
            let (k, v) = part.split_once('=')?;
            if params
                .insert(k.to_ascii_uppercase(), v.trim_matches('"').to_owned())
                .is_some()
            {
                return None;
            }
        }
        Some(Self {
            name: parts[0].to_ascii_uppercase(),
            params,
            value: value.into(),
            line: line.into(),
            zone: None,
        })
    }

    // Keep quoting and multi-valued parameters exactly as received.
    pub(crate) fn reply(&self, status: &str) -> Result<String> {
        let (mut parts, value) = Self::split(&self.line).context("Invalid attendee")?;
        parts.retain(|part| {
            !part.split_once('=').is_some_and(|(k, _)| {
                k.eq_ignore_ascii_case("PARTSTAT") || k.eq_ignore_ascii_case("RSVP")
            })
        });
        Ok(format!("{};PARTSTAT={status}:{value}", parts.join(";")))
    }

    pub fn param(&self, key: &str) -> &str {
        self.params.get(key).map(String::as_str).unwrap_or_default()
    }
    // A definition can follow its events. Attach it only after reading the
    // whole calendar, without changing any DAV property used for a rewrite.
    fn resolve_zone(&mut self, zones: &HashMap<String, Arc<Zone>>, resource: bool) -> Result<()> {
        let id = self.param("TZID");
        if id.is_empty()
            || !matches!(
                self.name.as_str(),
                "DTSTART" | "DTEND" | "RECURRENCE-ID" | "RDATE" | "EXDATE"
            )
        {
            return Ok(());
        }
        if !resource && self.value.len() == 8 {
            self.params.remove("TZID");
        } else if let Some(zone) = zones.get(id) {
            // A zoned wall clock must not bypass the UTC/TZID check or
            // shift a DATE across midnight when converted to an instant.
            ensure!(
                !resource
                    || self
                        .value
                        .split(',')
                        .all(|v| v.len() != 8 && !v.ends_with('Z')),
                "Invalid zoned event time"
            );
            self.zone = Some(Arc::clone(zone));
        } else if resource || id.trim_start_matches('/').parse::<chrono_tz::Tz>().is_err() {
            // Only a read-only feed may treat an unknown zone as floating.
            ensure!(!resource, "Unsupported calendar time zone");
            self.params.remove("TZID");
        }
        Ok(())
    }
    fn moment(&self, value: &str) -> Result<Moment> {
        let wall = self.wall_time(value)?;
        self.instant(wall)
    }
    fn instant(&self, wall: Moment) -> Result<Moment> {
        match &self.zone {
            Some(zone) => zone.instant(wall),
            None => Ok(wall),
        }
    }
    // Use UTC as a wall clock for calendar-defined zones. Apply the offset
    // *after* enumeration, so a series keeps its hour across DST changes.
    fn wall_time(&self, value: &str) -> Result<Moment> {
        let tz = if self.zone.is_some() {
            Tz::Tz(chrono_tz::UTC)
        } else if value.ends_with('Z') {
            ensure!(self.param("TZID").is_empty(), "UTC time with a time zone");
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
    fn rule(&self, raw: &str) -> Result<RRule<Unvalidated>> {
        let rule = raw.parse::<RRule<Unvalidated>>()?;
        match &self.zone {
            Some(zone) => wall_rule(rule, |at| zone.offset_at(at)),
            None => Ok(rule),
        }
    }
    // Use the same calendar clock for the count guard on a series edit as
    // for displaying the occurrences, including the inclusive UTC UNTIL.
    pub(crate) fn count_rule(&self, start: i64, raw: &str, limit: usize) -> Result<usize> {
        let tz = self.wall_time(&self.value)?.timezone();
        let mut at = tz
            .timestamp_millis_opt(start)
            .single()
            .context("Invalid start")?;
        if let Some(zone) = &self.zone {
            at = tz.from_utc_datetime(&zone.local(at.to_utc()).context("Invalid start")?);
        }
        let set = RRuleSet::new(at)
            .rrule(self.rule(raw)?.validate(at)?)
            .limit();
        Ok((&set).into_iter().take(limit).count())
    }
    pub fn address(&self) -> Option<String> {
        let (scheme, email) = self.value.split_once(':')?;
        scheme
            .eq_ignore_ascii_case("mailto")
            .then(|| email.to_lowercase())
    }
}

// The iterator walks a synthetic UTC wall clock. Move its inclusive UTC
// bound onto that same clock, not the offset in effect at DTSTART.
fn wall_rule(
    rule: RRule<Unvalidated>,
    offset: impl FnOnce(i64) -> i64,
) -> Result<RRule<Unvalidated>> {
    if let Some(until) = rule.get_until() {
        if matches!(until.timezone(), Tz::Tz(chrono_tz::UTC)) {
            let wall = until
                .checked_add_signed(TimeDelta::seconds(offset(until.timestamp())))
                .context("Invalid recurrence end")?;
            return Ok(rule.until(wall));
        }
    }
    Ok(rule)
}

// A VTIMEZONE belongs to one calendar only. Store onsets in wall time;
// before the first onset the declared TZOFFSETFROM still applies.
#[derive(Debug, Default)]
pub(crate) struct Zone(Vec<Transition>);

#[derive(Debug, PartialEq)]
struct Transition {
    wall: Moment,
    daylight: bool,
    from: i64,
    to: i64,
}

impl Transition {
    // An onset is expressed in the clock *before* the change.
    fn utc(&self) -> i64 {
        self.wall.timestamp() - self.from
    }
}

impl Zone {
    fn finish(&mut self, resource: bool) -> Result<()> {
        self.0.sort_by_key(|t| t.wall);
        // DTSTART can also be the first instance of the observance rule.
        self.0.dedup();
        if resource {
            // Lookups for display and edits search in opposite directions.
            // Neither can safely use conflicting or out-of-order transitions.
            ensure!(
                self.0
                    .windows(2)
                    .all(|pair| pair[0].wall < pair[1].wall && pair[0].utc() < pair[1].utc()),
                "Conflicting time zone transitions"
            );
        }
        Ok(())
    }

    fn offset(&self, index: usize) -> i64 {
        if index == 0 {
            self.0[0].from
        } else {
            self.0[index - 1].to
        }
    }

    fn offset_at(&self, utc: i64) -> i64 {
        self.offset(self.0.partition_point(|t| t.utc() <= utc))
    }

    pub(crate) fn local(&self, utc: DateTime<Utc>) -> Option<NaiveDateTime> {
        utc.naive_utc()
            .checked_add_signed(TimeDelta::seconds(self.offset_at(utc.timestamp())))
    }

    fn instant(&self, wall: Moment) -> Result<Moment> {
        let utc = self
            .resolve(wall.naive_utc(), false)
            .context("Invalid event time")?;
        Ok(utc.with_timezone(&Tz::Tz(chrono_tz::UTC)))
    }

    // Never synthesize a missing wall time or silently choose between two
    // instants when moving a series across a change of offset.
    pub(crate) fn resolve(
        &self,
        local: NaiveDateTime,
        require_unique: bool,
    ) -> Option<DateTime<Utc>> {
        let wall = Tz::Tz(chrono_tz::UTC).from_utc_datetime(&local);
        let index = self.0.partition_point(|t| t.wall <= wall);
        let mut offset = self.offset(index);
        if let Some(next) = self
            .0
            .get(index)
            .filter(|t| t.utc() + t.to <= wall.timestamp())
        {
            if require_unique {
                return None;
            }
            // ical.js prefers standard time in the repeated hour. An existing
            // instant is writable only if this same choice round-trips.
            if !next.daylight || index == 0 || self.0[index - 1].daylight {
                offset = next.to;
            }
        }
        let utc = local
            .and_utc()
            .checked_sub_signed(TimeDelta::seconds(offset))?;
        (!require_unique || self.local(utc)? == local).then_some(utc)
    }

    fn observe(&mut self, props: &[Property], resource: bool, daylight: bool) -> Result<()> {
        let value = |name: &str| -> Result<&str> {
            let mut matching = props.iter().filter(|p| p.name == name);
            let prop = matching.next().context("Missing zone property")?;
            ensure!(
                !resource || matching.next().is_none(),
                "Duplicate zone property"
            );
            Ok(&prop.value)
        };
        let offset = |raw: &str| -> Result<i64> {
            ensure!(
                matches!(raw.len(), 5 | 7)
                    && raw.starts_with(['-', '+'])
                    && raw[1..].bytes().all(|b| b.is_ascii_digit()),
                "Invalid offset"
            );
            let h = raw[1..3].parse::<u32>()?;
            let m = raw[3..5].parse::<u32>()?;
            let s = if raw.len() == 7 {
                raw[5..].parse::<u32>()?
            } else {
                0
            };
            ensure!(h < 24 && m < 60 && s < 60, "Invalid offset");
            Ok(i64::from(h * 3600 + m * 60 + s) * if raw.starts_with('-') { -1 } else { 1 })
        };
        let from = offset(value("TZOFFSETFROM")?)?;
        let to = offset(value("TZOFFSETTO")?)?;
        let wall = |raw: &str| -> Result<Moment> {
            let at = NaiveDateTime::parse_from_str(raw.trim_end_matches('Z'), "%Y%m%dT%H%M%S")?;
            Ok(Tz::Tz(chrono_tz::UTC).from_utc_datetime(&at))
        };
        let start = wall(value("DTSTART")?)?;
        let mut add = |wall| -> Result<()> {
            ensure!(self.0.len() < 10000, "Too many zone transitions");
            self.0.push(Transition {
                wall,
                from,
                to,
                daylight,
            });
            Ok(())
        };
        // For yearly observances DTSTART seeds the rule. Outlook can use
        // the same nominal January anchor for two distinct transition dates.
        if !props.iter().any(|p| p.name == "RRULE") {
            add(start)?;
        }
        for p in props {
            if p.name == "RDATE" {
                for raw in p.value.split(',') {
                    let mut at = wall(raw)?;
                    if raw.ends_with('Z') {
                        at = at
                            .checked_add_signed(TimeDelta::seconds(from))
                            .context("Invalid transition")?;
                    }
                    add(at)?;
                }
            } else if p.name == "RRULE" {
                let rule = p.value.to_ascii_uppercase();
                ensure!(
                    rule.split(';').any(|part| part == "FREQ=YEARLY"),
                    "Unsupported zone recurrence"
                );
                let rule = wall_rule(rule.parse()?, |_| from)?.validate(start)?;
                for at in &RRuleSet::new(start).rrule(rule).limit() {
                    if at.year() > 2500 {
                        break;
                    }
                    add(at)?;
                }
            }
        }
        Ok(())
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
    template: OnceLock<Value>,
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
    pub(crate) fn excludes(&self, slot: &str) -> Result<bool> {
        for date in self.dates("EXDATE")? {
            if shown(date, self.all_day())? == slot {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn validate_recurrence(&self) -> Result<()> {
        ensure!(self.prop("EXRULE").is_none(), "Unsupported EXRULE");
        if let Some(id) = self.prop("RECURRENCE-ID") {
            ensure!(
                id.param("RANGE").is_empty() && !self.recurring(),
                "Unsupported series exception"
            );
        }
        if self.cancelled() {
            return Ok(());
        }
        ensure!(
            self.prop("EXDATE").is_none() || self.recurring(),
            "Unexpected EXDATE"
        );
        for name in ["RDATE", "EXDATE"] {
            for p in self.all(name) {
                for value in p.value.split(',') {
                    ensure!(
                        (value.len() == 8) == self.all_day(),
                        "Mixed recurrence dates"
                    );
                    p.moment(value)?;
                }
            }
        }
        for line in self.all("RRULE") {
            let start = self.prop("DTSTART").context("Missing start")?;
            start
                .rule(&line.value)?
                .validate(start.wall_time(&start.value)?)?;
        }
        Ok(())
    }

    pub(crate) fn times(&self, slot: Option<&str>) -> Result<Value> {
        let at = if let Some(key) = slot {
            let start = time(key)?;
            self.occurrences(Some(Range {
                start,
                end: start + 1,
            }))?
            .into_iter()
            .find(|at| at.timestamp_millis() == start)
            .context("That occurrence is no longer in the iCloud series.")?
        } else {
            self.start()?
        };
        self.basic(at)
    }

    fn occurrences(&self, range: Option<Range>) -> Result<Vec<Moment>> {
        let start = self.start()?;
        if !self.recurring() {
            return Ok(vec![start]);
        }
        let property = self.prop("DTSTART").context("Missing start")?;
        let wall = property.wall_time(&property.value)?;
        let mut set = RRuleSet::new(wall).rdate(wall);
        for line in self.all("RRULE") {
            let rule = property.rule(&line.value)?.validate(wall)?;
            set = set.rrule(rule);
        }
        // RDATE and EXDATE may use a different zone than DTSTART. Compare
        // instants, not the wall clock values used to walk the rule.
        let skipped: HashSet<_> = self.dates("EXDATE")?.into_iter().collect();
        let mut dates = std::collections::BTreeSet::new();
        for (i, at) in (&set.limit()).into_iter().enumerate() {
            let at = property.instant(at)?;
            if range.is_some_and(|r| at.timestamp_millis() >= r.end)
                || (range.is_none() && dates.len() > MAX_COUNTED)
            {
                break;
            }
            ensure!(i < 100000, "The series is too long to expand.");
            if !skipped.contains(&at) {
                dates.insert(at);
            }
        }
        for at in self.dates("RDATE")? {
            if !skipped.contains(&at) && range.is_none_or(|r| at.timestamp_millis() < r.end) {
                dates.insert(at);
            }
        }
        Ok(dates.into_iter().collect())
    }
    fn end(&self, at: Moment) -> Result<Moment> {
        let length = self.length(self.start()?)?;
        ensure!(length >= TimeDelta::zero(), "Invalid end");
        let all = self.all_day();
        if all {
            at.checked_add_days(chrono::Days::new(length.num_days().max(1) as u64))
        } else if let Some(zone) = self
            .prop("DTSTART")
            .and_then(|p| p.zone.as_ref())
            .filter(|_| self.recurring())
        {
            // ical.js adds the master's duration on the occurrence's clock,
            // not in UTC. The elapsed time can differ on a transition day.
            let end = zone
                .local(at.to_utc())
                .and_then(|local| local.checked_add_signed(length))
                .and_then(|wall| zone.resolve(wall, false))
                .context("Invalid end")?;
            Some(
                end.with_timezone(&at.timezone())
                    .max(at + TimeDelta::seconds(1)),
            )
        } else {
            at.checked_add_signed(length.max(TimeDelta::seconds(1)))
        }
        .context("Invalid end")
    }

    fn fields(&self) -> Value {
        let mut event = json!({"uid":self.value("UID"),"allDay":self.all_day(),"busy":!self.value("TRANSP").eq_ignore_ascii_case("TRANSPARENT"),"title":"(no title)"});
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
        event
    }

    fn basic(&self, at: Moment) -> Result<Value> {
        let mut event = self.fields();
        event["start"] = json!(shown(at, self.all_day())?);
        event["end"] = json!(shown(self.end(at)?, self.all_day())?);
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
            } else if org.address().is_some() {
                event["organizer"] = json!(&org.value["mailto:".len()..])
            }
        }
        if !all {
            let property = self.prop("DTSTART").context("Missing start")?;
            if property.value.ends_with('Z') {
                event["timeZone"] = json!("UTC");
            } else if let Ok(zone) = property
                .param("TZID")
                .trim_start_matches('/')
                .parse::<chrono_tz::Tz>()
            {
                event["timeZone"] = json!(zone.name());
            }
        }
        if let Some(slot) = self.slot()? {
            event["uid"] = json!(format!("{}-{slot}", self.value("UID")))
        }
        if self.recurring() {
            let lines: Vec<_> = self
                .all("RRULE")
                .iter()
                .map(|p| format!("RRULE:{}", p.value))
                .chain(
                    self.all("RDATE")
                        .iter()
                        .map(|p| format!("RDATE{}", &p.line[5..])),
                )
                .collect();
            ensure!(
                lines.iter().all(|l| !l.contains(['\r', '\n'])),
                "Invalid recurrence line."
            );
            let rule = repeat::decode(&lines, start.date_naive());
            let mut skipped = self
                .dates("EXDATE")?
                .into_iter()
                .map(|d| shown(d, all))
                .collect::<Result<Vec<_>>>()?;
            for exception in exceptions {
                if let Some(slot) = exception.slot()? {
                    skipped.push(slot)
                }
            }
            let mut seen = HashSet::new();
            skipped.retain(|date| seen.insert(date.clone()));
            let mut series = json!({"lines":lines,"rule":if rule=="other"{Value::Null}else{rule},"skipped":skipped,"moved":exceptions.iter().filter(|e|!e.cancelled()).count()});
            if self
                .all("RRULE")
                .iter()
                .all(|p| p.value.contains("COUNT=") || p.value.contains("UNTIL="))
            {
                let dates = self.occurrences(None)?;
                if dates.len() <= MAX_COUNTED {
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
    fn project(&self, at: Moment, end: Moment, source: &str, slot: Option<&str>) -> Result<Value> {
        let mut event = self.template.get_or_init(|| self.feed_fields()).clone();
        event["start"] = json!(shown(at, self.all_day())?);
        event["end"] = json!(shown(end, self.all_day())?);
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
        Ok(event)
    }

    fn feed_fields(&self) -> Value {
        let mut event = self.fields();
        event["editable"] = json!(false);
        if !self.alarms.is_empty() {
            event["reminders"] = json!(self.alarms)
        }
        if let Ok(url) = url::Url::parse(self.value("URL").trim()) {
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
            let mut guest = json!({"email":email,"response":p.response()});
            if !p.param("CN").is_empty() {
                guest["name"] = json!(p.param("CN"))
            }
            guests.push(guest);
        }
        if !guests.is_empty() {
            event["guests"] = Value::Array(guests)
        }
        event
    }
}

pub struct Calendar {
    pub name: String,
    pub events: Vec<Event>,
    resource: bool,
    zones: HashMap<String, Arc<Zone>>,
}
impl Calendar {
    pub fn parse(input: &str) -> Result<Self> {
        ensure!(input.len() <= MAX_BYTES, "Calendar too large");
        let mut cal = Self::read(input, false).map_err(|_| anyhow::anyhow!(NOT_A_CALENDAR))?;
        let masters: HashMap<_, _> = cal
            .events
            .iter()
            .filter(|e| e.prop("RECURRENCE-ID").is_none())
            .map(|e| (e.value("UID").to_owned(), e.recurring()))
            .collect();
        // A detached instance with no master is a single, with its own UID.
        // Duplicated exception slots resolve to the last change in the file.
        let mut seen = HashSet::new();
        cal.events.reverse();
        cal.events.retain_mut(|event| {
            let Some(changed) = event.prop("RECURRENCE-ID") else {
                return true;
            };
            match masters.get(event.value("UID")) {
                None => {
                    event.props.retain(|p| p.name != "RECURRENCE-ID");
                    true
                }
                Some(false) => false,
                Some(true) => seen.insert((event.value("UID").to_owned(), changed.value.clone())),
            }
        });
        cal.events.reverse();
        cal.events
            .sort_by_key(|event| event.recurring() || event.prop("RECURRENCE-ID").is_some());
        // Do not replace a previously good feed with invalid dates/rules on refresh.
        for event in cal.active() {
            event.validate_recurrence()?;
            event.end(event.start()?)?;
        }
        Ok(cal)
    }

    // Unlike a feed, a DAV resource is rewritten in full. Never drop malformed
    // components and then use the remaining events to authorize a write.
    pub(crate) fn resource(input: &str) -> Result<Self> {
        let calendar = Self::read(input, true)?;
        let uid = calendar
            .events
            .first()
            .context("Missing event")?
            .value("UID");
        let mut slots = HashSet::new();
        for event in &calendar.events {
            ensure!(
                event.value("UID") == uid && event.all("UID").len() == 1,
                "Invalid event identity"
            );
            for key in [
                "RECURRENCE-ID",
                "DTSTART",
                "DTEND",
                "DURATION",
                "STATUS",
                "ORGANIZER",
            ] {
                ensure!(event.all(key).len() <= 1, "Duplicate event property");
            }
            ensure!(slots.insert(event.slot()?), "Duplicate occurrence");
            event.validate_recurrence()?;
            if !event.cancelled() {
                if let Some(end) = event.prop("DTEND") {
                    ensure!(
                        event.prop("DURATION").is_none()
                            && (end.value.len() == 8) == event.all_day(),
                        "Invalid end"
                    );
                }
                event.times(None)?;
            }
        }
        if let Some(master) = calendar.master() {
            ensure!(
                calendar.events.len() == 1 || master.recurring() || master.cancelled(),
                "Unexpected series exception"
            );
            for key in slots.iter().flatten() {
                ensure!(
                    master.cancelled() || (key.len() == 10) == master.all_day(),
                    "Invalid recurrence ID"
                );
            }
        }
        Ok(calendar)
    }

    pub(crate) fn master(&self) -> Option<&Event> {
        self.events
            .iter()
            .find(|e| e.prop("RECURRENCE-ID").is_none())
    }

    pub(crate) fn zone(&self, id: &str) -> Option<&Zone> {
        self.zones.get(id).map(Arc::as_ref)
    }

    fn read(input: &str, resource: bool) -> Result<Self> {
        ensure!(input.len() <= MAX_BYTES, "Calendar too large");
        let mut stack = vec![];
        let mut calendar = Self {
            name: String::new(),
            events: vec![],
            resource,
            zones: HashMap::new(),
        };
        let mut event = Event::default();
        let mut done = false;
        let mut named = false;
        let mut triggered = false;
        let zones = &mut calendar.zones;
        let mut zone = Zone::default();
        let mut zone_id = String::new();
        let mut observation = vec![];
        let mut total_transitions = 0;
        for line in unfold(input) {
            let prop = Property::parse(&line).context("Invalid calendar property")?;
            ensure!(
                !stack.is_empty() || prop.name == "BEGIN",
                "Unexpected calendar property"
            );
            if resource {
                ensure!(prop.name != "METHOD" && !done, "Invalid CalDAV resource");
                if matches!(prop.name.as_str(), "BEGIN" | "END") {
                    ensure!(prop.params.is_empty(), "Invalid calendar boundary");
                }
                if prop.name == "BEGIN" {
                    ensure!(
                        stack.len() != 1
                            || prop.value.eq_ignore_ascii_case("VEVENT")
                            || prop.value.eq_ignore_ascii_case("VTIMEZONE"),
                        "Unexpected calendar component"
                    );
                    if prop.value.eq_ignore_ascii_case("VEVENT") {
                        ensure!(stack.len() == 1, "Unexpected nested event");
                    }
                }
            }
            if prop.name == "BEGIN" {
                ensure!(
                    !done && (!stack.is_empty() || prop.value.eq_ignore_ascii_case("VCALENDAR")),
                    "Not a calendar"
                );
                if prop.value.eq_ignore_ascii_case("VALARM") {
                    triggered = false;
                }
                stack.push(prop.value.to_ascii_uppercase());
            } else if prop.name == "END" {
                ensure!(
                    stack.pop().as_deref() == Some(&prop.value.to_ascii_uppercase()),
                    "Incomplete calendar"
                );
                if stack.len() == 2
                    && stack[1] == "VTIMEZONE"
                    && matches!(
                        prop.value.to_ascii_uppercase().as_str(),
                        "STANDARD" | "DAYLIGHT"
                    )
                {
                    zone.observe(
                        &observation,
                        resource,
                        prop.value.eq_ignore_ascii_case("DAYLIGHT"),
                    )?;
                    observation.clear();
                } else if stack.len() == 1 && prop.value.eq_ignore_ascii_case("VTIMEZONE") {
                    total_transitions += zone.0.len();
                    ensure!(
                        total_transitions <= 100000,
                        "Too many time zone transitions"
                    );
                    zone.finish(resource)?;
                    if resource {
                        ensure!(
                            !zone.0.is_empty()
                                && !zone_id.is_empty()
                                && !zones.contains_key(&zone_id),
                            "Missing or duplicate time zone definition"
                        );
                    }
                    if !zone.0.is_empty() && !zone_id.is_empty() {
                        zones.insert(
                            std::mem::take(&mut zone_id),
                            Arc::new(std::mem::take(&mut zone)),
                        );
                    }
                    zone_id.clear();
                    zone.0.clear();
                } else if stack.len() == 1 && prop.value.eq_ignore_ascii_case("VEVENT") {
                    if !event.value("UID").is_empty()
                        && (event.prop("DTSTART").is_some() || (resource && event.cancelled()))
                    {
                        calendar.events.push(std::mem::take(&mut event))
                    } else {
                        ensure!(!resource, "Missing UID or start");
                    }
                    event = Event::default();
                }
                done = stack.is_empty();
            } else {
                match stack.last().map(String::as_str) {
                    Some("VCALENDAR")
                        if stack.len() == 1 && !named && prop.name == "X-WR-CALNAME" =>
                    {
                        calendar.name = unescape(&prop.value);
                        named = true;
                    }
                    Some("VTIMEZONE") if stack.len() == 2 && prop.name == "TZID" => {
                        ensure!(
                            !resource || (zone_id.is_empty() && !prop.value.trim().is_empty()),
                            "Invalid time zone identifier"
                        );
                        zone_id = prop.value
                    }
                    Some("STANDARD" | "DAYLIGHT")
                        if stack.len() == 3 && stack[1] == "VTIMEZONE" =>
                    {
                        observation.push(prop)
                    }
                    Some("VEVENT") if stack.len() == 2 => event.props.push(prop),
                    Some("VALARM")
                        if stack.len() == 3
                            && stack[1] == "VEVENT"
                            && prop.name == "TRIGGER"
                            && !triggered =>
                    {
                        triggered = true;
                        if !prop.param("RELATED").eq_ignore_ascii_case("END")
                            && !prop.param("VALUE").eq_ignore_ascii_case("DATE-TIME")
                        {
                            if let Some(secs) = duration(&prop.value).filter(|s| *s <= 0) {
                                event.alarms.push(((secs.unsigned_abs() + 30) / 60) as i64)
                            }
                        }
                    }
                    _ => (),
                }
            }
        }
        ensure!(done, "This is not an iCalendar file.");
        for event in &mut calendar.events {
            for prop in &mut event.props {
                if !resource && prop.name == "RRULE" {
                    prop.value.make_ascii_uppercase();
                }
                prop.resolve_zone(zones, resource)?;
            }
        }
        Ok(calendar)
    }

    fn exceptions(&self) -> HashMap<&str, Vec<&Event>> {
        let mut by_uid = HashMap::<_, Vec<_>>::new();
        for event in &self.events {
            if event.prop("RECURRENCE-ID").is_some() {
                by_uid.entry(event.value("UID")).or_default().push(event);
            }
        }
        by_uid
    }
    fn active(&self) -> impl Iterator<Item = &Event> {
        let cancelled: HashSet<_> = self
            .events
            .iter()
            .filter(|e| e.cancelled() && e.prop("RECURRENCE-ID").is_none())
            .map(|e| e.value("UID"))
            .collect();
        self.events
            .iter()
            .filter(move |e| !e.cancelled() && !cancelled.contains(e.value("UID")))
    }
    pub fn import(&self) -> Result<Vec<Value>> {
        let mut rows = vec![];
        let exceptions = self.exceptions();
        for e in self.active() {
            rows.push(
                e.import(
                    exceptions
                        .get(e.value("UID"))
                        .map(Vec::as_slice)
                        .unwrap_or_default(),
                )?,
            )
        }
        rows.sort_by_cached_key(|e| time(crate::text(e, "start")).unwrap_or_default());
        Ok(rows)
    }

    pub fn expand(&self, source: &str, range: Range) -> Result<Vec<Value>> {
        let mut out = vec![];
        let mut projected_bytes = 0;
        let mut add = |event: &Event, at: Moment, slot: Option<&str>| -> Result<()> {
            if event.cancelled() {
                return Ok(());
            }
            let end = event.end(at)?;
            if at.timestamp_millis() < range.end && end.timestamp_millis() > range.start {
                // A short recurring rule can otherwise replicate a multi-MB
                // description or guest list thousands of times in one window.
                projected_bytes += event
                    .props
                    .iter()
                    .filter(|p| !matches!(p.name.as_str(), "RDATE" | "EXDATE" | "RRULE"))
                    .map(|p| p.line.len())
                    .sum::<usize>();
                ensure!(
                    projected_bytes <= 2 * MAX_BYTES,
                    "Expanded calendar too large."
                );
                let mut row = event.project(at, end, source, slot)?;
                if self.resource {
                    if let Some(id) = slot {
                        row["slot"] = json!(id);
                    }
                }
                out.push(row);
                ensure!(out.len() <= 50000, "Too many calendar events.");
            }
            Ok(())
        };
        let exceptions = self.exceptions();
        for event in self.active() {
            if let Some(slot) = event.slot()? {
                // DAV resources can consist solely of a detached instance.
                if self.resource && self.master().is_none() {
                    add(event, event.start()?, Some(&slot))?;
                }
                continue;
            }
            if !event.recurring() {
                add(event, event.start()?, None)?;
                continue;
            }
            let changes = exceptions
                .get(event.value("UID"))
                .map(Vec::as_slice)
                .unwrap_or_default();
            let mut by_slot = HashMap::new();
            for changed in changes {
                by_slot.insert(changed.slot()?.context("Missing occurrence")?, *changed);
            }
            let length = event.length(event.start()?)?.num_milliseconds();
            for at in event.occurrences(Some(range))? {
                // Avoid building a JSON event for each historical slot. For
                // all-day events local midnights can straddle DST boundaries.
                if !event.all_day()
                    && at.timestamp_millis().saturating_add(length.max(1000)) <= range.start
                {
                    continue;
                }
                let key = shown(at, event.all_day())?;
                if let Some(changed) = by_slot.remove(&key) {
                    if !changed.cancelled() {
                        add(changed, changed.start()?, Some(&key))?;
                    }
                } else {
                    add(event, at, Some(&key))?;
                }
            }
            // A moved event can enter the range from either side (or from
            // an EXDATE). Keep the original file order for unvisited slots.
            for changed in changes {
                if let Some(slot) = changed.slot()? {
                    if by_slot.remove(&slot).is_some() && !changed.cancelled() {
                        add(changed, changed.start()?, Some(&slot))?;
                    }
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

    fn calendar(events: &str) -> Result<Calendar> {
        Calendar::parse(&format!(
            "BEGIN:VCALENDAR\nVERSION:2.0\nX-WR-CALNAME:Work\n{events}\nEND:VCALENDAR"
        ))
    }

    #[test]
    fn embedded_zones_are_calendar_local_and_preserve_wall_time() -> Result<()> {
        let event = "BEGIN:VEVENT\nUID:lunch\nDTSTART;TZID=Office:20261026T120000\nDURATION:PT1H\nRRULE:FREQ=WEEKLY;COUNT=3\nEND:VEVENT";
        let floating = calendar(event)?.import()?;
        let zone = "BEGIN:VTIMEZONE
TZID:Office
BEGIN:STANDARD
DTSTART:20071104T020000
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
TZOFFSETFROM:-0400
TZOFFSETTO:-0500
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:20070311T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
TZOFFSETFROM:-0500
TZOFFSETTO:-0400
END:DAYLIGHT
END:VTIMEZONE";
        let cal = calendar(&format!("{event}\n{zone}"))?;
        let rows = cal.expand("ics:1", Range::parse("2026-10-01", "2026-12-01")?)?;
        assert_eq!(rows[0]["start"], "2026-10-26T16:00:00.000Z");
        assert_eq!(rows[1]["start"], "2026-11-02T17:00:00.000Z");
        let import = cal.import()?;
        assert_eq!(import[0]["series"]["last"], "2026-11-09T17:00:00.000Z");
        assert!(import[0].get("timeZone").is_none());
        assert_eq!(floating, calendar(event)?.import()?);
        Ok(())
    }

    const OFFICE: &str = "BEGIN:VTIMEZONE
TZID:Office/Example
BEGIN:STANDARD
DTSTART:19700101T000000
TZOFFSETFROM:+0530
TZOFFSETTO:+0530
END:STANDARD
END:VTIMEZONE";
    const LUNCH: &str = "BEGIN:VEVENT
UID:lunch
DTSTART;TZID=Office/Example:20261102T120000
DTEND;TZID=Office/Example:20261102T130000
RRULE:FREQ=DAILY;COUNT=2
END:VEVENT";

    #[test]
    fn dav_resolves_only_this_resources_zone_even_after_the_event() -> Result<()> {
        let data = format!("BEGIN:VCALENDAR\n{LUNCH}\n{OFFICE}\nEND:VCALENDAR");
        let cal = Calendar::resource(&data)?;
        let range = Range::parse("2026-11-02T00:00:00Z", "2026-11-04T00:00:00Z")?;
        let rows = cal.expand("icloud:test", range)?;
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["start"], "2026-11-02T06:30:00.000Z");
        assert_eq!(rows[0]["end"], "2026-11-02T07:30:00.000Z");
        assert_eq!(rows[1]["slot"], "2026-11-03T06:30:00.000Z");
        let conflict = data.replace(
            "END:VTIMEZONE",
            "BEGIN:DAYLIGHT\nDTSTART:19700101T000000\nTZOFFSETFROM:+0530\nTZOFFSETTO:+0630\nEND:DAYLIGHT\nEND:VTIMEZONE",
        );
        assert!(Calendar::resource(&conflict).is_err());
        let missing = data.replace(OFFICE, "");
        assert!(Calendar::resource(&missing).is_err());
        assert!(Calendar::parse(&missing).is_ok());
        assert!(Calendar::resource(&data.replace(OFFICE, &format!("{OFFICE}\n{OFFICE}"))).is_err());
        assert!(Calendar::resource(&data.replace("T120000", "T120000Z")).is_err());
        assert!(
            Calendar::resource(&data.replace("TZOFFSETTO:", "TZOFFSETTO:+0100\nTZOFFSETTO:"))
                .is_err()
        );
        Ok(())
    }

    #[test]
    fn dav_exceptions_compare_original_instants_across_time_zones() -> Result<()> {
        let event = LUNCH.replace(
            "END:VEVENT",
            "EXDATE;TZID=Office/Example:20261102T120000
RDATE;TZID=Office/Example:20261104T120000
END:VEVENT",
        );
        let moved = "BEGIN:VEVENT
UID:lunch
RECURRENCE-ID;TZID=Office/Example:20261103T120000
DTSTART:20261103T140000Z
END:VEVENT";
        let data = format!("BEGIN:VCALENDAR\n{OFFICE}\n{event}\n{moved}\nEND:VCALENDAR");
        let cal = Calendar::resource(&data)?;
        let rows = cal.expand("icloud:test", Range::parse("2026-11-01", "2026-11-06")?)?;
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["slot"], "2026-11-03T06:30:00.000Z");
        assert_eq!(rows[0]["start"], "2026-11-03T14:00:00.000Z");
        assert_eq!(rows[1]["start"], "2026-11-04T06:30:00.000Z");
        assert!(cal.master().unwrap().excludes("2026-11-02T06:30:00.000Z")?);
        let duplicate = moved.replace(";TZID=Office/Example:20261103T120000", ":20261103T063000Z");
        assert!(
            Calendar::resource(&data.replace(moved, &format!("{moved}\n{duplicate}"))).is_err()
        );
        Ok(())
    }

    #[test]
    fn changed_and_cancelled_slots_belong_only_to_their_series() -> Result<()> {
        let daily = |uid: &str| {
            format!("BEGIN:VEVENT\nUID:{uid}\nDTSTART:20261102T090000Z\nDURATION:PT30M\nRRULE:FREQ=DAILY;COUNT=3\nEND:VEVENT")
        };
        let cal = calendar(&format!(
            "{}\n{}\nBEGIN:VEVENT
UID:team
RECURRENCE-ID:20261103T090000Z
SUMMARY:Later
DTSTART:20261103T150000Z
DURATION:PT30M
END:VEVENT
BEGIN:VEVENT
UID:team
RECURRENCE-ID:20261104T090000Z
STATUS:CANCELLED
DTSTART:20261104T090000Z
END:VEVENT",
            daily("team"),
            daily("focus")
        ))?;
        let rows = cal.expand("ics:1", Range::parse("2026-11-01", "2026-12-01")?)?;
        assert_eq!(rows.len(), 5);
        assert_eq!(rows[1]["id"], "team_2026-11-03T15:00:00.000Z");
        assert_eq!(rows[1]["title"], "Later");
        assert_eq!(rows.iter().filter(|e| e["uid"] == "focus").count(), 3);
        let imported = cal.import()?;
        assert_eq!(imported.len(), 3);
        assert_eq!(
            imported[0]["series"]["skipped"],
            json!(["2026-11-03T09:00:00.000Z", "2026-11-04T09:00:00.000Z"])
        );
        assert_eq!(imported[1]["series"]["moved"], 0);
        assert_eq!(imported[2]["uid"], "team-2026-11-03T09:00:00.000Z");
        Ok(())
    }

    #[test]
    fn detached_change_is_single_and_alerts_are_scoped_to_the_event() -> Result<()> {
        let cal = calendar(
            "BEGIN:VTODO
BEGIN:VALARM
TRIGGER:-PT4M
END:VALARM
END:VTODO
BEGIN:VEVENT
UID:offsite
RECURRENCE-ID;VALUE=DATE:20261125
DTSTART;VALUE=DATE:20261126
TRANSP:TRANSPARENT
LOCATION:Room 4
URL:https://user:pass@example.test/private
ATTENDEE;CN=Guest;PARTSTAT=accepted:mailto:Guest@example.test
ATTENDEE;PARTSTAT=TENTATIVE:MAILTO:Two@example.test
ATTENDEE:urn:uuid:test
ORGANIZER:mailto:Host@example.test
BEGIN:VALARM
TRIGGER:-PT14M30S
END:VALARM
BEGIN:VALARM
TRIGGER;RELATED=END:-PT5M
END:VALARM
BEGIN:VALARM
TRIGGER;VALUE=DATE-TIME:20261125T090000Z
END:VALARM
END:VEVENT",
        )?;
        assert_eq!(cal.name, "Work");
        let rows = cal.expand("ics:1", Range::parse("2026-11-01", "2026-12-01")?)?;
        assert_eq!(
            rows[0],
            json!({"uid":"offsite","id":"offsite","sourceId":"ics:1","title":"(no title)","start":"2026-11-26","end":"2026-11-27","location":"Room 4","allDay":true,"busy":false,"recurring":false,"editable":false,"reminders":[15],"guests":[{"email":"guest@example.test","name":"Guest","response":"accepted"},{"email":"two@example.test","response":"maybe"}]})
        );
        let row = &cal.import()?[0];
        assert_eq!(row["uid"], "offsite");
        assert_eq!(row["organizer"], "Host@example.test");
        assert_eq!(row["guests"], 3);
        assert!(row.get("timeZone").is_none());
        Ok(())
    }

    #[test]
    fn moved_in_from_outside_and_folded_extra_dates() -> Result<()> {
        let cal = calendar(
            "BEGIN:VEVENT
UID:month
DTSTART:20261105T100000Z
DURATION:PT1H
RDATE:20261205T100000Z,
 20270105T100000Z
RRULE:FREQ=MONTHLY;COUNT=3
EXDATE:20270105T100000Z,20270105T100000Z
URL:javascript:invalid
END:VEVENT
BEGIN:VEVENT
UID:month
RECURRENCE-ID:20261205T100000Z
DTSTART:20261128T100000Z
DURATION:PT1H
URL:https://example.test
END:VEVENT",
        )?;
        let rows = cal.expand("ics:1", Range::parse("2026-11-01", "2026-12-01")?)?;
        assert_eq!(rows.len(), 2);
        assert!(rows[0].get("url").is_none());
        assert_eq!(rows[1]["url"], "https://example.test/");
        let imported = cal.import()?;
        assert_eq!(
            imported[0]["series"],
            json!({"lines":["RRULE:FREQ=MONTHLY;COUNT=3","RDATE:20261205T100000Z,20270105T100000Z"],"rule":null,"count":2,"last":"2026-12-05T10:00:00.000Z","skipped":["2027-01-05T10:00:00.000Z","2026-12-05T10:00:00.000Z"],"moved":1})
        );
        Ok(())
    }

    #[test]
    fn unbounded_or_very_long_series_do_not_report_a_false_last_date() -> Result<()> {
        for rule in ["FREQ=DAILY", "FREQ=DAILY;COUNT=5001"] {
            let events = calendar(&format!(
                "BEGIN:VEVENT\nUID:a\nDTSTART;VALUE=DATE:20270301\nRRULE:{rule}\nEND:VEVENT"
            ))?
            .import()?;
            assert!(events[0]["series"].get("count").is_none());
            assert!(events[0]["series"].get("last").is_none());
        }
        Ok(())
    }
}
