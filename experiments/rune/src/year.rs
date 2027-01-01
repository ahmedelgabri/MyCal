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
use crate::secondary::Calendar;
use crate::state::State;
use crate::theme::{Theme, css, pixel};

pub const KEY: &str = "year";
const PAD: f32 = 6.0;
const SECONDARY_HEIGHT: f32 = 14.0;
/// A dot, and the step from one to the next.
const DOT: (f32, f32) = (3.0, 4.5);

pub struct Measures {
    size: (f32, f32),
    across: u32,
    dual: bool,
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
        let dual = s.prefs.settings.secondary_calendar != Calendar::None;
        let (min_width, min_height) = if dual { (290.0, 366.0) } else { (160.0, 168.0) };
        let room = (width / min_width) as u32;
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
        let unit =
            (width / across as f32).min((height * across as f32 / 12.0).max(min_height)) / 100.0;
        let tile = (
            css((width - 2.0 * PAD) / across as f32),
            ((height - 2.0 * PAD) / rows as f32).max(min_height),
        );
        let most = (PAD + rows as f32 * tile.1 - height).max(0.0);
        Self {
            size: (width, height),
            across,
            dual,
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
        let (first_day, after) = s.grid.in_view();
        let dots = dots_by_offset(s, t, first_day, after);
        el().size(width, height).children((0..12).map(|at| {
            let (x, y) = m.place(at);
            month(
                s,
                t,
                &m,
                dates::add_months(first, at as i32),
                first_day,
                &dots,
            )
            .absolute(x, y)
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

struct DayDot {
    source: usize,
    color: Option<String>,
    declined: bool,
}

/// Pre-indexed, per-day deduplicated dots for one year: avoids re-parsing 10k events or calling
/// OKLCH `drawable` thousands of times on every year switch or sidebar toggle.
pub struct YearDots {
    sources: Vec<String>,
    /// Indexed by day offset `0..(after - first)` from the year's first day.
    days: Vec<Vec<DayDot>>,
}

/// A working location is a label for the day, not an event: it has no dot.
pub fn kept(events: &[Event], first: NaiveDate, after: NaiveDate) -> YearDots {
    let len = (after - first).num_days().max(0) as usize;
    let mut sources: Vec<String> = Vec::new();
    let mut source_ids: HashMap<&str, usize> = HashMap::new();
    let mut days: Vec<Vec<DayDot>> = (0..len).map(|_| Vec::new()).collect();

    for event in events {
        if event.working_location.is_some() {
            continue;
        }
        let Some((start, end)) = dates::span(&event.start, &event.end) else {
            continue;
        };
        let (from, to) = dates::days_touched(start, end);
        let lo = (from.max(first) - first).num_days().max(0) as usize;
        let hi = (to.min(after) - first).num_days().max(0) as usize;
        if lo >= hi || lo >= len {
            continue;
        }
        let hi = hi.min(len);
        let source = match source_ids.get(event.source_id.as_str()) {
            Some(&idx) => idx,
            None => {
                let idx = sources.len();
                sources.push(event.source_id.clone());
                source_ids.insert(event.source_id.as_str(), idx);
                idx
            }
        };
        let declined = event.response == Some(Reply::Declined);
        for bucket in &mut days[lo..hi] {
            let mut has_non_declined = false;
            let mut has_declined = false;
            for entry in bucket.iter() {
                if entry.source == source && entry.color == event.color {
                    if entry.declined {
                        has_declined = true;
                    } else {
                        has_non_declined = true;
                        break;
                    }
                }
            }
            if has_non_declined || (declined && has_declined) {
                continue;
            }
            bucket.push(DayDot {
                source,
                color: event.color.clone(),
                declined,
            });
        }
    }
    YearDots { sources, days }
}

fn resolve_dots(index: &YearDots, s: &State, t: &Theme) -> Vec<[Option<Color>; 3]> {
    let show_declined = s.prefs.settings.show_declined;
    let visible: Vec<bool> = index
        .sources
        .iter()
        .map(|id| !s.prefs.hidden.contains(id))
        .collect();
    let source_colors: Vec<Color> = index
        .sources
        .iter()
        .enumerate()
        .map(|(i, id)| {
            if visible[i] {
                t.drawable(crate::cards::color_from(s, None, id))
            } else {
                Color::TRANSPARENT
            }
        })
        .collect();

    let mut out = vec![[None; 3]; index.days.len()];
    for (day_idx, entries) in index.days.iter().enumerate() {
        let mut slot = [None; 3];
        let mut count = 0usize;
        for entry in entries {
            if !visible[entry.source] || (!show_declined && entry.declined) {
                continue;
            }
            let color = match entry.color.as_deref() {
                None => source_colors[entry.source],
                Some(hex) => t.drawable(crate::cards::color_from(s, Some(hex), "")),
            };
            if !slot[..count].contains(&Some(color)) {
                slot[count] = Some(color);
                count += 1;
                if count == 3 {
                    break;
                }
            }
        }
        out[day_idx] = slot;
    }
    out
}

fn dots_by_offset(s: &State, t: &Theme, first: NaiveDate, after: NaiveDate) -> Vec<[Option<Color>; 3]> {
    if let Some(index) = s.years.get(&first) {
        return resolve_dots(index, s, t);
    }
    if s.grid.loaded == Some((first, after)) {
        let index = kept(&s.grid.events, first, after);
        return resolve_dots(&index, s, t);
    }
    Vec::new()
}

/// The colors of the events of each day, at most three: a year shows where something is, and whose.
/// Until the year in view has its answer, they are of the events it had before.
pub fn dots(s: &State, t: &Theme) -> HashMap<NaiveDate, Vec<Color>> {
    let (first, after) = s.grid.in_view();
    let by_offset = dots_by_offset(s, t, first, after);
    let mut days = HashMap::with_capacity(by_offset.len());
    for (offset, slot) in by_offset.into_iter().enumerate() {
        if slot[0].is_some() {
            let colors: Vec<Color> = slot.into_iter().flatten().collect();
            days.insert(dates::add(first, offset as i64), colors);
        }
    }
    days
}

fn month(
    s: &State,
    t: &Theme,
    m: &Measures,
    first: NaiveDate,
    year_first: NaiveDate,
    dots: &[[Option<Color>; 3]],
) -> El {
    let u = m.unit;
    // The month stands in the middle of its tile, with six hundredths of the tile's width at each side.
    let width = m.tile.0.min(140.0 * u);
    let (left, top) = (
        (m.tile.0 - width) / 2.0 + css(m.tile.0 * 0.06),
        if m.dual { 12.0 } else { css(4.0 * u) },
    );
    let room = width - 2.0 * css(m.tile.0 * 0.06);
    let bottom = m.tile.1 - top;

    let settings = &s.prefs.settings;
    let secondary_style = TextStyle {
        size: 13.0,
        line_height: SECONDARY_HEIGHT,
        ..settings.secondary_style(t)
    };
    let (_, weight) = t.year_title;
    let title = t.snug(TextStyle {
        weight,
        features: "",
        ..t.display(if m.dual {
            18.0
        } else {
            (6.0 * u).clamp(13.0, 22.0)
        })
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
    let mut link = link
        .absolute(left + 4.0, top)
        .child(text(name).font(title).color(color));
    if let Some(range) = settings.secondary_months(first) {
        let ink = if dates::month_start(today) == first {
            color
        } else {
            t.text_2
        };
        link = link
            .w(room - 8.0)
            .gap(8.0)
            .items_baseline()
            .justify_between()
            .child(
                text(range.clone())
                    .font(secondary_style)
                    .color(ink)
                    .truncate()
                    .help(range),
            );
    }
    let mut tile = tile.child(link);

    let names = top + title.line_height + if m.dual { 6.0 } else { css(1.5 * u) };
    let size = if m.dual {
        13.0
    } else {
        (4.5 * u).clamp(10.0, 14.0)
    };
    let style = t.lined(size, 500.0, size * 1.5);
    let weeks: Vec<Vec<NaiveDate>> = {
        let start = dates::start_of_week(first, s.prefs.settings.week_start);
        (0..6)
            .map(|week| s.grid.week_days(dates::add(start, week * 7)))
            .collect()
    };
    let days = weeks[0].len();
    let inset = if m.dual { 2.0 } else { css(0.5 * u) };
    tile = tile.children(weeks[0].iter().enumerate().map(|(at, day)| {
        let letter = language::narrow_weekday(*day);
        let each = room / days as f32;
        row()
            .absolute(left + css(at as f32 * each), names + inset)
            .w(each)
            .justify_center()
            .child(text(letter).font(style).color(t.text_3))
    }));

    // A line that does not show goes around the days, and stands between them.
    let start = names + size * 1.5 + inset + if m.dual { 6.0 } else { inset } + 1.0;
    let pitch = (bottom - 1.0 - start + 1.0) / 6.0;
    let day_width = (room - 2.0 - (days as f32 - 1.0)) / days as f32;
    let size = if m.dual {
        22.0
    } else {
        css((9.0 * u).min(32.0))
    };
    let dots_top = size + if m.dual { SECONDARY_HEIGHT + 3.0 } else { 1.0 };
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
                number(s, t, m, *day, size, secondary_style)
                    .absolute(x + (day_width - size) / 2.0, y),
            );
            let offset = (*day - year_first).num_days();
            if let Some(slot) = usize::try_from(offset).ok().and_then(|idx| dots.get(idx))
                && slot[0].is_some()
            {
                let count = slot.iter().filter(|c| c.is_some()).count();
                let wide = (count - 1) as f32 * DOT.1 + DOT.0;
                let edge = [(5.0 / 6.0, 1.0), (1.0, 0.0)];
                let row = slot.iter().flatten().enumerate().map(|(at, color)| {
                    let stops = edge.map(|(place, alpha)| (place, color.alpha(alpha)));
                    el().absolute(at as f32 * DOT.1, 0.0)
                        .size(DOT.0, DOT.0)
                        .radial_gradient([0.5, 0.5], DOT.0 / 2.0, stops)
                });
                let place = (pixel(x + (day_width - wide) / 2.0), pixel(y + dots_top));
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

fn number(s: &State, t: &Theme, m: &Measures, day: NaiveDate, size: f32, style: TextStyle) -> El {
    let today = day == s.now.date();
    let alternate = s.prefs.settings.secondary(day);
    let mut name = day.format("Go to %B %-d, %Y").to_string();
    if let Some(date) = &alternate {
        name.push_str(", ");
        name.push_str(&date.full);
    }
    let letters = if m.dual {
        15.0
    } else {
        (5.5 * m.unit).clamp(10.0, 18.0)
    };
    let label = text(day.day().to_string())
        .font(t.lined(letters, 400.0, letters * 12.0 / 11.0))
        .color(if today { t.on_today() } else { t.text });
    let link = pressable(t, format!("open-day-{day}"), name, move |s, tx| {
        s.open_view(View::Day, day, tx)
    });
    let link = link.on_key(move |s: &mut State, event: &KeyEvent, tx| {
        let to = arrow(event).and_then(|by| day_beside(s, day, by));
        if let Some(to) = to {
            tx.focus_when_shown(format!("open-day-{to}"), true);
        }
        // The same keys elsewhere move the whole calendar a year.
        arrow(event).is_some()
    });
    let circle = |item: El| {
        let item = item
            .size(size, size)
            .center()
            .radius(size / 2.0)
            .child(label);
        if today {
            item.fill(t.today_fill())
        } else {
            item
        }
    };
    let Some(date) = alternate else {
        return circle(link);
    };
    let ink = if today { t.this_month() } else { t.text_2 };
    link.size(size, size + SECONDARY_HEIGHT)
        .radius(6.0)
        .help(date.full)
        .child(circle(el()))
        .child(
            row()
                .absolute(0.0, size)
                .w(size)
                .justify_center()
                .child(text(date.day_number).font(style).color(ink)),
        )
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
