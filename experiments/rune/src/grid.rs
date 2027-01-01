//! What the calendar shows: the view, the days it has room for, and its events ready to draw.

use std::collections::HashMap;
use std::ops::Range;
use std::rc::Rc;

use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime};
use rune::Color;

use crate::copies::stacks;
use crate::dates;
use crate::language;
use crate::model::Event;
use crate::prefs::{LOCAL_ZONE, Prefs, Settings, ZoneColumn};
use crate::sources::Sources;
use crate::theme::parse;

#[derive(Clone, Copy, Debug, Hash, PartialEq, Eq)]
pub enum View {
    Day,
    Days,
    Week,
    Month,
    Year,
}

impl View {
    pub const ALL: [Self; 5] = [Self::Day, Self::Days, Self::Week, Self::Month, Self::Year];

    /// The names FullCalendar has for them, so that the stored view of MyCal can be read.
    pub const fn wire(self) -> &'static str {
        match self {
            Self::Day => "timeGridDay",
            Self::Days => "timeGridDays",
            Self::Week => "timeGridWeek",
            Self::Month => "dayGridMonth",
            Self::Year => "multiMonthYear",
        }
    }

    pub fn label(self, day_count: u32) -> String {
        match self {
            Self::Day => "Day".into(),
            Self::Days => format!("{day_count} days"),
            Self::Week => "Week".into(),
            Self::Month => "Month".into(),
            Self::Year => "Year".into(),
        }
    }

    /// The views with hours, which pan sideways through the days.
    pub const fn has_hours(self) -> bool {
        matches!(self, Self::Day | Self::Days | Self::Week)
    }
}

/// An event with what every view needs to draw it.
#[derive(Clone, Debug)]
pub struct Entry {
    /// Its place in `Grid::events`, and those of its copies on other calendars.
    pub event: usize,
    pub under: Vec<usize>,
    pub key: Rc<str>,
    pub start: NaiveDateTime,
    pub end: NaiveDateTime,
    /// For an event in the all-day row: its first day, and the day after its last.
    pub days: Option<(NaiveDate, NaiveDate)>,
    pub color: Color,
    pub past: bool,
}

/// How many columns can be scrolled to on each side before the columns are counted again. Small enough
/// that a position in points is exact.
const REACH: i32 = 180;

/// The days of a view, in columns: a day each in the views with hours, a week in the month, and the
/// whole year.
pub struct Grid {
    pub view: View,
    /// The first day of column 0. In the views with hours always a Monday, so that a week without its
    /// weekend is five columns.
    origin: NaiveDate,
    weekends: bool,
    week_start: u32,
    pub visible: i32,
    /// The first column in view, and the first one drawn.
    pub shown: i32,
    drawn: i32,
    /// How far a scroll in the month or the year has moved past the top of the first column in view.
    pub offset: f32,
    pub events: Vec<Event>,
    pub entries: Vec<Entry>,
    /// Counts changes to the entries: what is drawn from them is drawn again.
    pub revision: u64,
    pub loaded: Option<(NaiveDate, NaiveDate)>,
    pub loading: Option<(NaiveDate, NaiveDate)>,
}

impl Grid {
    pub fn new(prefs: &Prefs, today: NaiveDate) -> Self {
        let view = View::ALL
            .into_iter()
            .find(|view| Some(view.wire()) == prefs.view.as_deref())
            .unwrap_or(View::Week);
        let mut grid = Self {
            view,
            origin: today,
            weekends: true,
            week_start: 1,
            visible: 7,
            shown: 0,
            drawn: 0,
            offset: 0.0,
            events: vec![],
            entries: vec![],
            revision: 0,
            loaded: None,
            loading: None,
        };
        grid.place(&prefs.settings, today);
        grid
    }

    /// Counts the columns again around a day: its week, its month or its year comes to the edge, or the
    /// day itself in the views of a few days.
    pub fn place(&mut self, settings: &Settings, day: NaiveDate) {
        self.weekends = settings.show_weekends;
        self.week_start = settings.week_start;
        self.offset = 0.0;
        self.visible = match self.view {
            View::Day | View::Year => 1,
            View::Days => settings.day_count as i32,
            View::Week => self.week() as i32,
            View::Month => 6,
        };
        let first = match self.view {
            View::Day | View::Days => day,
            View::Week if self.weekends => dates::start_of_week(day, (self.week_start + 6) % 7),
            View::Week => dates::start_of_week(day, self.week_start),
            View::Month => dates::start_of_week(dates::month_start(day), self.week_start),
            View::Year => day.with_ordinal(1).unwrap_or(day),
        };
        self.count_from(first);
    }

