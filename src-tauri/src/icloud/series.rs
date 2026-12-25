use super::*;
use crate::ics::{self, Calendar, Property};
use chrono::{DateTime, NaiveDate, NaiveDateTime, TimeZone, Utc};
use chrono_tz::Tz;
use std::sync::LazyLock;

const UNSUPPORTED: &str = "Change one occurrence at a time for this iCloud series.";
const INVALID_ZONE: &str = "MyCal does not have the time zone rules for this iCloud series.";
const AMBIGUOUS: &str = "This iCloud time is ambiguous in its time zone. Pick another time.";

// Keep the server's own definitions. Supply any new references (including RDATE)
// from the same time zone library as the Electron app, never from a single observed offset.
pub(super) fn define_zones(lines: &mut Vec<String>) -> Result<()> {
    static ZONES: LazyLock<HashMap<String, String>> = LazyLock::new(|| {
        serde_json::from_str(include_str!("../../target/assets/zones.json"))
            .expect("generated time zone definitions")
    });
    let mut existing = HashSet::new();
    let mut required = std::collections::BTreeSet::new();
    for p in lines.iter().filter_map(|line| Property::parse(line)) {
        if p.name == "TZID" {
            existing.insert(p.value);
        } else if !p.param("TZID").is_empty() {
            required.insert(p.param("TZID").to_owned());
        }
    }
    let mut definitions = vec![];
    for id in required {
        if !existing.contains(&id) {
            definitions.extend(ics::unfold(ZONES.get(&id).context(INVALID_ZONE)?));
        }
    }
    if !definitions.is_empty() {
        let at = lines
            .iter()
            .position(|line| line.eq_ignore_ascii_case("BEGIN:VEVENT"))
            .context(INVALID)?;
        lines.splice(at..at, definitions);
    }
    Ok(())
}

// Keep the clock with its name: a resource may even override a known
// IANA name. Never use another calendar's definition to encode a change.
#[derive(Clone, Copy)]
pub(super) enum Clock<'a> {
    Iana(Tz),
    Embedded(&'a str, &'a ics::Zone),
}

impl<'a> Clock<'a> {
    pub(super) fn named(id: &'a str, calendar: Option<&'a Calendar>) -> Result<Self> {
        if let Some(zone) = calendar.and_then(|cal| cal.zone(id)) {
            Ok(Self::Embedded(id, zone))
        } else {
            Ok(Self::Iana(id.parse().context(INVALID_ZONE)?))
        }
    }

    fn id(self) -> &'a str {
        match self {
            Self::Iana(tz) => tz.name(),
            Self::Embedded(id, _) => id,
        }
    }

    fn local(self, at: DateTime<Utc>) -> Result<NaiveDateTime> {
        match self {
            Self::Iana(tz) => Ok(at.with_timezone(&tz).naive_local()),
            Self::Embedded(_, zone) => zone.local(at).context(AMBIGUOUS),
        }
    }

    fn wall(self, value: &str) -> Result<NaiveDateTime> {
        self.local(DateTime::parse_from_rfc3339(value)?.to_utc())
    }

    fn utc(self, wall: NaiveDateTime) -> Result<DateTime<Utc>> {
        match self {
            Self::Iana(tz) => tz.from_local_datetime(&wall).single().map(|t| t.to_utc()),
            Self::Embedded(_, zone) => zone.resolve(wall, true),
        }
        .context(AMBIGUOUS)
    }
}

pub(super) fn zone<'a>(
    start: &'a Property,
    calendar: Option<&'a Calendar>,
) -> Result<Option<Clock<'a>>> {
    if start.value.len() == 8 || start.value.ends_with('Z') {
        return Ok(None);
    }
    let id = start.param("TZID");
    ensure!(
        !id.is_empty(),
        "MyCal cannot safely change this floating iCloud time."
    );
    Ok(Some(Clock::named(id, calendar)?))
}

pub(super) fn when(key: &str, value: &str, zone: Option<Clock<'_>>) -> Result<String> {
    if value.len() == 10 {
        return Ok(format!(
            "{key};VALUE=DATE:{}",
            value.parse::<NaiveDate>()?.format("%Y%m%d")
        ));
    }
    let at = DateTime::parse_from_rfc3339(value)?.to_utc();
    if let Some(clock) =
        zone.filter(|z| !matches!(z, Clock::Iana(tz) if matches!(tz.name(), "UTC" | "Etc/UTC")))
    {
        let local = clock.local(at)?;
        let round_trip = match clock {
            Clock::Iana(tz) => tz
                .from_local_datetime(&local)
                .earliest()
                .context(AMBIGUOUS)?
                .to_utc(),
            Clock::Embedded(_, rules) => rules.resolve(local, false).context(AMBIGUOUS)?,
        };
        ensure!(round_trip == at, AMBIGUOUS);
        let id = clock.id();
        ensure!(!id.contains(['"', '\r', '\n', '\0']), INVALID_ZONE);
        let quote = if id.contains([',', ';', ':']) {
            "\""
        } else {
            ""
        };
        Ok(format!(
            "{key};TZID={quote}{id}{quote}:{}",
            local.format("%Y%m%dT%H%M%S")
        ))
    } else {
        Ok(format!("{key}:{}", at.format("%Y%m%dT%H%M%SZ")))
    }
}

// The renderer sends a selected occurrence, not the master. Measure and apply
// the edit in the series clock, not the computer's zone or elapsed UTC time.
fn shift(base: &str, shown: &str, wanted: &str, tz: Clock<'_>) -> Result<String> {
    if base.len() == 10 {
        let days = wanted.parse::<NaiveDate>()? - shown.parse::<NaiveDate>()?;
        return Ok(base
            .parse::<NaiveDate>()?
            .checked_add_signed(days)
            .context(INVALID)?
            .to_string());
    }
    let moved = tz
        .wall(base)?
        .checked_add_signed(tz.wall(wanted)? - tz.wall(shown)?)
        .context(INVALID)?;
    let value = tz.utc(moved)?;
    crate::iso(value.timestamp_millis())
}

