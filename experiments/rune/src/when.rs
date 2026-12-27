//! The date and time fields. The sign in one opens the month or the clock of `chromium.rs`.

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

/// A part of a date or a time that has the focus.
pub struct Spot {
    field: When,
    part: usize,
    digits: u32,
}

impl Spot {
    pub fn part_of(&self, field: When) -> Option<usize> {
        (self.field == field).then_some(self.part)
    }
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
    let focused = s.focused_part(field);
    let style = t.font(t.control_text, 400.0);
    let mut parts = row().h(style.line_height);
    for at in 0..moment.parts.len() {
        let before = moment.before(at);
        if !before.is_empty() {
            parts = parts.child(words(t, before, t.control_text, 400.0, t.text));
        }
        let on = focused == Some(at);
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
        if !std::mem::take(&mut s.popup_closed) {
            s.open_popup(field, from);
        }
    });
    let sign = pressable(t, format!("{key}-sign"), "Show the picker", open)
        // Tab goes over the parts only, which are typed.
        .focusable(false)
        .on_pressing_change(move |s: &mut State, on, tx| {
            if on {
                s.popup_closed = s.popup_was_open(field, tx.clock());
            }
        })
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
    framed(t, frame, focused.is_some(), wrong)
}
