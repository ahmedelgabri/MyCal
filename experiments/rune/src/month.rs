//! The month: weeks under each other that scroll without end, six of them in view.

use chrono::{Datelike, NaiveDate};
use rune::tok::TextStyle;
use rune::{Color, El, col, el, memo, row, text};

use crate::cards::{self, Frame, Pose, Shape};
use crate::dates;
use crate::grid::{Entry, Grid, columns_of};
use crate::language;
use crate::moving::Slot;
use crate::rows::{self, Bar};
use crate::state::State;
use crate::theme::{Theme, pixel};

pub const KEY: &str = "month";
/// The names of the days, with the line under them.
pub const HEAD: f32 = 35.5;
/// The column with the numbers of the weeks.
const WEEKS: f32 = 34.0;

pub struct Measures {
    side: f32,
    /// How many days a week has, and the width of one without the line at its left.
    days: usize,
    day: f32,
    /// The height of a week with the line under it.
    week: f32,
    anchor: i32,
    /// Where column 0 is in the scrolled content.
    start: f32,
    tight: bool,
}

impl Measures {
    pub fn of(s: &State) -> Self {
        let settings = &s.prefs.settings;
        let (width, height) = s.calendar_size();
        let side = if settings.show_week_numbers {
            WEEKS
        } else {
            0.0
        };
        let days = if settings.show_weekends { 7 } else { 5 };
        let visible = s.grid.visible as f32;
        let week = ((height - HEAD).round() / visible * 128.0).floor() / 128.0;
        let anchor = s.grid.anchor();
        let edge = anchor as f32 * week;
        // MyCal scrolls past eight of the 22 weeks it draws, to a whole pixel of a Retina screen.
        let ahead = pixel(8.0 * (22.0 * week).round() / 22.0) - 8.0 * week;
        let lines = days as f32 - 1.0;
        Self {
            side,
            days,
            day: (width - side - lines) / days as f32,
            week,
            anchor,
            start: pixel(edge) - edge - ahead,
            tight: (width - side) / days as f32 <= 100.0,
        }
    }

    fn y(&self, column: i32) -> f32 {
        self.start + column as f32 * self.week
    }

    /// Where the content of a day starts: after the line at its left, which the first day has not.
    fn x(&self, day: usize) -> f32 {
        self.side + day as f32 * (self.day + 1.0)
    }

    pub fn scroll_to(&self, column: i32) -> f32 {
        pixel(self.anchor as f32 * self.week) + pixel((column - self.anchor) as f32 * self.week)
    }

    /// The week nearest to the top edge, and how far its own edge is from it.
    pub fn scrolled_to(&self, top: f32) -> (i32, f32) {
        let column = (top / self.week).round() as i32;
        (column, top - self.scroll_to(column))
    }

    /// The day under a point of the calendar.
    pub fn slot(&self, s: &State, x: f32, y: f32) -> Option<Slot> {
        if x < self.side || y < HEAD {
            return None;
        }
        let week = ((y - HEAD + s.scrolled[1] - self.start) / self.week).floor();
        let day = ((x - self.side) / (self.day + 1.0)) as usize;
        let days = s.grid.week_days(s.grid.date(week as i32));
        Some(Slot {
            at: dates::midnight(days[day.min(self.days - 1)]),
            all_day: true,
        })
    }

    /// The room over the events of a day, and under them with the line of the week.
    const fn around(&self) -> (f32, f32) {
        if self.tight { (22.0, 1.0) } else { (32.0, 2.0) }
    }
}

pub fn view(s: &State, t: &Theme, dark: bool) -> El {
    let (width, height) = s.calendar_size();
    let m = Measures::of(s);
    let version = (
        s.grid.revision,
        dark,
        width.to_bits(),
        height.to_bits(),
        s.grid.focus(),
        s.now.date(),
        s.marked(),
        s.drag_marks(),
    );
    let weeks = s.grid.columns().map(|column| {
        memo(format!("week-{column}"), version.clone(), || {
            week(s, t, &m, column)
        })
        .absolute(0.0, m.y(column))
    });
    let content = el().size(width, m.y(s.grid.total())).children(weeks);
    let area = el()
        .key(KEY)
        .size(width, height - HEAD)
        .scroll_xy()
        .role("grid")
        .label(label(s))
        .on_scroll_offset_state(crate::scrolled)
        .child(content);
    col()
        .size(width, height)
        .child(head(s, t, &m, width))
        .child(area)
}