pub(super) fn update_series(
    calendar: &Calendar,
    slot: &str,
    old: &mut Value,
    next: &mut Value,
) -> Result<()> {
    let master = calendar.master().context(CHANGED)?;
    let timing = ["start", "end", "allDay"]
        .iter()
        .any(|key| old[key] != next[key]);
    if !timing && next.get("repeat").is_none() {
        return Ok(());
    }
    ensure!(
        calendar.events.len() == 1
            && master.prop("RDATE").is_none()
            && master.prop("EXDATE").is_none()
            && master.all("RRULE").len() == 1,
        UNSUPPORTED
    );
    if !timing {
        return Ok(());
    }
    ensure!(next["allDay"] == master.all_day(), UNSUPPORTED);
    let start_zone = zone(master.prop("DTSTART").context(INVALID)?, Some(calendar))?;
    if let Some(end) = master.prop("DTEND") {
        ensure!(
            zone(end, Some(calendar))?.map(Clock::id) == start_zone.map(Clock::id),
            UNSUPPORTED
        );
    }
    let tz = start_zone.unwrap_or(Clock::Iana(chrono_tz::UTC));
    let base = master.times(None)?;
    let observed = master.times(Some(slot))?;
    let day = |s: &str| -> Result<NaiveDate> {
        if master.all_day() {
            Ok(s.parse()?)
        } else {
            Ok(tz.wall(s)?.date())
        }
    };
    if next.get("repeat").is_none() && old["start"] != next["start"] {
        let changes_day = day(slot)? != day(text(next, "start"))?;
        for part in master.value("RRULE").split(';') {
            match part
                .split('=')
                .next()
                .unwrap_or_default()
                .to_ascii_uppercase()
                .as_str()
            {
                "BYDAY" | "BYMONTHDAY" | "BYMONTH" | "BYWEEKNO" | "BYYEARDAY" if !changes_day => (),
                "BYDAY" | "BYMONTHDAY" | "BYMONTH" | "BYWEEKNO" | "BYYEARDAY" => anyhow::bail!("This iCloud repeat rule fixes which days the events fall on. Change the rule or move just this event."),
                "FREQ" | "COUNT" | "INTERVAL" | "WKST" | "UNTIL" => (),
                // BYHOUR etc. can put the edited master outside its own rule.
                _ => anyhow::bail!("Change the repeat rule or move just this event."),
            }
        }
    }
    for key in ["start", "end"] {
        ensure!(
            crate::time(text(old, key))? == crate::time(text(&observed, key))?,
            CHANGED
        );
        next[key] = json!(shift(
            text(&base, key),
            text(&observed, key),
            text(next, key),
            tz
        )?);
        old[key] = base[key].clone();
    }
    Ok(())
}

// Move an inclusive end in the series clock, then count both rules before
// sending. A UTC UNTIL may straddle a daylight-saving transition.
pub(super) fn shift_until(
    calendar: &Calendar,
    old: &Value,
    next: &Value,
    lines: &mut [String],
) -> Result<()> {
    if next.get("repeat").is_some() || old["start"] == next["start"] {
        return Ok(());
    }
    let master = calendar.master().context(CHANGED)?;
    let rule = master.value("RRULE");
    let mut parts: Vec<String> = rule.split(';').map(str::to_owned).collect();
    let Some(part) = parts
        .iter_mut()
        .find(|p| p.to_ascii_uppercase().starts_with("UNTIL="))
    else {
        return Ok(());
    };
    let property = master.prop("DTSTART").context(INVALID)?;
    let tz = zone(property, Some(calendar))?.unwrap_or(Clock::Iana(chrono_tz::UTC));
    let before = text(old, "start");
    let after = text(next, "start");
    let until = &part[6..];
    let moved = if master.all_day() {
        let date = NaiveDate::parse_from_str(until, "%Y%m%d")?;
        let delta = after.parse::<NaiveDate>()? - before.parse::<NaiveDate>()?;
        date.checked_add_signed(delta)
            .context(INVALID)?
            .format("%Y%m%d")
            .to_string()
    } else {
        let format = "%Y%m%dT%H%M%S";
        let utc = until.ends_with('Z');
        let date = NaiveDateTime::parse_from_str(until.trim_end_matches('Z'), format)?;
        let local = if utc { tz.local(date.and_utc())? } else { date };
        let moved = local
            .checked_add_signed(tz.wall(after)? - tz.wall(before)?)
            .context(INVALID)?;
        if utc {
            tz.utc(moved)?.format("%Y%m%dT%H%M%SZ").to_string()
        } else {
            moved.format(format).to_string()
        }
    };
    *part = format!("UNTIL={moved}");
    let updated = parts.join(";");
    let count = |start: &str, rule: &str| -> Result<usize> {
        let n = property.count_rule(crate::time(start)?, rule, 30_000)?;
        ensure!(
            n < 30_000,
            "This series is too long to check. Move just this event."
        );
        Ok(n)
    };
    ensure!(count(before,rule)?==count(after,&updated)?,"That move changes the number of occurrences. Change the repeat rule or move just this event.");
    let line = lines
        .iter_mut()
        .find(|s| Property::parse(s).is_some_and(|p| p.name == "RRULE"))
        .context(INVALID)?;
    *line = format!("RRULE:{updated}");
    Ok(())
}
