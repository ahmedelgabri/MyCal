//! A field to pick one of a list, and that list while it is open. As `src/renderer/kit/List.tsx`.

use std::rc::Rc;

use rune::{Color, Cursor, El, Key, KeyEvent, ScrollSpec, Tx, col, el, icon, row};

use crate::icons;
use crate::kit::{
    Origin, appearing, cut_text, cut_text_with, framed, from_here, pressable, raised, wide, words,
};
use crate::menu::{EDGE, ITEM, PADDING, ground};
use crate::state::State;
use crate::theme::{Theme, css, pixel};

const SWATCH: f32 = 10.0;
const GAP: f32 = 8.0;
const SIGN: f32 = 14.0;

#[derive(Clone, Default, PartialEq)]
pub struct Entry {
    pub label: String,
    /// A calendar's color, before the name.
    pub color: Option<Color>,
    /// What the field says after the name, such as the account.
    pub hint: String,
    /// Entries of one account stand under its name, with where it is from.
    pub group: Option<(String, String)>,
}

impl Entry {
    pub fn new(label: impl Into<String>) -> Self {
        Self {
            label: label.into(),
            ..Self::default()
        }
    }
}

type Pick = Rc<dyn Fn(&mut State, usize, &mut Tx)>;

/// The list that is open.
pub struct OpenList {
    /// The key of the field it belongs to, and where that is.
    key: String,
    from: [f32; 4],
    name: String,
    entries: Rc<[Entry]>,
    at: Option<usize>,
    lit: Option<usize>,
    pick: Pick,
}

/// The field, before its list is open.
pub struct Select<'a> {
    pub key: &'a str,
    pub name: &'a str,
    pub entries: Vec<Entry>,
    pub at: Option<usize>,
    /// Without a frame, for a field that stands over a form.
    pub compact: bool,
    /// Its list is open: it keeps the look it has under the pointer.
    pub open: bool,
    pub ink: Color,
    /// How wide it may be, and whether it always is.
    pub room: f32,
    pub fills: bool,
}

fn content_width(t: &Theme, entry: &Entry, hinted: bool) -> f32 {
    let swatch = if entry.color.is_some() {
        SWATCH + GAP
    } else {
        0.0
    };
    let hint = if hinted && !entry.hint.is_empty() {
        wide(&format!(" {}", entry.hint), t.font(t.control_text, 400.0))
    } else {
        0.0
    };
    swatch + wide(&entry.label, t.font(t.control_text, 400.0)) + hint
}

/// The color and the name of an entry, in this width.
fn content(t: &Theme, entry: &Entry, ink: Color, hinted: bool, width: f32) -> El {
    let mut line = row().gap(GAP).items_center();
    let mut room = width;
    if let Some(color) = entry.color {
        let swatch = el().size(SWATCH, SWATCH).radius(t.check_radius).fill(color);
        line = line.child(swatch);
        room -= SWATCH + GAP;
    }
    let style = t.font(t.control_text, 400.0);
    let label = if hinted && !entry.hint.is_empty() {
        let whole = format!("{} {}", entry.label, entry.hint);
        let hint = entry.label.len();
        let gray = t.text_2;
        cut_text_with(&whole, style, ink, room, move |words, part| {
            if part.len() <= hint {
                return words;
            }
            let span = rune::ColorSpan::new(hint as u32, part.len() as u32, gray);
            words.color_spans_shared(vec![span].into())
        })
    } else {
        cut_text(&entry.label, style, ink, room)
    };
    line.child(label)
}

const AROUND: f32 = 2.0 * GAP + GAP + SIGN;

impl Select<'_> {
    pub fn width(&self, t: &Theme) -> f32 {
        let shown = self.at.and_then(|at| self.entries.get(at));
        let shown = shown.cloned().unwrap_or_default();
        if self.fills {
            self.room
        } else {
            (css(content_width(t, &shown, !self.compact)) + AROUND).min(self.room)
        }
    }
}

