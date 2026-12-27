//! A list of results that a text field looks for: the arrow keys move through it while the caret stays
//! in the field. As `src/renderer/kit/SearchList.tsx`.

use rune::{
    AutoComplete, Color, Cursor, El, Key, KeyEvent, Pixels, ScrollSpec, Tx, col, el, row, text,
};

use crate::kit::{avatar, cut_text, raised, words};
use crate::model::Contact;
use crate::state::State;
use crate::theme::{Theme, css, pixel};

/// The most of it that shows at once.
const HEIGHT: f32 = 288.0;
const SEPARATOR: f32 = 9.0;

pub struct Hit {
    /// The name over the first result of a group.
    pub group: Option<&'static str>,
    /// Apart from the results before it, with a line between them.
    pub apart: bool,
    pub height: f32,
    pub content: El,
}

impl Hit {
    pub const fn new(height: f32, content: El) -> Self {
        Self {
            group: None,
            apart: false,
            height,
            content,
        }
    }
}

/// The result that a key moves to. It stays inside the list.
pub fn moved(active: usize, count: usize, event: &KeyEvent) -> Option<usize> {
    let last = count.checked_sub(1)?;
    match event.key {
        Key::Down => Some((active + 1).min(last)),
        Key::Up => Some(active.min(last).saturating_sub(1)),
        _ => None,
    }
}

/// The cross that Chromium draws in a field to search with: in a dark window it is white, else blue and
/// darker towards its foot. `half` is half the length of its lines, for a square of this many pixels.
fn cross(dark: bool, size: usize, half: f32, middle: (f32, f32)) -> Pixels {
    const FINE: usize = 4;
    const BLUES: [(f32, [f32; 3]); 3] = [
        (-6.0, [65.0, 117.0, 185.0]),
        (-2.0, [61.0, 103.0, 172.0]),
        (6.0, [40.0, 71.0, 120.0]),
    ];
    let blue = |y: f32| {
        let [first, second, third] = BLUES;
        let ((from, a), (to, b)) = if y < second.0 {
            (first, second)
        } else {
            (second, third)
        };
        let part = ((y - from) / (to - from)).clamp(0.0, 1.0);
        [0, 1, 2].map(|at| (a[at] + (b[at] - a[at]) * part).round() as u8)
    };
    let covered = |x: f32, y: f32| {
        let line = |down: f32| {
            let along = ((x + y * down) / (2.0 * half)).clamp(-1.0, 1.0) * half;
            (x - along).hypot(y - along * down)
        };
        (2.5 - line(1.0).min(line(-1.0))).clamp(0.0, 1.0)
    };
    let mut rgba = Vec::with_capacity(size * size * 4);
    for (row, column) in (0..size).flat_map(|row| (0..size).map(move |column| (row, column))) {
        let (x, y) = (column as f32 - middle.0, row as f32 - middle.1);
        let part = |at: usize| (at as f32 + 0.5) / FINE as f32;
        let parts = (0..FINE * FINE).map(|at| covered(x + part(at % FINE), y + part(at / FINE)));
        let alpha = parts.sum::<f32>() / (FINE * FINE) as f32;
        let ink = if dark { [255; 3] } else { blue(y + 0.5) };
        rgba.extend(ink);
        rgba.push((alpha * 255.0).round() as u8);
    }
    Pixels::from_rgba(size as u32, size as u32, rgba)
}

/// The button that empties a field to search with.
pub fn clear(s: &State, t: &Theme, key: &str, empty: fn(&mut State)) -> El {
    // It is as large as the letters.
    let large = t.control_text > 12.5;
    let look = (t.dark, large);
    let mut kept = s.pictures.cross.borrow_mut();
    if kept.as_ref().is_none_or(|(of, _)| *of != look) {
        let (half, middle) = if large {
            (6.0, (15.0, 15.0))
        } else {
            (5.6, (15.5, 14.5))
        };
        *kept = Some((look, cross(t.dark, 30, half, middle)));
    }
    let picture = kept
        .as_ref()
        .map(|(_, picture)| el().size(15.0, 15.0).pixels(picture));
    el().key(key.to_owned())
        .role("button")
        .label("Clear")
        .size(15.0, 15.0)
        .preserve_focus_on_press(true)
        .on_press(move |s: &mut State, _: &mut Tx| empty(s))
        .children(picture)
}

/// The field that looks for the results of this list. `active` is the chosen result while the list shows.
pub fn looks_in(field: El, list: &str, active: Option<usize>) -> El {
    let field = field
        .role("combobox")
        .auto_complete(AutoComplete::List)
        .expanded(active.is_some());
    match active {
        Some(at) => field
            .controls(list)
            .active_descendant(format!("{list}-{at}")),
        None => field,
    }
}