    /// Gives the column of this day its number, in the middle of all that can be scrolled to.
    fn count_from(&mut self, first: NaiveDate) {
        self.origin = match self.view {
            View::Year => first,
            View::Month => dates::add(first, i64::from(-REACH) * 7),
            _ => dates::add(
                dates::start_of_week(first, 1),
                -i64::from(REACH) / self.week() * 7,
            ),
        };
        self.shown = self.column(first);
        self.center();
    }

    /// Keep the middle of the visible week when the leading days disappear or return.
    pub fn place_again(&mut self, settings: &Settings) {
        if self.view == View::Week && self.weekends != settings.show_weekends {
            self.place(settings, dates::add(self.focus(), 3));
            return;
        }
        let (first, offset, moved) = (
            self.date(self.shown),
            self.offset,
            self.week_start != settings.week_start,
        );
        self.place(settings, self.focus());
        if !moved || self.view == View::Year {
            (self.shown, self.offset) = (self.column(first), offset);
            self.center();
        }
    }

    /// Counts the columns again around the days in view when these are far from where the count began.
    /// True when it did.
    pub fn recount(&mut self) -> bool {
        let far = self.view != View::Year && (self.shown - REACH).abs() > REACH / 2;
        if far {
            let first = self.date(self.shown);
            self.count_from(first);
            self.revision += 1;
        }
        far
    }

    /// Columns drawn on each side of those in view.
    const fn buffer(&self) -> i32 {
        match self.view {
            View::Year => 0,
            View::Month => 8,
            View::Day => 7,
            _ => 10,
        }
    }

    const fn week(&self) -> i64 {
        if self.weekends { 7 } else { 5 }
    }

    /// The first column on or after a date; a weekend day that is not shown gives the Monday after it.
    pub fn column(&self, day: NaiveDate) -> i32 {
        let days = (day - self.origin).num_days();
        match self.view {
            View::Year => return day.year() - self.origin.year(),
            View::Month => return days.div_euclid(7) as i32,
            _ => {}
        }
        let (weeks, rest) = (days.div_euclid(7), days.rem_euclid(7));
        (weeks * self.week() + rest.min(self.week())) as i32
    }

    pub fn date(&self, column: i32) -> NaiveDate {
        if self.view == View::Year {
            return self
                .origin
                .with_year(self.origin.year() + column)
                .unwrap_or(self.origin);
        }
        let column = i64::from(column);
        if self.view == View::Month {
            return dates::add(self.origin, column * 7);
        }
        dates::add(
            self.origin,
            column.div_euclid(self.week()) * 7 + column.rem_euclid(self.week()),
        )
    }

    pub fn columns(&self) -> Range<i32> {
        self.drawn..self.drawn + self.visible + 2 * self.buffer()
    }

    /// Whether this day is among those that are drawn.
    pub fn draws(&self, day: NaiveDate) -> bool {
        let column = self.column(day);
        self.columns().contains(&column) && self.date(column) == day
    }

    /// The column that the places of the others are counted from.
    pub const fn anchor(&self) -> i32 {
        self.drawn + self.buffer()
    }

    /// Draws the same number of days on both sides of those in view.
    pub const fn center(&mut self) {
        self.drawn = self.shown - self.buffer();
    }

    pub const fn total(&self) -> i32 {
        2 * REACH + 7
    }

    /// The days of a week that show.
    pub fn week_days(&self, first: NaiveDate) -> Vec<NaiveDate> {
        (0..7)
            .map(|day| dates::add(first, day))
            .filter(|day| self.weekends || !dates::is_weekend(*day))
            .collect()
    }

    /// The days to ask events for, with the day after the last.
    pub fn range(&self) -> (NaiveDate, NaiveDate) {
        let columns = self.columns();
        (self.date(columns.start), self.date(columns.end))
    }

    /// The days in view, with the day after the last.
    pub fn in_view(&self) -> (NaiveDate, NaiveDate) {
        let after = self.shown + self.visible;
        (
            self.date(self.shown),
            if self.view.has_hours() {
                dates::add(self.date(after - 1), 1)
            } else {
                self.date(after)
            },
        )
    }

    /// The day whose month the title says. Most of six weeks belong to the month of the day in their middle.
    pub fn focus(&self) -> NaiveDate {
        let first = self.date(self.shown);
        if self.view == View::Month {
            dates::month_start(dates::add(first, 21))
        } else {
            first
        }
    }