/// A field that opens a list to pick from.
pub fn select(
    t: &Theme,
    select: Select,
    change: impl Fn(&mut State, usize, &mut Tx) + 'static,
) -> El {
    let width = select.width(t);
    let shown = select.at.and_then(|at| select.entries.get(at));
    let shown = shown.cloned().unwrap_or_default();
    let hinted = !select.compact;
    let (name, entries): (String, Rc<[Entry]>) = (select.name.into(), select.entries.into());
    let (at, pick): (_, Pick) = (select.at, Rc::new(change));
    let label = format!("{name}, {}", shown.label);
    let key = select.key.to_owned();
    let open = from_here(select.key.to_owned(), move |s: &mut State, from, _, _| {
        s.list = Some(OpenList {
            key: key.clone(),
            name: name.clone(),
            entries: Rc::clone(&entries),
            at,
            lit: at,
            from,
            pick: Rc::clone(&pick),
        });
    });
    let open = Rc::new(open);
    let press = Rc::clone(&open);
    let field = pressable(t, select.key.to_owned(), label, move |s, tx| press(s, tx))
        .role("combobox")
        .on_key(move |s: &mut State, event: &KeyEvent, tx: &mut Tx| {
            let opens = matches!(event.key, Key::Up | Key::Down);
            if opens {
                open(s, tx);
            }
            opens
        })
        .size(width, t.control)
        .px(GAP)
        .items_center();
    let field = if select.compact {
        let field = field.radius(t.r_m);
        if select.open {
            field.fill(t.hover)
        } else {
            field.hover(t.hover)
        }
    } else {
        framed(t, field, false, false)
    };
    let room = width - AROUND;
    field
        .child(content(t, &shown, select.ink, hinted, room))
        .child(el().grow(1.0))
        .child(icon(&icons::UP_DOWN, SIGN).color(t.text_2))
}

/// The height of an account's name over its calendars.
fn head_height(t: &Theme) -> f32 {
    css(t.control_text * 1.4) + 8.0
}

/// Where each entry starts, and the height of them all. A line stands between two groups.
fn places(t: &Theme, entries: &[Entry]) -> (Vec<f32>, f32) {
    let mut y = 0.0;
    let tops = entries.iter().enumerate().map(|(at, entry)| {
        if at == 0 || entries[at - 1].group != entry.group {
            y += if at > 0 { 9.0 } else { 0.0 };
            if entry.group.is_some() {
                y += head_height(t);
            }
        }
        y += ITEM;
        y - ITEM
    });
    (tops.collect(), y)
}

impl State {
    pub fn lists(&self, field: &str) -> bool {
        self.list.as_ref().is_some_and(|list| list.key == field)
    }

    fn pick(&mut self, at: usize, tx: &mut Tx) {
        if let Some(list) = self.list.take() {
            (list.pick)(self, at, tx);
        }
    }

    fn list_key(&mut self, event: &KeyEvent, tx: &mut Tx) -> bool {
        let Some(list) = &mut self.list else {
            return false;
        };
        let last = list.entries.len().saturating_sub(1);
        match &event.key {
            Key::Escape | Key::Tab => self.list = None,
            Key::Down => list.lit = Some(list.lit.map_or(0, |at| (at + 1).min(last))),
            Key::Up => list.lit = Some(list.lit.map_or(last, |at| at.saturating_sub(1))),
            Key::Home => list.lit = Some(0),
            Key::End => list.lit = Some(last),
            Key::Enter => {
                if let Some(at) = list.lit {
                    self.pick(at, tx);
                }
            }
            Key::Text(typed) if typed == " " => {
                if let Some(at) = list.lit {
                    self.pick(at, tx);
                }
            }
            // The next entry that starts with this letter.
            Key::Text(typed) => {
                let typed = typed.to_lowercase();
                let from = list.lit.map_or(0, |at| at + 1);
                let count = list.entries.len();
                let found = (from..from + count).map(|at| at % count);
                let mut found =
                    found.filter(|at| list.entries[*at].label.to_lowercase().starts_with(&typed));
                list.lit = found.next().or(list.lit);
            }
            _ => {}
        }
        true
    }
}

