//! A field for a whole number from 1 up, as Chromium has it for `type="number"`: small arrows while the
//! pointer or the caret is there, the up and down keys, and no letters.

use std::time::{Duration, Instant};

use rune::{Color, El, Icon, Key, KeyEvent, TextEdit, Tx, WakeKey, el, icon};

use crate::editing::Form;
use crate::form::{self, Draft};
use crate::state::State;
use crate::theme::{Theme, css, pixel};

/// The text of a field in the form.
type Edit = fn(&mut Form) -> &mut TextEdit;

/// An arrow of a field: the key of the field, and whether it goes up.
type Arrow = (&'static str, bool);

#[derive(Default)]
pub struct Numbers {
    /// The field, and the arrow, that the pointer is over.
    over: Option<&'static str>,
    over_arrow: Option<Arrow>,
    /// The arrow that is held down, and when it counts again.
    held: Option<(Arrow, Edit, Instant)>,
}

const WIDTH: f32 = 11.0;

const AGAIN: WakeKey = WakeKey::new(4);
const FIRST_WAIT: Duration = Duration::from_millis(500);
const NEXT_WAIT: Duration = Duration::from_millis(100);

static UP: Icon = Icon {
    name: "NUMBER_UP",
    view: 5.0,
    body: r#"<path fill="currentColor" d="M0 4h5L2.5 1z"/>"#,
};
static DOWN: Icon = Icon {
    name: "NUMBER_DOWN",
    view: 5.0,
    body: r#"<path fill="currentColor" d="M0 1h5L2.5 4z"/>"#,
};

/// The number after a step, or `None` when there is no way down.
fn stepped(text: &str, up: bool) -> Option<String> {
    let now = text.parse::<u32>().unwrap_or(0);
    let next = if up {
        now.saturating_add(1)
    } else {
        now.saturating_sub(1)
    };
    (next >= 1).then(|| next.to_string())
}

impl State {
    fn step(&mut self, edit: Edit, up: bool) {
        let Some(edit) = form::draft(self).map(|draft| edit(&mut draft.form)) else {
            return;
        };
        if let Some(next) = stepped(&edit.text, up) {
            edit.replace_text_recorded(next);
        }
    }

    /// Counts on while an arrow is held down.
    pub fn count(&mut self, tx: &mut Tx) -> bool {
        let Some(((_, up), edit, at)) = self.numbers.held else {
            return false;
        };
        let left = at.saturating_duration_since(Instant::now());
        if !left.is_zero() {
            tx.wake_after_key(AGAIN, left);
            return false;
        }
        self.step(edit, up);
        if let Some((_, _, at)) = &mut self.numbers.held {
            *at = Instant::now() + NEXT_WAIT;
        }
        tx.wake_after_key(AGAIN, NEXT_WAIT);
        true
    }
}

pub fn field(
    s: &State,
    t: &Theme,
    (key, name): (&'static str, &str),
    draft: &Draft,
    edit: Edit,
    shown: fn(&Form) -> &TextEdit,
) -> El {
    let input = form::typed(s, t, (key, name, ""), draft, edit, shown)
        .on_input_change(move |s: &mut State, _: &mut Tx| {
            if let Some(edit) = form::draft(s).map(|draft| edit(&mut draft.form)) {
                let digits: String = edit.text.chars().filter(char::is_ascii_digit).collect();
                if digits != edit.text {
                    edit.amend_text(digits);
                }
            }
        })
        .on_input_key(move |s: &mut State, event: &KeyEvent, _: &mut Tx| {
            let up = match event.key {
                Key::Up => true,
                Key::Down => false,
                _ => return false,
            };
            s.step(edit, up);
            true
        });
    let near = s.numbers.over == Some(key) || s.has_caret(key);
    el().child(input)
        .children(near.then(|| arrows(s, t, key, edit)))
        .on_hover_change(move |s: &mut State, on, _| {
            if on {
                s.numbers.over = Some(key);
            } else if s.numbers.over == Some(key) {
                s.numbers.over = None;
            }
        })
}

/// The two arrows, at the right edge of the field, as high as its line of text.
fn arrows(s: &State, t: &Theme, key: &'static str, edit: Edit) -> El {
    let (ascent, descent) = t.letters(&t.font(t.control_text, 400.0));
    let half = (ascent + descent).floor() / 2.0;
    let top = css((t.control - ascent - descent) / 2.0);
    let part = |up: bool| {
        let arrow = (key, up);
        let held = s.numbers.held.is_some_and(|(held, ..)| held == arrow);
        let (ground, ink) = match (held, s.numbers.over_arrow == Some(arrow), t.dark) {
            (true, _, false) => (0x78, 0xff),
            (true, _, true) => (0xb1, 0x00),
            (_, true, false) => (0xd2, 0x00),
            (_, true, true) => (0x4f, 0xff),
            (_, _, false) => (0xf1, 0x50),
            (_, _, true) => (0x42, 0xff),
        };
        let gray = |level: u8| Color::srgb_u8(level, level, level);
        // The sign stands a bit left of the middle, and near the other one.
        let sign = if up { half * 0.3 } else { half * 0.7 - 3.0 };
        let sign = icon(if up { &UP } else { &DOWN }, 5.0)
            .color(gray(ink))
            .absolute(3.0, pixel(sign) - 1.0);
        el().key(format!("{key}-{}", if up { "up" } else { "down" }))
            .absolute(0.0, if up { 0.0 } else { half })
            .size(WIDTH, half)
            .fill(gray(ground))
            .child(sign)
            .on_hover_change(move |s: &mut State, on, _| {
                if on {
                    s.numbers.over_arrow = Some(arrow);
                } else if s.numbers.over_arrow == Some(arrow) {
                    s.numbers.over_arrow = None;
                }
            })
            .on_pressing_change(move |s: &mut State, on, tx: &mut Tx| {
                s.numbers.held = on.then(|| (arrow, edit, Instant::now() + FIRST_WAIT));
                if on {
                    tx.focus(key, false);
                    // The text stays selected only when there is no step, as in Chromium.
                    if let Some(edit) = form::draft(s).map(|draft| edit(&mut draft.form)) {
                        edit.set_selection(0, edit.text.len());
                    }
                    s.step(edit, up);
                    tx.wake_after_key(AGAIN, FIRST_WAIT);
                }
            })
            // Only an element that takes presses is told of them.
            .on_press(|_: &mut State, _: &mut Tx| {})
    };
    el().absolute(61.0, pixel(top))
        .size(WIDTH, 2.0 * half)
        .child(part(true))
        .child(part(false))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_step_goes_to_the_next_whole_number_from_1_up() {
        assert_eq!(stepped("9", true).as_deref(), Some("10"));
        assert_eq!(stepped("", true).as_deref(), Some("1"));
        assert_eq!(stepped("3", false).as_deref(), Some("2"));
        assert_eq!(stepped("1", false), None);
    }
}
