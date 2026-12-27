//! Days, times and how they are written. As `src/renderer/dates.ts`, `panning.ts` and `go-to-date.ts`.

use chrono::{
    DateTime, Datelike, Days, Duration, Local, Months, NaiveDate, NaiveDateTime, NaiveTime,
    SecondsFormat, TimeZone, Utc, Weekday,
};
use chrono_tz::Tz;

use crate::language;

/// A stored time on this Mac's clock. An all-day event's dates are days here, not in UTC.
pub fn local(text: &str) -> Option<NaiveDateTime> {
    if let Ok(day) = text.parse::<NaiveDate>() {
        return Some(day.and_time(NaiveTime::MIN));
    }
    Some(
        DateTime::parse_from_rfc3339(text)
            .ok()?
            .with_timezone(&Local)
            .naive_local(),
    )
}

/// The instant of a time on this Mac's clock. A time that the clock skips in spring is an hour later.
pub fn instant(at: NaiveDateTime) -> DateTime<Utc> {
    instant_in(&Local, at)
}

/// The instant of a time on the clocks of a zone.
pub fn instant_in(zone: &impl TimeZone, at: NaiveDateTime) -> DateTime<Utc> {
    let found = |at| zone.from_local_datetime(&at).earliest();
    found(at)
        .or_else(|| found(at + Duration::hours(1)))
        .map_or_else(|| at.and_utc(), |t| t.to_utc())
}

/// A time as the backend takes it.
pub fn wire(at: NaiveDateTime) -> String {
    wired(instant(at))
}

