//! The month and the clock that the sign in a date or a time field opens. MyCal has those of Chromium
//! there, in windows of their own; these are drawn in MyCal's look.

use chrono::{Datelike, NaiveDate, NaiveTime, Timelike};
use rune::{El, ScrollSpec, Tx, col, el, icon, row};

use crate::dates;
use crate::form::When;
use crate::icons;
use crate::kit::{pressable, words};
use crate::moment::{Moment, Order};
use crate::state::State;
use crate::theme::Theme;

const CELL: f32 = 28.0;
pub const MONTH_WIDTH: f32 = 7.0 * CELL + 20.0;
const PART: f32 = 48.0;
/// How many hours or minutes show at once.
const LINES: f32 = 7.0;

pub fn month(s: &State, t: &Theme, field: When, shown: NaiveDate) -> El {
    let step = |key: &'static str, name: &'static str, sign, by: i32| {
        pressable(t, key, name, move |s: &mut State, _: &mut Tx| {
            s.turn_month(by)
        })
        .size(22.0, 22.0)
        .center()
        .radius(t.r_s)
        .hover(t.hover)
        .child(icon(sign, 13.0).color(t.text_2))
    };
    let title = shown.format("%B %Y").to_string();
    let head = row()
        .h(CELL)
        .pl(8.0)
        .items_center()
        .child(words(t, title, t.control_text, 600.0, t.text))
        .child(el().grow(1.0))
        .child(step("when-back", "Previous month", &icons::BACK, -1))
        .child(step("when-on", "Next month", &icons::FORWARD, 1));
    let days: Vec<NaiveDate> = dates::month_grid(shown, s.prefs.settings.week_start).collect();
    let cell = || row().size(CELL, CELL).center();
    let letters = row().children(days[..7].iter().map(|day| {
        let letter: String = day.format("%a").to_string().chars().take(1).collect();
        cell().child(words(t, letter, 10.5, 400.0, t.text_3))
    }));
    let picked = s.moment(field).and_then(Moment::day);
    let today = s.now.date();
    let weeks = days.chunks(7).map(|week| {
        row().children(week.iter().map(|day| {
            let day = *day;
            let on = picked == Some(day);
            let ink = if on {
                t.on_accent
            } else if day == today {
                t.now
            } else if day.month() == shown.month() {
                t.text
            } else {
                t.text_3
            };
            let name = day.format("%A, %B %-d, %Y").to_string();
            let weight = if on || day == today { 600.0 } else { 400.0 };
            let pick = move |s: &mut State, _: &mut Tx| {
                s.picker = None;
                s.set_moment(field, Moment::date(Some(day), Order::here()));
            };
            let button = pressable(t, format!("when-{day}"), name, pick)
                .checked(on)
                .size(CELL, CELL)
                .center()
                .radius(t.r_s)
                .child(words(t, day.day().to_string(), t.control_text, weight, ink));
            if on {
                button.fill(t.accent)
            } else {
                button.hover(t.hover)
            }
        }))
    });
    col()
        .padding(10.0)
        .gap(2.0)
        .child(head)
        .child(letters)
        .children(weeks)
}

/// One part of the time, as a list that starts at what is picked.
fn part(
    t: &Theme,
    key: &'static str,
    labels: Vec<String>,
    picked: usize,
    pick: impl Fn(&mut State, usize) + Clone + 'static,
) -> El {
    let lines = labels.into_iter().enumerate().map(|(at, label)| {
        let pick = pick.clone();
        let on = at == picked;
        let line = pressable(t, format!("{key}-{at}"), label.as_str(), move |s, _| {
            pick(s, at);
        })
        .role("option")
        .checked(on)
        .size(PART, CELL)
        .center()
        .radius(t.r_s);
        let ink = if on { t.on_accent } else { t.text };
        let style = t.numeric(t.font(t.control_text, 400.0));
        let line = line.child(rune::text(label).font(style).color(ink));
        if on {
            line.fill(t.accent)
        } else {
            line.hover(t.hover)
        }
    });
    let above = (picked as f32 - (LINES - 1.0) / 2.0).max(0.0) * CELL;
    col()
        .key(key)
        .role("listbox")
        .size(PART, LINES * CELL)
        .scroll(ScrollSpec::default())
        .on_mount(move |_: &mut State, tx: &mut Tx| tx.scroll_to_instant(key, 0.0, above))
        .children(lines)
}

/// How wide the clock is.
pub const fn clock_width(use_24_hour: bool) -> f32 {
    let parts = if use_24_hour { 2.0 } else { 3.0 };
    parts * PART + (parts - 1.0) * 4.0 + 12.0
}

pub fn clock(s: &State, t: &Theme, field: When) -> El {
    let use_24_hour = s.prefs.settings.use_24_hour;
    let at = s.moment(field).and_then(Moment::clock);
    let at = at.unwrap_or_else(|| s.now.time());
    let set = move |s: &mut State, hour: u32, minute: u32| {
        if let Some(at) = NaiveTime::from_hms_opt(hour, minute, 0) {
            s.set_moment(field, Moment::time(at, use_24_hour));
        }
    };
    let (hour, minute) = (at.hour(), at.minute());
    let numbers = |numbers: std::ops::Range<u32>| numbers.map(|one| format!("{one:02}")).collect();
    let mut parts = vec![];
    if use_24_hour {
        let pick = move |s: &mut State, at: usize| set(s, at as u32, minute);
        parts.push(part(t, "clock-hours", numbers(0..24), hour as usize, pick));
    } else {
        // Twelve comes first: it is the hour that a half day begins with.
        let labels = (0..12).map(|hour: u32| if hour == 0 { 12 } else { hour }.to_string());
        let half = hour / 12 * 12;
        let pick = move |s: &mut State, at: usize| set(s, half + at as u32, minute);
        let picked = (hour % 12) as usize;
        parts.push(part(t, "clock-hours", labels.collect(), picked, pick));
    }
    let pick = move |s: &mut State, at: usize| set(s, hour, at as u32);
    parts.push(part(
        t,
        "clock-minutes",
        numbers(0..60),
        minute as usize,
        pick,
    ));
    if !use_24_hour {
        let halves = vec!["AM".to_owned(), "PM".to_owned()];
        let pick = move |s: &mut State, at: usize| set(s, hour % 12 + 12 * at as u32, minute);
        parts.push(part(t, "clock-half", halves, (hour / 12) as usize, pick));
    }
    row().padding(6.0).gap(4.0).children(parts)
}