fn label(s: &State) -> String {
    s.grid.focus().format("%B %Y").to_string()
}

fn head(s: &State, t: &Theme, m: &Measures, width: f32) -> El {
    // The names of narrow days stand without lines between them.
    let lines = (1..if m.tight { 0 } else { m.days }).map(|at| {
        el().absolute(m.x(at) - 1.0, 0.0)
            .size(1.0, HEAD - 1.0)
            .fill(t.line)
    });
    let names = s
        .grid
        .week_days(s.grid.date(s.grid.shown))
        .into_iter()
        .enumerate()
        .map(|(at, day)| {
            let each = (width - m.side) / m.days as f32;
            let (x, room) = if m.tight {
                (m.side + at as f32 * each, each)
            } else {
                (m.x(at), m.day)
            };
            let name = text(language::day(day, language::SHORT_WEEKDAY))
                .font(t.lined(11.0, 500.0, 16.5))
                .color(t.text_2);
            row().absolute(x, 10.0).w(room).justify_center().child(name)
        });
    el().size(width, HEAD)
        .children(lines)
        .children(names)
        .child(el().absolute(0.0, HEAD - 1.0).size(width, 1.0).fill(t.line))
}

fn week(s: &State, t: &Theme, m: &Measures, column: i32) -> El {
    let first = s.grid.date(column);
    let days = s.grid.week_days(first);
    let (width, _) = s.calendar_size();
    let mut line = el().size(width, m.week).role("row").child(
        el().absolute(0.0, m.week - 1.0)
            .size(width, 1.0)
            .fill(t.line),
    );
    if m.side > 0.0 {
        let number = text(dates::iso_week(first).to_string())
            .font(t.lined(10.5, 400.0, 14.0))
            .color(t.text_3);
        line = line.child(
            row()
                .absolute(0.0, 8.0)
                .w(m.side)
                .justify_center()
                .child(number),
        );
    }
    line = line.children(
        days.iter()
            .enumerate()
            .map(|(at, day)| cell(s, t, m, *day, at)),
    );
    // The days that a drag marks, under the events.
    if let Some((from, to)) = s.marked_days() {
        let (start, end) = columns_of(&days, from, to);
        if start < end {
            let left = m.x(start);
            line = line.child(
                el().absolute(left, 0.0)
                    .size(m.x(end - 1) + m.day - left, m.week - 1.0)
                    .fill(t.selected),
            );
        }
    }
    line.children(events(s, t, m, first, &days))
}

fn cell(s: &State, t: &Theme, m: &Measures, day: NaiveDate, at: usize) -> El {
    let edge = if at == 0 { 0.0 } else { 1.0 };
    let today = day == s.now.date();
    let cell = cards::free(el())
        .absolute(m.x(at) - edge, 0.0)
        .size(m.day + edge, m.week - 1.0)
        .role("gridcell")
        .label(day.format("%A, %B %-d, %Y").to_string());
    let ground = if today {
        Some(t.now.alpha(0.04))
    } else {
        dates::is_weekend(day).then(|| t.side.alpha(0.55))
    };
    let cell = match ground {
        Some(color) => cell.fill(color),
        None => cell,
    };
    cell.child(el().size(edge, m.week - 1.0).fill(t.line))
        .child(number(s, t, m, day, today).ml(edge))
        .children(s.prefs.settings.secondary(day).map(|date| {
            let left = if day.day() == 1 { 48.0 } else { 30.0 };
            row()
                .absolute(left, if m.tight { 3.0 } else { 8.0 })
                .w((m.day - left - 6.0).max(0.0))
                .justify_end()
                .child(s.prefs.settings.secondary_label(t, date.day))
        }))
}

fn number(s: &State, t: &Theme, m: &Measures, day: NaiveDate, today: bool) -> El {
    // The height of the number's box, the room over and before it, and the room in it.
    let (height, over, pad) = if m.tight {
        (20.0, 1.0, 4.0)
    } else {
        (24.0, 4.0, 8.0)
    };
    let words = if day.day() == 1 {
        language::day(day, language::DAY)
    } else {
        day.day().to_string()
    };
    let label = |style: TextStyle, color: Color| text(words).font(style).color(color).nowrap();
    if today {
        // Its text starts in the circle, and goes on past it: "Dec 1" is wider.
        let label = label(t.lined(12.0, 400.0, 17.1428), Color::WHITE);
        let label = row().h(height).min_w(height).center().child(label);
        return el()
            .absolute(over, over)
            .size(height, height)
            .radius(height / 2.0)
            .fill(t.now)
            .child(label);
    }
    let (size, weight) = t.month_day;
    let style = t.snug(TextStyle {
        weight,
        features: "",
        ..t.display(size)
    });
    let color = if s.prefs.settings.secondary_calendar != crate::secondary::Calendar::None {
        t.text
    } else if day.month() == s.grid.focus().month() {
        t.text_2
    } else {
        t.text_3
    };
    label(style, color).absolute(pad, over + (height - style.line_height) / 2.0)
}

