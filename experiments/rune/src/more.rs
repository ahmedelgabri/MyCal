//! The list of one day with all its events, for a day that has more than it can show.

use chrono::NaiveDate;
use rune::{Color, El, PointerButton, PointerEvent, Shadow, Tx, col, el, icon, row, text};

use crate::cards::{self, Frame, Shape};
use crate::grid::{Entry, Grid, View};
use crate::kit::{pressable, shadowed};
use crate::state::State;
use crate::theme::Theme;
use crate::{dates, icons, language, month, week};

const WIDTH: f32 = 220.0;
/// The room for an event: the list without its two lines and the space beside the events.
const ROOM: f32 = WIDTH - 2.0 - 2.0 * 8.0;
/// How near the list comes to the edges of the window.
const EDGE: f32 = 10.0;

pub struct More {
    day: NaiveDate,
    at: (f32, f32),
}

impl More {
    pub const fn new(day: NaiveDate, at: (f32, f32)) -> Self {
        Self { day, at }
    }
}

fn shown_on<'a>(s: &'a State, day: NaiveDate) -> impl Iterator<Item = &'a Entry> {
    let month = s.grid.view == View::Month;
    s.grid.entries.iter().filter(move |entry| {
        let (from, to) = Grid::days_of(entry);
        from <= day && day < to && (month || entry.days.is_some())
    })
}

/// The day over its events: only its name in the month, where the cell says the number.
fn head(s: &State, t: &Theme, day: NaiveDate) -> El {
    let (name, height) = if s.grid.view == View::Month {
        let name = text(language::day(day, language::SHORT_WEEKDAY))
            .font(t.lined(11.0, 500.0, 16.5))
            .color(t.text_2);
        let line = row().size(WIDTH - 2.0, 34.5).pt(10.0).justify_center();
        (line.items_start().child(name), 34.5)
    } else {
        (week::day_name(s, t, day, WIDTH - 2.0), 44.0)
    };
    let close = pressable(t, "more-close", "Close", |s, _| s.more = None)
        .absolute(WIDTH - 22.0, 4.0)
        .size(16.0, 16.0)
        .radius(4.0)
        .child(icon(&icons::DISMISS, 16.0).color(t.text_2));
    el().size(WIDTH - 2.0, height + 1.0)
        .fill(t.hover)
        .child(name)
        .child(
            el().absolute(0.0, height)
                .size(WIDTH - 2.0, 1.0)
                .fill(t.line),
        )
        .child(close)
}

fn event(s: &State, t: &Theme, entry: &Entry, day: NaiveDate) -> El {
    let listed = |shape| {
        let frame = Frame {
            shape,
            tight: false,
        };
        cards::live(s, t, entry, s.grid.event(entry), frame, "more")
    };
    if s.grid.view == View::Month && !month::is_bar(entry) {
        let line = listed(Shape::Line(ROOM - 4.0));
        return el().h(21.0).child(line.absolute(2.0, 0.0));
    }
    let (from, to) = Grid::days_of(entry);
    let ends = (from >= day, to <= dates::add(day, 1));
    let bar = listed(Shape::Bar(ROOM, ends));
    el().h(cards::bar_line(false)).child(bar.absolute(0.0, 0.0))
}

pub fn view(s: &State, t: &Theme) -> Option<El> {
    let more = s.more.as_ref()?;
    let shadow = |y, blur, spread| Shadow {
        x: 0.0,
        y,
        blur,
        spread,
        color: Color::BLACK.alpha(0.1),
        inset: false,
    };
    let (left, top) = more.at;
    let left = left.min(s.window.0 - EDGE - WIDTH).max(EDGE);
    let events = shown_on(s, more.day).map(|entry| event(s, t, entry, more.day));
    let list = col().w(WIDTH - 2.0).px(8.0).py(8.0).children(events);
    let card = col()
        .key("more")
        .absolute(left, top.max(EDGE))
        .w(WIDTH)
        .fill(t.canvas)
        .border(1.0, t.line)
        .role("dialog")
        .label(more.day.format("%A, %B %-d, %Y").to_string())
        .child(
            col()
                .px(1.0)
                .py(1.0)
                .child(head(s, t, more.day))
                .child(list),
        )
        // The press goes on to what it hits: here it only closes the list.
        .on_any_press(
            |s: &mut State, _: PointerButton, at: PointerEvent, _: &mut Tx| {
                let inside = (0.0..at.w).contains(&at.x) && (0.0..at.h).contains(&at.y);
                if !inside && s.menu.is_none() {
                    s.more = None;
                }
            },
        );
    Some(shadowed(
        card,
        vec![shadow(4.0, 6.0, -1.0), shadow(2.0, 4.0, -2.0)],
    ))
}
