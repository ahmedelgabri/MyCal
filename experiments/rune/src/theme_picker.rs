//! The themes as pictures to pick from. As `src/renderer/kit/ThemePicker.tsx`.

use rune::{Color, El, col, el, row};

use crate::kit::{pressable, ring_inside, words};
use crate::prefs::ThemeName;
use crate::theme::{Theme, css, mix};

const GAP: f32 = 10.0;

/// A small picture of the window in one theme.
fn preview(t: &Theme, width: f32) -> El {
    const HEIGHT: f32 = 74.0;
    let side = css(width * 0.3);
    let bar = |share: f32, color| {
        el().size(css((side - 12.0) * share), 4.0)
            .radius(2.0)
            .fill(color)
    };
    let bars = col()
        .size(side, HEIGHT)
        .padding(6.0)
        .gap(4.0)
        .fill(t.side)
        .child(bar(2.0 / 3.0, t.text_3))
        .child(bar(1.0, t.line_strong))
        .child(bar(0.8, t.line_strong));
    let inset = t.main_inset;
    // The longest event keeps its room, so the lower edge of a card with an inset is cut off.
    let main = (width - side - 2.0 * inset, (HEIGHT - 2.0 * inset).max(60.0));
    let column = css((main.0 - 12.0 - 8.0) / 3.0);
    let event = |top: f32, height: f32, color: Color| {
        el().mt(top)
            .size(column, height)
            .radius(t.event_radius / 2.0)
            .fill(color)
    };
    let events = row()
        .absolute(side + inset, inset)
        .size(main.0, main.1)
        .radius(t.main_radius / 3.0)
        .fill(t.grid)
        .padding(6.0)
        .gap(4.0)
        .items_start()
        .child(event(8.0, 20.0, mix(t.grid, t.accent, 0.3)))
        .child(event(20.0, 28.0, mix(t.grid, t.now, 0.3)))
        .child(event(4.0, 16.0, t.accent));
    el().size(width, HEIGHT)
        .clip_rounded(t.r_m)
        .fill(t.canvas)
        .box_shadow(ring_inside(1.0, t.line))
        .a11y_hidden()
        .child(bars)
        .child(events)
}

/// The themes, this many in a row. Where they are too narrow for their notes, a line under them gives
/// the note of the chosen one.
pub fn view(t: &Theme, chosen: ThemeName, width: f32, across: usize) -> El {
    let noted = across == 2;
    let card = css((width - GAP * (across - 1) as f32) / across as f32);
    let cards = ThemeName::ALL.map(|(name, label, note)| {
        let on = name == chosen;
        let hint = noted.then(|| {
            let style = t.lined(12.0, 400.0, 16.0);
            rune::text(note).font(style).color(t.text_2).nowrap()
        });
        let named = col()
            .px(2.0)
            .child(words(t, label, t.control_text, 600.0, t.text))
            .children(hint);
        let button = pressable(t, format!("theme-{label}"), label, move |s, _| {
            s.change_settings(|settings| settings.theme = name);
        })
        .role("radio")
        .checked(on)
        .focus_selected(on)
        .w(card)
        .padding(8.0)
        .radius(t.r_l)
        .hover(t.hover);
        let (button, ring) = if on {
            (button.fill(t.selected), ring_inside(1.5, t.accent))
        } else {
            (button, ring_inside(1.0, t.line))
        };
        button.box_shadow(ring).child(
            col()
                .gap(6.0)
                .child(preview(&Theme::new(name, t.dark), card - 16.0))
                .child(named),
        )
    });
    let mut rows: Vec<El> = vec![];
    let mut cards = cards.into_iter();
    while cards.len() > 0 {
        rows.push(row().gap(GAP).children(cards.by_ref().take(across)));
    }
    let group = col()
        .key("themes")
        .role("radiogroup")
        .label("Theme")
        .focus_group()
        .gap(GAP)
        .children(rows);
    let Some((_, label, note)) = ThemeName::ALL.iter().find(|(name, ..)| *name == chosen) else {
        return group;
    };
    if noted {
        return group;
    }
    let (label, note) = (format!("{label}:"), format!(" {}", note.to_lowercase()));
    let line = crate::kit::noted(t, &[(&label, true), (&note, false)], width);
    col().gap(8.0).child(group).child(line)
}