/// Whether an event stands as a bar: it takes whole days, or goes over midnight.
pub fn is_bar(entry: &Entry) -> bool {
    entry.days.is_some() || dates::add(entry.start.date(), 1) < Grid::days_of(entry).1
}

fn events(s: &State, t: &Theme, m: &Measures, first: NaiveDate, days: &[NaiveDate]) -> Vec<El> {
    let after_week = dates::add(first, 7);
    let mut entries: Vec<&Entry> = vec![];
    let mut bars: Vec<Bar> = vec![];
    for entry in &s.grid.entries {
        let (from, to) = Grid::days_of(entry);
        if to <= first || from >= after_week {
            continue;
        }
        let (start, end) = columns_of(days, from, to);
        if start < end {
            entries.push(entry);
            bars.push(Bar {
                start,
                end,
                height: if is_bar(entry) {
                    cards::bar_line(m.tight)
                } else {
                    21.0
                },
            });
        }
    }
    let (over, under) = m.around();
    let rows = rows::within(&bars, m.week - over - under, cards::more_height(m.tight));
    let card = |entry: &Entry, shape, day: usize| {
        let frame = Frame {
            shape,
            tight: m.tight,
        };
        cards::live(s, t, entry, s.grid.event(entry), frame, days[day])
    };
    // Where the part of an event on these days stands, and how it is drawn.
    let bar = |start: usize, end: usize, (starts, ends): (bool, bool)| {
        let left = m.x(start);
        let end = m.x(end - 1) + m.day
            - match (ends, m.tight) {
                (false, _) => 0.0,
                (_, true) => 1.0,
                _ => 2.0,
            };
        (left, end - left, Shape::Bar(end - left, (starts, ends)))
    };
    let mut drawn: Vec<El> = rows
        .shown
        .iter()
        .map(|(piece, top)| {
            let entry = entries[piece.bar];
            let left = m.x(piece.start);
            if !is_bar(entry) {
                let inset = if m.tight { 1.0 } else { 2.0 };
                return card(entry, Shape::Line(m.day - 2.0 * inset), piece.start)
                    .absolute(left + inset, over + top);
            }
            let (from, to) = Grid::days_of(entry);
            let whole = &bars[piece.bar];
            let starts = piece.start == whole.start && from >= first;
            let ends = piece.end == whole.end && to <= after_week;
            let (left, _, shape) = bar(piece.start, piece.end, (starts, ends));
            card(entry, shape, piece.start).absolute(left, over + top)
        })
        .collect();
    drawn.extend((0..days.len()).filter_map(|day| {
        let hidden = rows.hidden_on(day);
        (hidden > 0).then(|| {
            let top = over + rows.bottom(&bars, day);
            let edge = if day == 0 { 0.0 } else { 1.0 };
            cards::more(t, hidden, m.day, m.tight, (days[day], edge, top + 1.0))
                .absolute(m.x(day), top)
        })
    }));
    // An event with another end lies over the others: in the line it was in, or in the first one.
    if let Some((entry, (from, to))) = s.longer() {
        let (start, end) = columns_of(days, from, to);
        if start < end {
            let at = entries.iter().position(|other| other.key == entry.key);
            let mut shown = rows.shown.iter();
            let line = shown.find(|(piece, _)| Some(piece.bar) == at && piece.start == start);
            let top = over + line.map_or(0.0, |(_, top)| *top);
            let (left, width, shape) = bar(start, end, (from >= first, to <= after_week));
            let y = HEAD + m.y(s.grid.column(first)) + top - s.scrolled[1];
            let over = s.drags_over([left, y, width, 22.0]);
            let frame = Frame {
                shape,
                tight: m.tight,
            };
            let event = s.grid.event(&entry);
            drawn.push(
                cards::card(s, t, &entry, event, frame, Pose::Resizing(over))
                    .key("moved")
                    .inert()
                    .absolute(left, top)
                    .paint_order(2),
            );
        }
    }
    drawn
}
