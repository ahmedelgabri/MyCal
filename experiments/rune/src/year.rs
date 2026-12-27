//! The year: twelve small months. Under each day a dot for every calendar with something on it.

use std::collections::HashMap;

use chrono::{Datelike, NaiveDate};
use rune::tok::TextStyle;
use rune::{Color, El, Key, KeyEvent, Mods, el, memo, row, text};

use crate::dates;
use crate::grid::View;
use crate::kit::pressable;
use crate::language;
use crate::model::{Event, Reply};
use crate::state::State;
use crate::theme::{Theme, css, pixel};

pub const KEY: &str = "year";
const PAD: f32 = 6.0;
const LEAST: f32 = 168.0;
/// A dot, and the step from one to the next.
const DOT: (f32, f32) = (3.0, 4.5);

pub struct Measures {
    size: (f32, f32),
    across: u32,
    /// A hundredth of the smaller side of a month.
    unit: f32,
    tile: (f32, f32),
    /// Where the scroll position is when January is at the top.
    pub top: f32,
}

impl Measures {
    /// Square months and whole rows first. The days stay readable when the year has to scroll.
    pub fn of(s: &State) -> Self {
        let (width, height) = s.calendar_size();
        let room = (width / 160.0) as u32;
        let wanted = if width >= 2.1 * height {
            6
        } else if width >= 0.9 * height {
            4
        } else {
            3
        };
        let across = [6, 4, 3, 2]
            .into_iter()
            .find(|count| *count <= room && *count <= wanted)
            .unwrap_or(1);
        let rows = 12 / across;
        let unit = (width / across as f32).min((height * across as f32 / 12.0).max(LEAST)) / 100.0;
        let tile = (
            css((width - 2.0 * PAD) / across as f32),
            ((height - 2.0 * PAD) / rows as f32).max(LEAST),
        );
        let most = (PAD + rows as f32 * tile.1 - height).max(0.0);
        Self {
            size: (width, height),
            across,
            unit,
            tile,
            top: PAD.min(most),
        }
    }

    fn place(&self, month: u32) -> (f32, f32) {
        (
            PAD + css((month % self.across) as f32 * (self.size.0 - 2.0 * PAD) / self.across as f32),
            PAD + (month / self.across) as f32 * self.tile.1,
        )
    }

    /// How far to scroll for the month of a day: not at all when it shows under January.
    pub fn offset_of(&self, day: NaiveDate) -> f32 {
        let top = self.place(day.month0()).1;
        if top - self.top + self.tile.1 > self.size.1 {
            top - PAD
        } else {
            0.0
        }
    }
}

pub fn view(s: &State, t: &Theme, dark: bool) -> El {
    let m = Measures::of(s);
    let (width, height) = m.size;
    let first = s.grid.focus();
    let version = (
        s.grid.revision,
        dark,
        width.to_bits(),
        height.to_bits(),
        first,
        s.now.date(),
        s.years.contains_key(&first),
    );
    let months = memo("months", version, || {
        let dots = dots(s, t);
        el().size(width, height).children((0..12).map(|at| {
            let (x, y) = m.place(at);
            month(s, t, &m, dates::add_months(first, at as i32), &dots).absolute(x, y)
        }))
    });
    let content = el()
        .size(width, height.max(PAD + (12 / m.across) as f32 * m.tile.1))
        .child(months);
    let area = el()
        .key(KEY)
        .size(width, height)
        .scroll_xy()
        .role("list")
        .label(first.year().to_string());
    area.on_scroll_offset_state(crate::scrolled).child(content)
}

/// What a dot needs of an event. A year can have many thousands, so no more of them is kept.
pub struct Dot {
    days: (NaiveDate, NaiveDate),
    source_id: String,
    color: Option<String>,
    declined: bool,
}

/// A working location is a label for the day, not an event: it has no dot.
pub fn kept(events: &[Event]) -> Vec<Dot> {
    let events = events
        .iter()
        .filter(|event| event.working_location.is_none());
    events
        .filter_map(|event| {
            let (start, end) = dates::span(&event.start, &event.end)?;
            Some(Dot {
                days: dates::days_touched(start, end),
                source_id: event.source_id.clone(),
                color: event.color.clone(),
                declined: event.response == Some(Reply::Declined),
            })
        })
        .collect()
}

/// The colors of the events of each day, at most three: a year shows where something is, and whose.
/// Until the year in view has its answer, they are of the events it had before.
pub fn dots(s: &State, t: &Theme) -> HashMap<NaiveDate, Vec<Color>> {
    let mut days: HashMap<NaiveDate, Vec<Color>> = HashMap::new();
    let (first, after) = s.grid.in_view();
    let loaded = (s.grid.loaded == Some((first, after))).then(|| kept(&s.grid.events));
    let all = loaded.as_ref().or_else(|| s.years.get(&first));
    for dot in all.into_iter().flatten() {
        if !s.prefs.shows_from(&dot.source_id, dot.declined) {
            continue;
        }
        let color = crate::cards::color_from(s, dot.color.as_deref(), &dot.source_id);
        let color = t.drawable(color);
        let (from, to) = dot.days;
        for day in from
            .max(first)
            .iter_days()
            .take_while(|day| *day < to.min(after))
        {
            let colors = days.entry(day).or_default();
            if colors.len() < 3 && !colors.contains(&color) {
                colors.push(color);
            }
        }
    }
    days
}

