//! The date and time fields, and the month and the clock that the sign in one opens. MyCal has those of
//! Chromium there, in windows of their own; these are drawn in MyCal's look.

use chrono::{Datelike, NaiveDate, NaiveTime, Timelike};
use rune::{Cursor, El, Icon, Key, KeyEvent, ScrollSpec, Tx, col, el, icon, row};

use crate::dates;
use crate::form::When;
use crate::icons;
use crate::kit::{framed, from_here, pressable, words};
use crate::language;
use crate::moment::{Go, Moment, Order};
use crate::state::State;
use crate::theme::{Theme, css, pixel};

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
    let title = language::day(shown, language::MONTH_AND_YEAR);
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
        let letter = language::narrow_weekday(*day);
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
            let name = language::day(day, language::FULL_DATE);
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

/// A part of a date or a time that has the focus.
pub struct Spot {
    field: When,
    part: usize,
    digits: u32,
}

impl State {
    /// A key in a part of a date or a time.
    fn part_key(&mut self, field: When, part: usize, event: &KeyEvent, tx: &mut Tx) -> bool {
        if event.key == Key::Enter {
            self.save_form(tx);
            return true;
        }
        let Some(mut moment) = self.moment(field).cloned() else {
            return false;
        };
        let last = moment.parts.len() - 1;
        let mut digits = self.spot.as_ref().map_or(0, |spot| spot.digits);
        let Some(go) = moment.press(part, &mut digits, event) else {
            return false;
        };
        if let Some(spot) = &mut self.spot {
            spot.digits = digits;
        }
        self.set_moment(field, moment);
        let to = match go {
            Go::Next if part < last => part + 1,
            Go::Back if part > 0 => part - 1,
            _ => return true,
        };
        tx.focus(part_key(field, to), false);
        true
    }
}

/// Where the keys go in a date or a time.
pub fn part_key(field: When, part: usize) -> String {
    format!("{field:?}-{part}")
}

/// The signs that Chromium draws in its date and time fields.
static DATE_SIGN: Icon = Icon {
    name: "DATE_SIGN",
    view: 24.0,
    body: r#"<path fill="currentColor" d="M20 3h-1V1h-2v2H7V1H5v2H4c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 18H4V8h16v13z"/>"#,
};
static TIME_SIGN: Icon = Icon {
    name: "TIME_SIGN",
    view: 24.0,
    body: r#"<path fill="currentColor" d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8z"/><path fill="currentColor" d="M12.5 7H11v6l5.25 3.15.75-1.23-4.5-2.67z"/>"#,
};

/// How wide a field for this time is that has no width of its own. Chromium gives each part room for the
/// widest of its value, its last value and its empty sign, up to half a point.
fn own_width(t: &Theme, moment: &Moment) -> f32 {
    let half_up = |text: &str| {
        let style = t.font(t.control_text, 400.0);
        (crate::kit::wide(text, style) * 2.0).ceil() / 2.0
    };
    let parts = (0..moment.parts.len()).map(|at| {
        let texts = [&*moment.shown(at), moment.parts[at].0.widest(), "--"];
        half_up(moment.before(at)) + texts.into_iter().map(half_up).fold(0.0, f32::max)
    });
    // The paddings, and the sign with the room before it.
    16.0 + parts.sum::<f32>() + t.control_text * 1.048 + 17.5
}

/// How wide each of the fields for a start and an end is, which share their room.
pub fn shared_width(t: &Theme, [start, end]: [&Moment; 2]) -> f32 {
    css((own_width(t, start) + own_width(t, end)) / 2.0)
}

/// A date or a time, in parts that are each typed by themselves.
pub fn field(s: &State, t: &Theme, field: When, moment: &Moment, width: f32, wrong: bool) -> El {
    let spot = s.spot.as_ref().filter(|spot| spot.field == field);
    let style = t.font(t.control_text, 400.0);
    let mut parts = row().h(style.line_height);
    for at in 0..moment.parts.len() {
        let before = moment.before(at);
        if !before.is_empty() {
            parts = parts.child(words(t, before, t.control_text, 400.0, t.text));
        }
        let on = spot.is_some_and(|spot| spot.part == at);
        let shown = moment.shown(at);
        let part = el()
            .key(part_key(field, at))
            .role("spinbutton")
            .label(format!(
                "{} {}, {shown}",
                moment.parts[at].0.name(),
                field.name()
            ))
            .focusable(true)
            .focus_on_press()
            .no_focus_ring()
            .cursor(Cursor::Default)
            .px(1.0)
            .on_press(|_: &mut State, _: &mut Tx| {})
            .on_focus_change(move |s: &mut State, on, _| {
                if on {
                    s.spot = Some(Spot {
                        field,
                        part: at,
                        digits: 0,
                    });
                } else if s
                    .spot
                    .as_ref()
                    .is_some_and(|spot| (spot.field, spot.part) == (field, at))
                {
                    s.spot = None;
                }
            })
            .on_key(move |s: &mut State, event: &KeyEvent, tx: &mut Tx| {
                s.part_key(field, at, event, tx)
            })
            .child(words(t, shown, t.control_text, 400.0, t.text));
        parts = parts.child(if on { part.fill(t.selected) } else { part });
    }
    let ink = if t.dark {
        rune::Color::WHITE
    } else {
        rune::Color::BLACK
    };
    // Chromium fits the one, of 16 by 15, into a square.
    let (sign, long, size) = if moment.is_date() {
        let long = css(t.control_text);
        (&DATE_SIGN, long + 4.0, pixel(long * 15.0 / 16.0))
    } else {
        let long = css(t.control_text * 1.05);
        (&TIME_SIGN, long + 6.0, pixel(long))
    };
    let key = format!("{field:?}");
    let open = from_here(key.clone(), move |s: &mut State, from, _, _| {
        s.pick_moment(field, from);
    });
    let sign = pressable(t, format!("{key}-sign"), "Show the picker", open)
        // Tab goes over the parts only, which are typed.
        .focusable(false)
        .size(long, long)
        .center()
        .child(icon(sign, size).color(ink));
    let frame = row()
        .key(key)
        .role("group")
        .label(field.name())
        .size(width, t.control)
        .px(8.0)
        .items_center()
        .child(parts)
        .child(el().grow(1.0))
        .child(sign);
    framed(t, frame, spot.is_some(), wrong)
}
