//! Settings that belong together, in one frame. As `src/renderer/kit/SettingRows.tsx`.

use rune::{El, Tx, col, el, row};

use crate::kit::{self, flow, ring_inside, words};
use crate::state::State;
use crate::theme::Theme;

/// The room of a line at its left and right, and between its words and its control.
const SIDE: f32 = 14.0;
const GAP: f32 = 16.0;

/// The frame around the lines, with a line between them.
pub fn group(t: &Theme, width: f32, lines: impl IntoIterator<Item = El>) -> El {
    let lines = lines.into_iter().enumerate().map(|(at, line)| {
        if at == 0 {
            return line;
        }
        let border = el().absolute(0.0, 0.0).size(width, 1.0).fill(t.line);
        line.pt(11.0).child(border)
    });
    col()
        .w(width)
        .radius(t.r_m)
        .fill(t.group)
        .box_shadow(ring_inside(1.0, t.group_line))
        .children(lines)
}

/// One setting: its name, what it does under the name, and its control, with the width of that.
pub fn line(t: &Theme, width: f32, name: &str, hint: &str, control: (El, f32)) -> El {
    let (control, taken) = control;
    let room = width - 2.0 * SIDE - GAP - taken;
    let hint = (!hint.is_empty()).then(|| {
        flow(
            hint,
            t.lined(12.0, 400.0, 16.0),
            t.text_2,
            room,
            |line, _| line.selectable(false),
        )
    });
    let about = col()
        .w(room)
        .child(words(t, name, t.control_text, 400.0, t.text))
        .children(hint);
    row()
        .w(width)
        .min_h(50.0)
        .px(SIDE)
        .py(10.0)
        .items_center()
        .justify_between()
        .child(about)
        .child(control)
}

/// A setting that is on or off. A click anywhere on its line changes it.
pub fn switch(
    t: &Theme,
    width: f32,
    key: &str,
    name: &str,
    hint: &str,
    on: bool,
    change: impl Fn(&mut State, bool, &mut Tx) + Clone + 'static,
) -> El {
    let control = kit::switch(t, key, name, on, change.clone());
    line(t, width, name, hint, (control, 28.0)).on_press(move |s: &mut State, tx: &mut Tx| {
        change(s, !on, tx);
    })
}