    /// The week that most days in view belong to.
    pub fn week_number(&self) -> u32 {
        let (first, after) = self.in_view();
        dates::iso_week(dates::add(first, (after - first).num_days() / 2))
    }

    /// How wide a day is. Chromium keeps the scrolled days a whole number of 64ths of a pixel wide.
    pub fn day_width(&self, room: f32) -> f32 {
        (room * 128.0 / self.visible as f32).floor() / 128.0
    }

    /// Follows the scrolling. True when other days have to be drawn.
    pub fn scrolled_to(&mut self, column: i32) -> bool {
        let before = self.shown;
        self.shown = column;
        let around = 2 * self.buffer();
        let margin = if self.view == View::Month {
            around / 4
        } else {
            (self.visible * 2).max(4).min(around / 3)
        };
        let left = column - self.drawn;
        if left < margin || left > around - margin {
            self.center();
        }
        before != column
    }

    pub fn needs_events(&self) -> bool {
        self.loading != Some(self.range())
    }

    pub fn arrange(&mut self, prefs: &Prefs, sources: &Sources, now: NaiveDateTime) {
        let places: HashMap<*const Event, usize> = self
            .events
            .iter()
            .enumerate()
            .map(|(at, event)| (std::ptr::from_ref(event), at))
            .collect();
        let at = |event: &Event| places[&std::ptr::from_ref(event)];
        let shown = self.events.iter().filter(|event| prefs.shows(event));
        let mut entries: Vec<Entry> = stacks(shown, |id| sources.order_of(id))
            .into_iter()
            .filter_map(|stack| {
                let event = stack.top;
                let (start, end) = dates::span(&event.start, &event.end)?;
                let whole = event.all_day
                    || event.working_location.is_some()
                    || end - start >= Duration::days(1);
                let days = whole.then(|| {
                    if event.all_day {
                        (start.date(), end.date().max(dates::add(start.date(), 1)))
                    } else {
                        dates::days_touched(start, end)
                    }
                });
                Some(Entry {
                    event: at(event),
                    under: stack.under.into_iter().map(at).collect(),
                    key: event.occurrence().into(),
                    start,
                    end,
                    days,
                    color: parse(
                        event
                            .color
                            .as_deref()
                            .unwrap_or_else(|| sources.color_of(&event.source_id)),
                    ),
                    // Among whole days, what is over today is still of today.
                    past: match days {
                        Some((_, after)) => after <= now.date(),
                        None if self.view == View::Month => end <= dates::midnight(now.date()),
                        None => end <= now,
                    },
                })
            })
            .collect();
        entries.sort_by(|a, b| {
            let title = |entry: &Entry| &self.events[entry.event].title;
            let place = |entry: &Entry| self.events[entry.event].working_location.is_none();
            let span = |entry: &Entry| {
                entry
                    .days
                    .map_or((entry.start, entry.end), |(first, after)| {
                        (dates::midnight(first), dates::midnight(after))
                    })
            };
            let ((a_start, a_end), (b_start, b_end)) = (span(a), span(b));
            (place(a).cmp(&place(b)))
                .then(a_start.cmp(&b_start))
                .then((b_end - b_start).cmp(&(a_end - a_start)))
                .then(a.days.is_none().cmp(&b.days.is_none()))
                .then_with(|| title(a).cmp(title(b)))
        });
        self.entries = entries;
        self.revision += 1;
    }

    /// Every day an event is on, with the day after the last.
    pub fn days_of(entry: &Entry) -> (NaiveDate, NaiveDate) {
        entry
            .days
            .unwrap_or_else(|| dates::days_touched(entry.start, entry.end))
    }

    pub fn event(&self, entry: &Entry) -> &Event {
        &self.events[entry.event]
    }
}

/// Which of the days that show an event is on: from the first of them on, up to the last.
pub fn columns_of(days: &[NaiveDate], from: NaiveDate, to: NaiveDate) -> (usize, usize) {
    (
        days.partition_point(|day| *day < from),
        days.partition_point(|day| *day < to),
    )
}

/// The part of a day outside working hours, in hours.
pub fn off_hours(settings: &Settings, day: NaiveDate) -> Vec<(f32, f32)> {
    if !settings.shade_working_hours {
        return vec![];
    }
    let hour = |text: &str| {
        let mut parts = text
            .split(':')
            .map(|part| part.parse::<f32>().unwrap_or(0.0));
        parts.next().unwrap_or(0.0) + parts.next().unwrap_or(0.0) / 60.0
    };
    if dates::is_weekend(day) {
        return vec![(0.0, 24.0)];
    }
    [
        (0.0, hour(&settings.work_start)),
        (hour(&settings.work_end), 24.0),
    ]
    .into_iter()
    .filter(|(from, to)| to > from)
    .collect()
}

