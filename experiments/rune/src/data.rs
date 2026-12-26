//! Reads a copy of MyCal Next's cache. Read-only: this experiment never changes a calendar.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::rc::Rc;

use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone};
use rusqlite::{Connection, OpenFlags, params};
use serde::Deserialize;

const DAY_MS: i64 = 86_400_000;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    id: String,
    source_id: String,
    title: String,
    start: String,
    end: String,
    all_day: bool,
    busy: bool,
    response: Option<String>,
    color: Option<String>,
    working_location: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Calendar {
    source_id: String,
    title: String,
    color: String,
}

#[derive(Clone, Debug)]
pub struct Event {
    pub key: Rc<str>,
    pub title: String,
    pub calendar: Rc<str>,
    pub color: rune::Color,
    pub start: NaiveDateTime,
    pub end: NaiveDateTime,
    /// In the all-day row: all-day events, working locations, and timed events of a day or longer.
    pub in_all_day_row: bool,
    pub busy: bool,
    pub declined: bool,
}

pub struct Store {
    db: Connection,
    calendars: HashMap<String, (Rc<str>, rune::Color)>,
    hidden: HashSet<String>,
}

fn local(text: &str) -> Option<NaiveDateTime> {
    if let Ok(day) = NaiveDate::parse_from_str(text, "%Y-%m-%d") {
        return Some(day.and_time(NaiveTime::MIN));
    }
    Some(DateTime::parse_from_rfc3339(text).ok()?.with_timezone(&Local).naive_local())
}

fn epoch_ms(day: NaiveDate) -> i64 {
    let midnight = day.and_time(NaiveTime::MIN);
    Local.from_local_datetime(&midnight).earliest().map_or(0, |t| t.timestamp_millis())
}

/// The calendars switched off in MyCal Next, from the settings that it imported.
fn hidden(dir: &Path) -> Option<HashSet<String>> {
    let text = std::fs::read_to_string(dir.join("window-import.json")).ok()?;
    let saved: HashMap<String, String> = serde_json::from_str(&text).ok()?;
    serde_json::from_str(saved.get("hidden-accounts")?).ok()
}

impl Store {
    pub fn open(dir: &Path) -> Result<Self, Box<dyn std::error::Error>> {
        let db = Connection::open_with_flags(dir.join("events.db"), OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let text = std::fs::read_to_string(dir.join("calendars.json"))?;
        let calendars = serde_json::from_str::<Vec<Calendar>>(&text)?
            .into_iter()
            .map(|c| (c.source_id, (c.title.into(), rune::hex(&c.color).unwrap_or(rune::Color::srgb(0x3257d6)))))
            .collect();
        Ok(Self { db, calendars, hidden: hidden(dir).unwrap_or_default() })
    }

    pub fn events(&self, first: NaiveDate, after: NaiveDate) -> rusqlite::Result<Vec<Event>> {
        // The index starts with the source, so each query names the sources.
        let mut query = self.db.prepare_cached(
            "SELECT data FROM events WHERE source_id=?1 AND start_ms<?3 AND end_ms>?2",
        )?;
        // All-day events are stored in UTC, so the range is a day wider on both sides.
        let (from, to) = (epoch_ms(first) - DAY_MS, epoch_ms(after) + DAY_MS);
        let mut events = vec![];
        for source in self.calendars.keys().filter(|source| !self.hidden.contains(*source)) {
            let mut rows = query.query(params![source, from, to])?;
            while let Some(row) = rows.next()? {
                let parsed = serde_json::from_slice::<Record>(row.get_ref(0)?.as_bytes()?);
                events.extend(parsed.ok().and_then(|record| self.event(record)));
            }
        }
        events.retain(|e| e.start.date() < after && e.end >= first.and_time(NaiveTime::MIN));
        events.sort_by(|a, b| a.start.cmp(&b.start).then(b.end.cmp(&a.end)).then(a.key.cmp(&b.key)));
        Ok(events)
    }

    fn event(&self, record: Record) -> Option<Event> {
        let (start, end) = (local(&record.start)?, local(&record.end)?);
        let (calendar, color) = self.calendars.get(&record.source_id)?;
        Some(Event {
            key: format!("{}/{}", record.source_id, record.id).replace('/', "|").into(),
            title: record.title,
            calendar: Rc::clone(calendar),
            color: record.color.as_deref().and_then(rune::hex).unwrap_or(*color),
            start,
            end,
            in_all_day_row: record.all_day
                || record.working_location.is_some()
                || end - start >= chrono::Duration::days(1),
            busy: record.busy,
            declined: record.response.as_deref() == Some("declined"),
        })
    }
}