/// The open list under its field, or over it where the window has no room under it.
pub fn view(s: &State, t: &Theme) -> Option<El> {
    let list = s.list.as_ref()?;
    let [left, top, field, height] = list.from;
    let (tops, inside) = places(t, &list.entries);
    let widths = list.entries.iter().enumerate().map(|(at, entry)| {
        let tick = if list.at == Some(at) { GAP + SIGN } else { 0.0 };
        let own = content_width(t, entry, entry.group.is_none()) + tick;
        let group = entry.group.as_ref().map_or(0.0, |(name, detail)| {
            wide(name, t.font(t.control_text, 400.0)) + 12.0 + wide(detail, t.font(11.0, 400.0))
        });
        own.max(group) + 2.0 * GAP + 2.0 * PADDING
    });
    let width = widths.fold(field, f32::max).min(s.window.0 - 2.0 * EDGE);
    let whole = inside + 2.0 * PADDING;
    let (under, over) = (s.window.1 - EDGE - (top + height + 4.0), top - 4.0 - EDGE);
    let flips = whole > under && over > under;
    let tall = whole.min(if flips { over } else { under });
    let y = if flips {
        top - 4.0 - tall
    } else {
        top + height + 4.0
    };
    let x = left + (field - width) / 2.0;
    let x = x.min(s.window.0 - EDGE - width).max(EDGE);
    let row_width = width - 2.0 * PADDING;
    let mut lines = vec![];
    for (at, entry) in list.entries.iter().enumerate() {
        let y = PADDING + tops[at];
        let first = at == 0 || list.entries[at - 1].group != entry.group;
        if first {
            let head = if entry.group.is_some() {
                head_height(t)
            } else {
                0.0
            };
            if at > 0 {
                let line = el().absolute(PADDING, y - head - 5.0);
                lines.push(line.size(row_width, 1.0).fill(t.line));
            }
            if let Some((name, detail)) = &entry.group {
                let head = row()
                    .absolute(PADDING, y - head)
                    .size(row_width, head)
                    .px(GAP)
                    .py(4.0)
                    .items_baseline()
                    .child(words(t, name.as_str(), t.control_text, 400.0, t.text_2))
                    .child(el().grow(1.0))
                    .child(words(t, detail.as_str(), 11.0, 400.0, t.text_2));
                lines.push(head);
            }
        }
        lines.push(line(t, list, at, entry, row_width).absolute(PADDING, y));
    }
    let content = el().size(width, whole).children(lines);
    let popup = col()
        .key("list-popup")
        .absolute(pixel(x), pixel(y))
        .size(width, tall)
        .radius(t.r_l)
        .fill(t.surface)
        .role("listbox")
        .label(list.name.clone());
    let popup = if tall < whole {
        popup.scroll(ScrollSpec::default())
    } else {
        popup
    };
    let popup = raised(t, popup).child(content);
    let own = [x, y, width, tall];
    let origin = Origin::at(list.from, own, false, 4.0).in_window(own, s.window);
    let ground = ground(s, "list", |s| s.list = None, State::list_key).child(popup);
    Some(appearing(t, ground, origin))
}

fn line(t: &Theme, list: &OpenList, at: usize, entry: &Entry, width: f32) -> El {
    let picked = list.at == Some(at);
    let tick = if picked { GAP + SIGN } else { 0.0 };
    let room = width - 2.0 * GAP - tick;
    let line = row()
        .key(format!("list-{at}"))
        .role("option")
        .checked(picked)
        .label(entry.label.clone())
        .size(width, ITEM)
        .px(GAP)
        .items_center()
        .radius(t.r_s)
        .cursor(Cursor::Default)
        .on_hover_change(move |s: &mut State, on, _| {
            if let (true, Some(list)) = (on, &mut s.list) {
                list.lit = Some(at);
            }
        })
        .on_press(move |s: &mut State, tx: &mut Tx| s.pick(at, tx))
        .child(content(t, entry, t.text, entry.group.is_none(), room))
        .child(el().grow(1.0));
    let line = if picked {
        line.child(icon(&icons::PICKED, SIGN).color(t.text))
    } else {
        line
    };
    if list.lit == Some(at) {
        line.fill(t.hover)
    } else {
        line
    }
}