/// The results under each other, and how high they are.
pub fn results(
    t: &Theme,
    (key, name): (&str, &str),
    hits: Vec<Hit>,
    active: usize,
    (width, padding): (f32, f32),
    pick: impl Fn(&mut State, usize, &mut Tx) + Clone + 'static,
) -> (El, f32) {
    let head = 12.0 + css(11.5 * 1.4);
    let inside = width - 2.0 * padding;
    let mut y = padding;
    let mut lines = vec![];
    let mut group = None;
    let active = active.min(hits.len().saturating_sub(1));
    for (at, hit) in hits.into_iter().enumerate() {
        if hit.group != group
            && let Some(name) = hit.group
        {
            let name = words(t, name, 11.5, 400.0, t.text_3);
            lines.push(el().absolute(padding + 8.0, y + 8.0).child(name));
            y += head;
        }
        group = hit.group;
        if hit.apart && at > 0 {
            let line = el().absolute(padding, y + 4.0).size(inside, 1.0);
            lines.push(line.fill(t.line));
            y += SEPARATOR;
        }
        let pick = pick.clone();
        let line = row()
            .key(format!("{key}-{at}"))
            .role("option")
            .checked(at == active)
            .absolute(padding, y)
            .size(inside, hit.height)
            .px(8.0)
            .items_center()
            .radius(t.r_s)
            .cursor(Cursor::Default)
            // The caret stays in the field.
            .preserve_focus_on_press(true)
            .on_press(move |s: &mut State, tx: &mut Tx| pick(s, at, tx))
            .child(hit.content);
        lines.push(if at == active {
            line.fill(t.selected)
        } else {
            line.hover(t.hover)
        });
        y += hit.height;
    }
    let whole = y + padding;
    let tall = whole.min(HEIGHT);
    let list = el()
        .key(key.to_owned())
        .role("listbox")
        .label(name)
        .size(width, tall)
        .child(el().size(width, whole).children(lines));
    let list = if tall < whole {
        list.scroll(ScrollSpec::default())
    } else {
        list
    };
    (list, tall)
}

/// The results in a list that drops down from the field at this place, or up where there is no room.
pub fn floating(
    s: &State,
    t: &Theme,
    named: (&str, &str),
    hits: Vec<Hit>,
    active: usize,
    [left, top, width, height]: [f32; 4],
    pick: impl Fn(&mut State, usize, &mut Tx) + Clone + 'static,
) -> El {
    let (list, tall) = results(t, named, hits, active, (width, 4.0), pick);
    let under = top + height + 4.0;
    let y = if under + tall > s.window.1 && top - 4.0 - tall >= 0.0 {
        top - 4.0 - tall
    } else {
        under
    };
    raised(t, list.radius(t.r_l).fill(t.surface))
        .absolute(pixel(left), pixel(y))
        .modal_exempt(true)
}

pub fn line_height(t: &Theme) -> f32 {
    css(t.control_text * 1.4)
}

/// The text with the part that was typed in bold, so the eye finds why it is listed.
fn marked(t: &Theme, content: &str, typed: &str, width: f32) -> El {
    let style = t.font(t.control_text, 400.0);
    let at = content.to_lowercase().find(&typed.to_lowercase());
    let end = at.map(|at| at + typed.len());
    let (Some(at), Some(end)) = (at, end.filter(|end| content.is_char_boundary(*end))) else {
        return cut_text(content, style, t.text, width, |words, _| words);
    };
    let bold = t.font(t.control_text, 700.0);
    let wide = |part: &str, style| css(rune::text::measure(part, &[], style, None).0);
    let (before, inside) = (&content[..at], &content[at..end]);
    let used = wide(before, style) + wide(inside, bold);
    row()
        .child(text(before.to_owned()).font(style).color(t.text).nowrap())
        .child(text(inside.to_owned()).font(bold).color(t.text).nowrap())
        .child(cut_text(
            &content[end..],
            style,
            t.text,
            width - used,
            |words, _| words,
        ))
}

pub fn small(t: &Theme, content: &str, color: Color, width: f32) -> El {
    let style = t.lined(12.0, 400.0, 16.0);
    cut_text(content, style, color, width, |words, _| words)
}

/// A person in a list of suggestions: their initials, the name, and the address under it.
pub fn person(t: &Theme, contact: &Contact, typed: &str, width: f32) -> Hit {
    let room = width - 34.0;
    let name = contact.name.as_ref().unwrap_or(&contact.email);
    let mut lines = col().child(marked(t, name, typed, room));
    if contact.name.is_some() {
        lines = lines.child(small(t, &contact.email, t.text_2, room));
    }
    let picture = avatar(t, contact.name.as_deref(), &contact.email, 26.0);
    let content = row().gap(8.0).items_center().child(picture).child(lines);
    let height = if contact.name.is_some() {
        line_height(t) + 16.0 + 12.0
    } else {
        38.0
    };
    Hit::new(height, content)
}

/// The people that match a text, the best first.
pub fn people(people: &[Contact], typed: &str) -> Vec<Contact> {
    let rank = |contact: &Contact| {
        let name = contact.name.as_ref().unwrap_or(&contact.email);
        mycal::backend::rank(typed, name, &contact.email)
    };
    let mut found: Vec<_> = people
        .iter()
        .filter_map(|contact| Some((rank(contact)?, contact)))
        .collect();
    found.sort_by_key(|(rank, _)| *rank);
    found
        .into_iter()
        .map(|(_, contact)| contact.clone())
        .collect()
}
