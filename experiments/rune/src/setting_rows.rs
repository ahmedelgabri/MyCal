//! Settings that belong together, in one frame. As `src/renderer/kit/SettingRows.tsx`.

use rune::{El, Tx, col, el, row};

use crate::kit::{self, flow, ring_inside, words};
use crate::setting_list::{Choice, Toggle};
use crate::state::State;
use crate::theme::Theme;

/// The room of a line at its left and right, and between its words and its control.
pub const SIDE: f32 = 14.0;
pub const GAP: f32 = 16.0;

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

/// Something other than a setting with its control, with room around it, such as pictures to pick from.
pub fn block(width: f32, content: El) -> El {
    // The group gives the room over a line; a block has a little more.
    let content = content.mt(4.0);
    col().w(width).px(SIDE).pt(10.0).pb(14.0).child(content)
}

/// The words of a line, as wide as the room for them.
pub fn name(t: &Theme, content: &str, width: f32) -> El {
    let style = t.font(t.control_text, 400.0);
    flow(t, content, style, t.text, width, |line, _| {
        line.selectable(false)
    })
}

/// What a setting does, under its name.
pub fn hint(t: &Theme, content: &str, width: f32) -> El {
    let style = t.lined(12.0, 400.0, 16.0);
    flow(t, content, style, t.text_2, width, |line, _| {
        line.selectable(false)
    })
}

/// One line: what `about` writes in the room for it, and its control, with the width of that.
pub fn told(width: f32, control: Option<(El, f32)>, about: impl FnOnce(f32) -> Vec<El>) -> El {
    let taken = control.as_ref().map_or(0.0, |(_, taken)| GAP + taken);
    let room = width - 2.0 * SIDE - taken;
    row()
        .w(width)
        .min_h(50.0)
        .px(SIDE)
        .py(10.0)
        .items_center()
        .justify_between()
        .child(col().w(room).children(about(room)))
        .children(control.map(|(control, _)| control))
}

/// One setting: its name, what it does under the name, and its control.
pub fn line(t: &Theme, width: f32, label: &str, about: &str, control: Option<(El, f32)>) -> El {
    told(width, control, |room| {
        let about = (!about.is_empty()).then(|| hint(t, about, room));
        [Some(name(t, label, room)), about]
            .into_iter()
            .flatten()
            .collect()
    })
}

/// A setting that is on or off, with what stands before the switch. A click anywhere on its line changes
/// it.
pub fn switch_after(
    t: &Theme,
    width: f32,
    key: &str,
    (label, about): (&str, &str),
    before: Option<(El, f32)>,
    on: bool,
    change: impl Fn(&mut State, bool, &mut Tx) + Clone + 'static,
) -> El {
    let control = kit::switch(t, key, label, on, change.clone());
    let control = match before {
        Some((before, wide)) => (
            row().gap(GAP).items_center().child(before).child(control),
            wide + GAP + 28.0,
        ),
        None => (control, 28.0),
    };
    line(t, width, label, about, Some(control)).on_press(move |s: &mut State, tx: &mut Tx| {
        change(s, !on, tx);
    })
}

/// A setting that is on or off.
pub fn switch(
    t: &Theme,
    width: f32,
    key: &str,
    words: (&str, &str),
    on: bool,
    change: impl Fn(&mut State, bool, &mut Tx) + Clone + 'static,
) -> El {
    switch_after(t, width, key, words, None, on, change)
}

/// A setting of the list that is on or off.
pub fn toggle(s: &State, t: &Theme, width: f32, toggle: &'static Toggle) -> El {
    let (spec, on) = (&toggle.spec, (toggle.get)(&s.prefs.settings));
    let words = (spec.label, spec.hint);
    switch(t, width, spec.key, words, on, move |s, on, tx| {
        s.turn(toggle, on, tx);
    })
}

/// A setting of the list with a few values: all in view, or in a list that drops down.
pub fn choice(s: &State, t: &Theme, width: f32, choice: &'static Choice) -> El {
    let (spec, at) = (&choice.spec, (choice.get)(&s.prefs.settings));
    let change = move |s: &mut State, at: usize, _: &mut Tx| {
        s.change_settings(|settings| (choice.set)(settings, at));
    };
    let control = if choice.in_list {
        let entries = choice
            .labels
            .iter()
            .map(|label| crate::list::Entry::new(*label));
        let select = crate::list::Select {
            key: spec.key,
            name: spec.label,
            entries: entries.collect(),
            at,
            compact: false,
            open: s.lists(spec.key),
            ink: t.text,
            room: width - 2.0 * SIDE - GAP,
            fills: false,
        };
        let taken = select.width(t);
        (crate::list::select(t, select, change), taken)
    } else {
        let options: Vec<_> = choice.labels.iter().copied().enumerate().collect();
        let taken = kit::segmented_width(t, &options, at);
        let control = kit::segmented(t, spec.key, spec.label, &options, at, false, change);
        (control, taken)
    };
    line(t, width, spec.label, spec.hint, Some(control))
}

/// The heading of a group, what the group is for, and its lines.
pub fn section(
    t: &Theme,
    width: f32,
    title: &str,
    lead: &str,
    lines: impl IntoIterator<Item = El>,
) -> El {
    let lead_style = t.font(t.control_text, 400.0);
    let lead = flow(t, lead, lead_style, t.text_2, width, |line, _| {
        line.selectable(false)
    });
    col()
        .w(width)
        .child(words(t, title, 15.0, 600.0, t.text).role("heading"))
        .child(lead)
        .child(group(t, width, lines).mt(14.0))
}