pub fn wired(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub fn midnight(day: NaiveDate) -> NaiveDateTime {
    day.and_time(NaiveTime::MIN)
}

pub fn add(day: NaiveDate, days: i64) -> NaiveDate {
    day + Duration::days(days)
}

/// 0 is Sunday, as `Date.getDay()` in the settings that MyCal imports.
pub fn weekday(day: NaiveDate) -> u32 {
    day.weekday().num_days_from_sunday()
}

pub fn is_weekend(day: NaiveDate) -> bool {
    matches!(day.weekday(), Weekday::Sat | Weekday::Sun)
}

pub fn start_of_week(day: NaiveDate, week_start: u32) -> NaiveDate {
    day - Days::new(u64::from((weekday(day) + 7 - week_start) % 7))
}

pub fn month_start(day: NaiveDate) -> NaiveDate {
    day.with_day(1).unwrap_or(day)
}

pub fn add_months(day: NaiveDate, months: i32) -> NaiveDate {
    let by = Months::new(months.unsigned_abs());
    let moved = if months < 0 {
        month_start(day).checked_sub_months(by)
    } else {
        month_start(day).checked_add_months(by)
    };
    moved.unwrap_or(day)
}

/// Six whole weeks that cover the month of `day`: the height stays the same from month to month.
pub fn month_grid(day: NaiveDate, week_start: u32) -> impl Iterator<Item = NaiveDate> {
    let first = start_of_week(month_start(day), week_start);
    (0..42).map(move |i| add(first, i))
}

pub fn iso_week(day: NaiveDate) -> u32 {
    day.iso_week().week()
}

/// The local days that a time range touches, with the day after the last.
pub fn days_touched(start: NaiveDateTime, end: NaiveDateTime) -> (NaiveDate, NaiveDate) {
    let ends_at_midnight = end.time() == NaiveTime::MIN && end > start;
    (
        start.date(),
        if ends_at_midnight {
            end.date()
        } else {
            add(end.date(), 1)
        },
    )
}

pub fn time(at: NaiveDateTime, use_24_hour: bool) -> String {
    clock(at.time(), use_24_hour)
}

fn write(at: NaiveTime, form: language::Form) -> String {
    language::here().write(NaiveDate::default().and_time(at), form)
}

pub fn clock(at: NaiveTime, use_24_hour: bool) -> String {
    write(
        at,
        if use_24_hour {
            language::TIME
        } else {
            language::TIME_12
        },
    )
}

/// A label among the hours: "08:00" or "8 AM". A zone with a half-hour offset shows its minutes.
pub fn hour(at: NaiveTime, use_24_hour: bool) -> String {
    let whole = chrono::Timelike::minute(&at) == 0;
    if whole && !use_24_hour {
        write(at, language::HOUR_12)
    } else {
        clock(at, use_24_hour)
    }
}

pub fn range(start: NaiveDateTime, end: NaiveDateTime, use_24_hour: bool) -> String {
    format!("{} – {}", time(start, use_24_hour), time(end, use_24_hour))
}

/// "Wed, Nov 18, 3:00 – 4:00 PM", or the days of an all-day event.
pub fn event_time(
    start: NaiveDateTime,
    end: NaiveDateTime,
    all_day: bool,
    use_24_hour: bool,
) -> String {
    let day = |at: NaiveDateTime| language::day(at.date(), language::WEEKDAY_AND_DAY);
    if all_day {
        // The end is the day after the last; people read the last day.
        let last = end - Duration::days(1);
        return if last > start {
            language::here().range("EEEMMMd", start, last, || {
                format!("{} – {}", day(start), day(last))
            })
        } else {
            day(start)
        };
    }
    let parts = if use_24_hour {
        "EEEMMMdHHmm"
    } else {
        "EEEMMMdhmm"
    };
    language::here().range(parts, start, end, || {
        let (from, to) = (time(start, use_24_hour), time(end, use_24_hour));
        if start.date() != end.date() {
            return format!("{}, {from} – {}, {to}", day(start), day(end));
        }
        if from == to {
            return format!("{}, {from}", day(start));
        }
        // "PM" is said once for both.
        let half = |time: &str| time.split_once(' ').map(|(_, half)| half.to_owned());
        let from = match half(&from) {
            shared if shared.is_some() && shared == half(&to) => &from[..from.len() - 3],
            _ => &from,
        };
        format!("{}, {from} – {to}", day(start))
    })
}

/// "in 25 min", "in 2 h 5 min".
pub fn starts_in(ms: i64) -> String {
    let minutes = (ms as f64 / 60_000.0).ceil().max(1.0) as i64;
    match (minutes / 60, minutes % 60) {
        (0, rest) => format!("in {rest} min"),
        (hours, 0) => format!("in {hours} h"),
        (hours, rest) => format!("in {hours} h {rest} min"),
    }
}

/// The time in another zone when this Mac's clock says `at`.
pub fn in_zone(at: NaiveDateTime, zone: Tz) -> NaiveDateTime {
    instant(at).with_timezone(&zone).naive_local()
}

/// The time zone of this Mac.
pub fn local_zone() -> Option<Tz> {
    let name = std::env::var("TZ").ok().or_else(|| {
        Some(
            std::fs::read_link("/etc/localtime")
                .ok()?
                .to_string_lossy()
                .split_once("zoneinfo/")?
                .1
                .to_owned(),
        )
    })?;
    name.parse().ok()
}

/// A short name for a zone, such as "PST" or "GMT+1".
pub fn zone_label(zone: Tz, at: NaiveDateTime) -> String {
    let there = instant(at).with_timezone(&zone);
    if let Some(name) = language::here().zone(zone, there.naive_utc()) {
        return name;
    }
    let name = there.format("%Z").to_string();
    // As browsers write them in English: only the zones of the United States go by their letters.
    let lettered =
        zone.name().starts_with("America/") || zone.name() == "Pacific/Honolulu" || zone == Tz::UTC;
    if lettered && name.chars().all(|c| c.is_ascii_alphabetic()) {
        return name;
    }
    offset(zone, at).0
}

/// How far a zone is from GMT, as "GMT+5:30" and in minutes.
pub fn offset(zone: Tz, at: NaiveDateTime) -> (String, i32) {
    let there = instant(at).with_timezone(&zone);
    let minutes = chrono::Offset::fix(there.offset()).local_minus_utc() / 60;
    let sign = if minutes < 0 { '-' } else { '+' };
    let (hours, rest) = (minutes.abs() / 60, minutes.abs() % 60);
    let name = if rest == 0 {
        format!("GMT{sign}{hours}")
    } else {
        format!("GMT{sign}{hours}:{rest:02}")
    };
    (name, minutes)
}

const MONTHS: [&str; 12] = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
];
const WEEKDAYS: [&str; 7] = [
    "sunday",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
];

/// A name by itself or by its first three letters or more.
fn named(names: &[&str], text: &str) -> Option<u32> {
    (text.len() >= 3)
        .then(|| names.iter().position(|name| name.starts_with(text)))?
        .map(|at| at as u32)
}

/// A day and month in the year typed, or else the next time that date comes.
fn in_year(month: u32, day: u32, year: Option<i32>, today: NaiveDate) -> Option<NaiveDate> {
    let date = |year| NaiveDate::from_ymd_opt(year, month, day);
    match year {
        Some(year) => date(year),
        None => date(today.year())
            .filter(|found| *found >= today)
            .or_else(|| date(today.year() + 1)),
    }
}