fn month(
    s: &State,
    t: &Theme,
    m: &Measures,
    first: NaiveDate,
    dots: &HashMap<NaiveDate, Vec<Color>>,
) -> El {
    let u = m.unit;
    // The month stands in the middle of its tile, with six hundredths of the tile's width at each side.
    let width = m.tile.0.min(140.0 * u);
    let (left, top) = (
        (m.tile.0 - width) / 2.0 + css(m.tile.0 * 0.06),
        css(4.0 * u),
    );
    let room = width - 2.0 * css(m.tile.0 * 0.06);
    let bottom = m.tile.1 - top;

    let (_, weight) = t.year_title;
    let title = t.snug(TextStyle {
        weight,
        features: "",
        ..t.display((6.0 * u).clamp(13.0, 22.0))
    });
    let today = s.now.date();
    let color = if dates::month_start(today) == first {
        t.this_month()
    } else {
        t.text
    };
    let name = first.format("%B").to_string();
    let link = pressable(t, format!("open-{first}"), name.clone(), move |s, tx| {
        s.open_view(View::Month, first, tx)
    })
    .focus_group_item(false)
    .radius(4.0);
    // One stop of the Tab key for each month; the arrows go on from there.
    let tile = el()
        .size(m.tile.0, m.tile.1)
        .role("listitem")
        .focus_group()
        .focus_group_memory(true);
    let mut tile = tile.child(
        link.absolute(left + 4.0, top)
            .child(text(name).font(title).color(color)),
    );

    let names = top + title.line_height + css(1.5 * u);
    let size = (4.5 * u).clamp(10.0, 14.0);
    let style = t.lined(size, 500.0, size * 1.5);
    let weeks: Vec<Vec<NaiveDate>> = {
        let start = dates::start_of_week(first, s.prefs.settings.week_start);
        (0..6)
            .map(|week| s.grid.week_days(dates::add(start, week * 7)))
            .collect()
    };
    let days = weeks[0].len();
    tile = tile.children(weeks[0].iter().enumerate().map(|(at, day)| {
        let letter = language::narrow_weekday(*day);
        let each = room / days as f32;
        row()
            .absolute(left + css(at as f32 * each), names + css(0.5 * u))
            .w(each)
            .justify_center()
            .child(text(letter).font(style).color(t.text_3))
    }));

    // A line that does not show goes around the days, and stands between them.
    let start = names + size * 1.5 + 2.0 * css(0.5 * u) + 1.0;
    let pitch = (bottom - 1.0 - start + 1.0) / 6.0;
    let day_width = (room - 2.0 - (days as f32 - 1.0)) / days as f32;
    let size = css((9.0 * u).min(32.0));
    for (line, week) in weeks.iter().enumerate() {
        for (at, day) in week
            .iter()
            .enumerate()
            .filter(|(_, day)| day.month() == first.month())
        {
            let (x, y) = (
                left + 1.0 + css(at as f32 * (day_width + 1.0)),
                start + css(line as f32 * pitch),
            );
            tile = tile.child(
                number(t, m, *day, size, *day == today).absolute(x + (day_width - size) / 2.0, y),
            );
            if let Some(colors) = dots.get(day) {
                let wide = (colors.len() - 1) as f32 * DOT.1 + DOT.0;
                let edge = [(5.0 / 6.0, 1.0), (1.0, 0.0)];
                let row = colors.iter().enumerate().map(|(at, color)| {
                    let stops = edge.map(|(place, alpha)| (place, color.alpha(alpha)));
                    el().absolute(at as f32 * DOT.1, 0.0)
                        .size(DOT.0, DOT.0)
                        .radial_gradient([0.5, 0.5], DOT.0 / 2.0, stops)
                });
                let place = (pixel(x + (day_width - wide) / 2.0), pixel(y + size + 1.0));
                tile = tile.child(
                    el().absolute(place.0, place.1)
                        .size(wide, DOT.0)
                        .children(row),
                );
            }
        }
    }
    tile
}

fn number(t: &Theme, m: &Measures, day: NaiveDate, size: f32, today: bool) -> El {
    let letters = (5.5 * m.unit).clamp(10.0, 18.0);
    let label = text(day.day().to_string())
        .font(t.lined(letters, 400.0, letters * 12.0 / 11.0))
        .color(if today { t.on_today() } else { t.text });
    let link = pressable(
        t,
        format!("open-day-{day}"),
        day.format("Go to %B %-d, %Y").to_string(),
        move |s, tx| s.open_view(View::Day, day, tx),
    );
    let link = link
        .size(size, size)
        .center()
        .radius(size / 2.0)
        .on_key(move |s: &mut State, event: &KeyEvent, tx| {
            let to = arrow(event).and_then(|by| day_beside(s, day, by));
            if let Some(to) = to {
                tx.focus_when_shown(format!("open-day-{to}"), true);
            }
            // The same keys elsewhere move the whole calendar a year.
            arrow(event).is_some()
        })
        .child(label);
    if today {
        link.fill(t.today_fill())
    } else {
        link
    }
}

/// How many days an arrow key goes on; the vertical ones stay on the same weekday.
fn arrow(event: &KeyEvent) -> Option<(bool, i64)> {
    if event.mods != Mods::NONE {
        return None;
    }
    match event.key {
        Key::Left => Some((false, -1)),
        Key::Right => Some((false, 1)),
        Key::Up => Some((true, -1)),
        Key::Down => Some((true, 1)),
        _ => None,
    }
}

/// The day of the year that the arrow leads to. A weekend that does not show is stepped over.
fn day_beside(s: &State, day: NaiveDate, (weeks, by): (bool, i64)) -> Option<NaiveDate> {
    let skipped = |day: &NaiveDate| !s.prefs.settings.show_weekends && dates::is_weekend(*day);
    let by = if weeks { 7 * by } else { by };
    let to = std::iter::successors(Some(dates::add(day, by)), |day| Some(dates::add(*day, by)))
        .find(|day| !skipped(day))?;
    (to.year() == day.year()).then_some(to)
}