/// The columns of hours in view. A narrow window shows only this Mac's hours.
pub fn zones(settings: &Settings, narrow: bool) -> impl Iterator<Item = (usize, &ZoneColumn)> {
    settings
        .zone_columns
        .iter()
        .enumerate()
        .filter(move |(_, column)| !narrow || column.zone == LOCAL_ZONE)
}

/// The zone of a column, by its name.
pub fn zone_id(column: &ZoneColumn) -> String {
    if column.zone == LOCAL_ZONE {
        dates::local_zone().map_or_else(|| "UTC".into(), |zone| zone.name().to_owned())
    } else {
        column.zone.clone()
    }
}

/// The hours of a day on the clock of a zone, as the labels of a column say them.
pub fn hour_labels(zone: &ZoneColumn, day: NaiveDate, use_24_hour: bool) -> Vec<String> {
    let there = zone.zone.parse::<chrono_tz::Tz>().ok();
    (0..24)
        .map(|hour| {
            let at = day.and_time(NaiveTime::from_hms_opt(hour, 0, 0).unwrap_or(NaiveTime::MIN));
            dates::hour(
                there.map_or(at, |zone| dates::in_zone(at, zone)).time(),
                use_24_hour,
            )
        })
        .collect()
}

pub fn title(day: NaiveDate, short: bool) -> (String, String) {
    (
        language::day(
            day,
            if short {
                language::SHORT_MONTH
            } else {
                language::MONTH
            },
        ),
        day.year().to_string(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn grid(view: &str, weekends: bool, today: &str) -> Grid {
        let stored = json!({ "view": view, "settings": { "showWeekends": weekends } });
        let prefs = Prefs::from_values(stored.as_object().unwrap().clone());
        Grid::new(&prefs, today.parse().unwrap())
    }

    #[test]
    fn a_week_without_its_weekend_has_five_columns() {
        let whole = grid("timeGridWeek", true, "2026-11-20");
        let day = |text: &str| text.parse::<NaiveDate>().unwrap();
        assert_eq!(
            (whole.visible, whole.in_view()),
            (7, (day("2026-11-15"), day("2026-11-22")))
        );
        assert_eq!(whole.week_number(), 47);
        let short = grid("timeGridWeek", false, "2026-11-20");
        assert_eq!(
            (short.visible, short.in_view()),
            (5, (day("2026-11-16"), day("2026-11-21")))
        );
        let monday = short.column(day("2026-11-23"));
        assert_eq!(
            short.column(day("2026-11-21")),
            monday,
            "a Saturday goes to the Monday after it"
        );
        assert_eq!(
            (short.date(monday), short.date(monday - 1)),
            (day("2026-11-23"), day("2026-11-20"))
        );
    }

    #[test]
    fn a_month_is_six_weeks_that_scroll() {
        let mut month = grid("dayGridMonth", true, "2026-11-20");
        let day = |text: &str| text.parse::<NaiveDate>().unwrap();
        assert_eq!(
            (month.in_view(), month.focus()),
            ((day("2026-10-26"), day("2026-12-07")), day("2026-11-01"))
        );
        assert_eq!(month.range(), (day("2026-08-31"), day("2027-02-01")));
        month.scrolled_to(month.shown + 3);
        assert_eq!(month.focus(), day("2026-12-01"));
    }

    #[test]
    fn a_year_starts_in_january() {
        let year = grid("multiMonthYear", true, "2026-11-20");
        let day = |text: &str| text.parse::<NaiveDate>().unwrap();
        assert_eq!(
            (year.in_view(), year.range()),
            (
                (day("2026-01-01"), day("2027-01-01")),
                (day("2026-01-01"), day("2027-01-01"))
            )
        );
    }

    #[test]
    fn the_drawn_days_follow_the_scrolling() {
        let mut grid = grid("timeGridWeek", true, "2026-11-20");
        let (first, drawn) = (grid.shown, grid.columns());
        assert!(grid.scrolled_to(first + 2));
        assert_eq!(grid.columns(), drawn);
        grid.scrolled_to(first + 9);
        assert_eq!(grid.columns().start, first - 1);
    }
}