/// The date someone means by what they typed: "tomorrow", a weekday, "18 nov", "18/11", "2026-12-01",
/// a month, a year or "week 47". Without a year it is the next time that date comes.
pub fn parse(typed: &str, today: NaiveDate, day_first: bool) -> Option<NaiveDate> {
    let text = typed.trim().to_lowercase();
    let whole = |text: &str| text.parse::<u32>().ok();
    match text.as_str() {
        "today" => return Some(today),
        "tomorrow" => return Some(add(today, 1)),
        "yesterday" => return Some(add(today, -1)),
        _ => {}
    }
    let words: Vec<&str> = text
        .split([' ', ','])
        .filter(|word| !word.is_empty())
        .collect();
    let (next, day) = match words[..] {
        ["next", day] => (7, day),
        [day] => (0, day),
        _ => (0, ""),
    };
    if let Some(day) = named(&WEEKDAYS, day) {
        return Some(add(today, i64::from((day + 7 - weekday(today)) % 7) + next));
    }
    let numbers: Option<Vec<u32>> = text.split(['.', '/', '-']).map(whole).collect();
    match numbers.as_deref() {
        Some([year, month, day]) if *year > 999 => {
            return NaiveDate::from_ymd_opt(*year as i32, *month, *day);
        }
        Some([first, second, rest @ ..]) if rest.len() < 2 => {
            let (day, month) = if day_first {
                (*first, *second)
            } else {
                (*second, *first)
            };
            return in_year(month, day, rest.first().map(|year| *year as i32), today);
        }
        Some([year]) if text.len() == 4 => return NaiveDate::from_ymd_opt(*year as i32, 1, 1),
        _ => {}
    }
    let week = text
        .strip_prefix("week")
        .or_else(|| text.strip_prefix('w'))
        .map(str::trim)
        .unwrap_or_default();
    let mut parts = week.split(' ').map(whole);
    if let Some(Some(number)) = parts.next() {
        let year = parts
            .next()
            .flatten()
            .map_or(today.year(), |year| year as i32);
        return NaiveDate::from_isoywd_opt(year, number, Weekday::Mon);
    }
    let month = words.iter().find_map(|word| named(&MONTHS, word))? + 1;
    let numbers: Vec<u32> = words.iter().filter_map(|word| whole(word)).collect();
    let year = numbers.iter().find(|n| **n > 31).map(|n| *n as i32);
    if words.len() != numbers.len() + 1 || numbers.len() > 1 + usize::from(year.is_some()) {
        return None;
    }
    in_year(
        month,
        numbers.iter().find(|n| **n <= 31).copied().unwrap_or(1),
        year,
        today,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(text: &str) -> NaiveDate {
        text.parse().unwrap()
    }

    #[test]
    fn a_typed_date_is_read_in_every_way_people_write_it() {
        // A Saturday.
        let today = day("2026-12-26");
        for (typed, meant) in [
            ("Tomorrow", "2026-12-27"),
            ("fri", "2027-01-01"),
            ("next friday", "2027-01-08"),
            ("2026-12-01", "2026-12-01"),
            ("18/11", "2027-11-18"),
            ("18.11.2026", "2026-11-18"),
            ("Nov 18, 2026", "2026-11-18"),
            ("18 november", "2027-11-18"),
            ("mar", "2027-03-01"),
            ("mar 2028", "2028-03-01"),
            ("2028", "2028-01-01"),
            ("week 2 2027", "2027-01-11"),
        ] {
            assert_eq!(parse(typed, today, true), Some(day(meant)), "{typed}");
        }
        assert_eq!(parse("11/18", today, false), Some(day("2027-11-18")));
        for typed in ["31 feb", "week 60", "wedding", "18 nov 3", ""] {
            assert_eq!(parse(typed, today, true), None, "{typed}");
        }
    }

    #[test]
    fn times_are_written_as_calendars_write_them() {
        let at = |text: &str| text.parse::<NaiveDateTime>().unwrap();
        let (start, end) = (at("2026-11-18T15:00:00"), at("2026-11-18T16:30:00"));
        assert_eq!(
            event_time(start, end, false, true),
            "Wed, Nov 18, 15:00 – 16:30"
        );
        assert_eq!(
            event_time(start, end, false, false),
            "Wed, Nov 18, 3:00 – 4:30 PM"
        );
        assert_eq!(
            event_time(at("2026-11-18T09:00:00"), start, false, false),
            "Wed, Nov 18, 9:00 AM – 3:00 PM"
        );
        assert_eq!(
            event_time(start, start, false, false),
            "Wed, Nov 18, 3:00 PM"
        );
        let (start, end) = (at("2026-11-18T00:00:00"), at("2026-11-20T00:00:00"));
        assert_eq!(
            event_time(start, end, true, true),
            "Wed, Nov 18 – Thu, Nov 19"
        );
        assert_eq!(starts_in(125 * 60_000), "in 2 h 5 min");
        assert_eq!(
            days_touched(start, end),
            (day("2026-11-18"), day("2026-11-20"))
        );
    }
}
