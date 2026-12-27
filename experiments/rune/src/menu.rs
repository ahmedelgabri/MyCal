//! Menus, drawn as MyCal draws them. macOS has menus of its own, with another look.

use std::rc::Rc;

use rune::{Cursor, El, HasPopup, Icon, Key, KeyEvent, Tx, el, icon, row, text};

use crate::icons;
use crate::kit::{Origin, appearing, from_here, raised, words};
use crate::state::State;
use crate::theme::{Theme, css, pixel};

/// What a choice does.
pub type Act = Rc<dyn Fn(&mut State, &mut Tx)>;

/// How near a menu may come to the edges of the window.
pub const EDGE: f32 = 5.0;
pub const PADDING: f32 = 4.0;
pub const ITEM: f32 = 28.0;
const LINE: f32 = 9.0;

#[derive(Clone)]
enum Leads {
    To(Act),
    List(Vec<Row>),
}

#[derive(Clone)]
pub struct Item {
    label: String,
    leads: Leads,
    sign: Option<&'static Icon>,
    enabled: bool,
    checked: bool,
    danger: bool,
    keys: String,
}

impl Item {
    pub fn new(label: impl Into<String>, act: impl Fn(&mut State, &mut Tx) + 'static) -> Self {
        Self::leading(label.into(), Leads::To(Rc::new(act)))
    }

    /// An item with a menu of its own beside it.
    pub fn list(label: &str, rows: Vec<Row>) -> Self {
        Self::leading(label.into(), Leads::List(rows))
    }

    const fn leading(label: String, leads: Leads) -> Self {
        Self {
            label,
            leads,
            sign: None,
            enabled: true,
            checked: false,
            danger: false,
            keys: String::new(),
        }
    }

    pub const fn sign(mut self, sign: &'static Icon) -> Self {
        self.sign = Some(sign);
        self
    }

    pub const fn enabled(mut self, enabled: bool) -> Self {
        self.enabled = enabled;
        self
    }

    pub const fn checked(mut self, checked: bool) -> Self {
        self.checked = checked;
        self
    }

    pub fn danger(mut self, keys: String) -> Self {
        (self.danger, self.keys) = (true, keys);
        self
    }
}

#[derive(Clone)]
pub enum Row {
    Line,
    Heading(&'static str),
    Item(Item),
}

impl From<Item> for Row {
    fn from(item: Item) -> Self {
        Self::Item(item)
    }
}

/// Drops lines at the ends and next to each other, so that groups can be left out freely.
pub fn tidy(rows: Vec<Row>) -> Vec<Row> {
    let mut kept: Vec<Row> = vec![];
    for row in rows {
        if !matches!(row, Row::Line) || !matches!(kept.last(), None | Some(Row::Line)) {
            kept.push(row);
        }
    }
    if matches!(kept.last(), Some(Row::Line)) {
        kept.pop();
    }
    kept
}

/// The menu that is open.
pub struct Menu {
    rows: Vec<Row>,
    /// What it opens from: a button, or the place of the pointer. It stands this far under it.
    from: [f32; 4],
    gap: f32,
    /// The name of that button while the pointer is on it, so that it stays lit.
    button: &'static str,
    over: bool,
    lit: Option<usize>,
    /// The item with its own menu open, and what is lit in there.
    inner: Option<(usize, Option<usize>)>,
}

fn item(rows: &[Row], at: usize) -> Option<&Item> {
    match rows.get(at) {
        Some(Row::Item(item)) => Some(item),
        _ => None,
    }
}

/// The next item that can be chosen in this direction, around the end.
fn step(rows: &[Row], from: Option<usize>, by: isize) -> Option<usize> {
    let count = rows.len() as isize;
    let start = from.map_or(if by > 0 { -1 } else { count }, |at| at as isize);
    (1..=count)
        .map(|steps| (start + by * steps).rem_euclid(count) as usize)
        .find(|at| item(rows, *at).is_some_and(|item| item.enabled))
}

/// The button that opens a menu. A press with a key and the arrow down light the first item, the arrow
/// up the last.
pub fn menu_button(
    s: &State,
    name: &'static str,
    rows: impl Fn(&State) -> Vec<Row> + 'static,
    button: impl FnOnce(Box<dyn Fn(&mut State, &mut Tx)>) -> El,
) -> El {
    let rows = Rc::new(rows);
    let open = move |by: isize| {
        let rows = Rc::clone(&rows);
        from_here(name, move |s, place, point, _| {
            s.open_menu_at(name, rows(s), place, 4.0);
            if let Some(menu) = s.menu.as_mut().filter(|_| point.is_none()) {
                menu.lit = step(&menu.rows, None, by);
            }
        })
    };
    let button = button(Box::new(open(1)))
        .has_popup(HasPopup::Menu)
        .expanded(s.menu.as_ref().is_some_and(|menu| menu.button == name));
    button.on_key(move |s: &mut State, event: &KeyEvent, tx| {
        let by = match event.key {
            Key::Down => 1,
            Key::Up => -1,
            _ => return false,
        };
        open(by)(s, tx);
        true
    })
}

impl Menu {
    fn inner_rows(&self, at: usize) -> &[Row] {
        match item(&self.rows, at).map(|item| &item.leads) {
            Some(Leads::List(rows)) => rows,
            _ => &[],
        }
    }

    /// The pointer is on an item, or left it.
    fn point(&mut self, inner: bool, at: usize, on: bool) {
        if inner {
            if let Some((_, lit)) = &mut self.inner {
                if on {
                    *lit = Some(at);
                } else if *lit == Some(at) {
                    *lit = None;
                }
            }
            return;
        }
        if on {
            self.lit = Some(at);
            self.inner = (!self.inner_rows(at).is_empty()).then_some((at, None));
        } else if self.lit == Some(at) {
            self.lit = None;
        }
    }
}

impl State {
    /// Opens a menu where the pointer is.
    pub fn open_menu_here(&mut self, rows: Vec<Row>, (x, y): (f32, f32)) {
        self.open_menu_at("", rows, [x, y, 0.0, 0.0], 0.0);
    }

    fn open_menu_at(&mut self, button: &'static str, rows: Vec<Row>, from: [f32; 4], gap: f32) {
        let rows = tidy(rows);
        self.menu = (!rows.is_empty()).then_some(Menu {
            rows,
            from,
            gap,
            button,
            over: true,
            lit: None,
            inner: None,
        });
    }

    /// Whether the menu of this button is open and the pointer is still on the button.
    pub fn on_menu_button(&self, name: &str) -> bool {
        let menu = self.menu.as_ref();
        menu.is_some_and(|menu| menu.over && menu.button == name)
    }

    fn choose(&mut self, inner: bool, at: usize, tx: &mut Tx) {
        let Some(menu) = &mut self.menu else {
            return;
        };
        let rows = match menu.inner {
            Some((from, _)) if inner => menu.inner_rows(from),
            _ => &menu.rows,
        };
        let Some(chosen) = item(rows, at).filter(|item| item.enabled) else {
            return;
        };
        match &chosen.leads {
            Leads::To(act) => {
                let act = Rc::clone(act);
                self.menu = None;
                act(self, tx);
            }
            Leads::List(rows) => menu.inner = Some((at, step(rows, None, 1))),
        }
    }

    fn menu_key(&mut self, event: &KeyEvent, tx: &mut Tx) -> bool {
        let Some(menu) = &mut self.menu else {
            return false;
        };
        let by = match event.key {
            Key::Escape => {
                self.menu = None;
                return true;
            }
            Key::Left if menu.inner.is_some() => {
                menu.inner = None;
                return true;
            }
            Key::Down | Key::Home => 1,
            Key::Up | Key::End => -1,
            _ => 0,
        };
        let ends = matches!(event.key, Key::Home | Key::End);
        let inner = menu
            .inner
            .is_some_and(|(_, lit)| lit.is_some() || menu.lit.is_none());
        let (rows, lit) = match menu.inner {
            Some((from, lit)) if inner => (menu.inner_rows(from).to_vec(), lit),
            _ => (menu.rows.clone(), menu.lit),
        };
        if by != 0 {
            let next = step(&rows, if ends { None } else { lit }, by);
            match &mut menu.inner {
                Some((_, lit)) if inner => *lit = next,
                _ => {
                    menu.lit = next;
                    menu.inner = None;
                }
            }
            return true;
        }
        let opens = |at| {
            matches!(
                item(&rows, at),
                Some(Item {
                    leads: Leads::List(_),
                    ..
                })
            )
        };
        match &event.key {
            Key::Enter => {
                if let Some(at) = lit {
                    self.choose(inner, at, tx);
                }
            }
            Key::Right => {
                if let Some(at) = lit.filter(|at| opens(*at)) {
                    self.choose(inner, at, tx);
                }
            }
            Key::Text(typed) if typed == " " => {
                if let Some(at) = lit {
                    self.choose(inner, at, tx);
                }
            }
            // The next item that starts with this letter.
            Key::Text(typed) => {
                let typed = typed.to_lowercase();
                let mut at = lit;
                for _ in 0..rows.len() {
                    at = step(&rows, at, 1);
                    let found = at
                        .and_then(|at| item(&rows, at))
                        .is_some_and(|item| item.label.to_lowercase().starts_with(&typed));
                    if found {
                        match &mut menu.inner {
                            Some((_, lit)) if inner => *lit = at,
                            _ => menu.lit = at,
                        }
                        break;
                    }
                }
            }
            _ => {}
        }
        true
    }
}

pub fn wide(t: &Theme, content: &str, size: f32, weight: f32) -> f32 {
    rune::text::measure(content, &[], t.font(size, weight), None).0
}

/// The width of a key as `chip` draws it.
fn chip_width(t: &Theme, keys: &str) -> f32 {
    (wide(t, keys, 11.0, 500.0) + 8.0).max(20.0)
}

/// A key of the keyboard.
pub fn chip(t: &Theme, keys: &str) -> El {
    row()
        .size(chip_width(t, keys), 20.0)
        .center()
        .radius(t.r_s)
        .fill(t.field)
        .child(words(t, keys, 11.0, 500.0, t.text_2))
}

const fn heading_height() -> f32 {
    8.0 + css(11.5 * 1.4)
}

fn size_of(t: &Theme, rows: &[Row]) -> (f32, f32) {
    let width = rows.iter().map(|row| match row {
        Row::Line => 0.0,
        Row::Heading(label) => wide(t, label, 11.5, 400.0),
        Row::Item(item) => {
            let after = if matches!(item.leads, Leads::List(_)) || item.checked {
                22.0
            } else if item.keys.is_empty() {
                0.0
            } else {
                8.0 + chip_width(t, &item.keys)
            };
            let before = if item.sign.is_some() { 22.0 } else { 0.0 };
            before + wide(t, &item.label, t.control_text, 400.0) + after
        }
    });
    let width = width.fold(0.0, f32::max) + 16.0 + 2.0 * PADDING;
    let height: f32 = rows.iter().map(height_of).sum();
    (width.max(176.0), height + 2.0 * PADDING)
}

const fn height_of(row: &Row) -> f32 {
    match row {
        Row::Line => LINE,
        Row::Heading(_) => heading_height(),
        Row::Item(_) => ITEM,
    }
}

/// Under the button and from its left edge on, or over it, or from its right edge back, where the
/// window has room.
fn placed(
    [x, y, w, h]: [f32; 4],
    gap: f32,
    (width, height): (f32, f32),
    window: (f32, f32),
) -> (f32, f32) {
    let under = y + h + gap;
    let over = y - gap - height;
    let top = if under + height > window.1 - EDGE && over >= EDGE {
        over
    } else {
        under.min(window.1 - EDGE - height).max(EDGE)
    };
    let back = x + w - width;
    let left = if x + width > window.0 - EDGE && back >= EDGE {
        back
    } else {
        x.min(window.0 - EDGE - width).max(EDGE)
    };
    (pixel(left), pixel(top))
}

fn popup(
    t: &Theme,
    rows: &[Row],
    (width, height): (f32, f32),
    lit: impl Fn(usize) -> bool,
    inner: bool,
) -> El {
    let mut y = PADDING;
    let rows = rows.iter().enumerate().map(|(at, row)| {
        let top = y;
        y += height_of(row);
        match row {
            Row::Line => el().absolute(0.0, top + 4.0).size(width, 1.0).fill(t.line),
            Row::Heading(label) => el()
                .absolute(PADDING + 8.0, top + 6.0)
                .child(words(t, *label, 11.5, 400.0, t.text_3)),
            Row::Item(item) => drawn(t, item, at, lit(at), inner)
                .absolute(PADDING, top)
                .size(width - 2.0 * PADDING, ITEM),
        }
    });
    let rows: Vec<El> = rows.collect();
    raised(t, el().size(width, height).radius(t.r_l).fill(t.surface))
        .role("menu")
        .children(rows)
}

fn drawn(t: &Theme, item: &Item, at: usize, lit: bool, inner: bool) -> El {
    let ink = if item.danger { t.bad } else { t.text };
    let mut line = row()
        .key(format!("menu-{inner}-{at}"))
        .role("menuitem")
        .label(item.label.clone())
        .px(8.0)
        .gap(8.0)
        .items_center()
        .radius(t.r_s)
        .cursor(Cursor::Default)
        .on_hover_change(move |s: &mut State, on, _| {
            if let Some(menu) = &mut s.menu {
                menu.point(inner, at, on);
            }
        })
        .on_press(move |s: &mut State, tx: &mut Tx| s.choose(inner, at, tx));
    if lit {
        line = line.fill(t.hover);
    }
    if let Some(sign) = item.sign {
        line = line.child(icon(sign, 14.0).color(ink.alpha(ink.a * 0.7)));
    }
    line = line
        .child(
            text(item.label.clone())
                .font(t.font(t.control_text, 400.0))
                .color(ink)
                .nowrap(),
        )
        .child(el().grow(1.0));
    if matches!(item.leads, Leads::List(_)) {
        line = line.child(icon(&icons::CHEVRON_RIGHT, 14.0).color(t.text_2));
    }
    if item.checked {
        line = line.child(icon(&icons::PICKED, 14.0).color(t.accent));
    }
    if !item.keys.is_empty() {
        line = line.child(chip(t, &item.keys));
    }
    if item.enabled {
        line
    } else {
        line.layer_opacity(0.5)
    }
}

/// What lies under an open menu or list, over the whole window. It has the keys, and a press on it closes
/// what is open and does nothing more.
pub fn ground(
    s: &State,
    key: &'static str,
    close: fn(&mut State),
    keys: impl Fn(&mut State, &KeyEvent, &mut Tx) -> bool + 'static,
) -> El {
    el().key(key)
        .absolute(0.0, 0.0)
        .size(s.window.0, s.window.1)
        .on_press(move |s: &mut State, _: &mut Tx| close(s))
        .on_secondary_press(move |s: &mut State, _, _: &mut Tx| close(s))
        .modal_trap()
        .no_focus_ring()
        .key_layer(keys)
}

/// The open menu over the window. A press anywhere else closes it, and does nothing more.
pub fn view(s: &State, t: &Theme) -> Option<El> {
    let menu = s.menu.as_ref()?;
    let size = size_of(t, &menu.rows);
    let (x, y) = placed(menu.from, menu.gap, size, s.window);
    let lit = |at| menu.lit == Some(at) || menu.inner.is_some_and(|(open, _)| open == at);
    let own = popup(t, &menu.rows, size, lit, false)
        .key("menu-popup")
        .absolute(x, y);
    let card = [x, y, size.0, size.1];
    let origin = Origin::at(menu.from, card, false, menu.gap).in_window(card, s.window);
    let ground = ground(s, "menu", |s| s.menu = None, State::menu_key).on_pointer_move(
        |s: &mut State, point| {
            if let Some(menu) = &mut s.menu {
                let [left, top, w, h] = menu.from;
                menu.over =
                    (left..left + w).contains(&point.x) && (top..top + h).contains(&point.y);
            }
        },
    );
    let mut ground = appearing(t, ground.child(own), origin);
    if let Some((open, lit)) = menu.inner {
        let rows = menu.inner_rows(open);
        let inner = size_of(t, rows);
        let top: f32 = y + PADDING + menu.rows[..open].iter().map(height_of).sum::<f32>();
        let from = [x + PADDING, top, size.0 - 2.0 * PADDING, ITEM];
        let (right, left) = (x + size.0 - PADDING + 2.0, x + PADDING - 2.0 - inner.0);
        let beside = if right + inner.0 > s.window.0 - EDGE && left >= EDGE {
            left
        } else {
            right
        };
        let top = if top + inner.1 > s.window.1 - EDGE {
            top + ITEM - inner.1
        } else {
            top
        };
        let card = popup(t, rows, inner, move |at| lit == Some(at), true)
            .key(format!("menu-inner-{open}"))
            .absolute(pixel(beside), pixel(top));
        let origin = Origin::at(from, [beside, top, inner.0, inner.1], true, 2.0);
        ground = ground.child(appearing(t, card, origin));
    }
    Some(ground)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows() -> Vec<Row> {
        vec![
            Row::Heading("Going?"),
            Item::new("Yes", |_, _| {}).enabled(false).into(),
            Item::new("Maybe", |_, _| {}).into(),
            Row::Line,
            Item::new("No", |_, _| {}).into(),
        ]
    }

    #[test]
    fn the_arrows_pass_what_cannot_be_chosen() {
        let rows = rows();
        assert_eq!(step(&rows, None, 1), Some(2));
        assert_eq!(step(&rows, Some(2), 1), Some(4));
        assert_eq!(step(&rows, Some(4), 1), Some(2));
        assert_eq!(step(&rows, None, -1), Some(4));
    }

    #[test]
    fn a_menu_stays_in_the_window() {
        let window = (1000.0, 600.0);
        let size = (200.0, 100.0);
        let at = |x, y| placed([x, y, 0.0, 0.0], 0.0, size, window);
        assert_eq!(at(100.0, 100.0), (100.0, 100.0));
        assert_eq!(at(900.0, 100.0), (700.0, 100.0));
        assert_eq!(at(100.0, 560.0), (100.0, 460.0));
        assert_eq!(
            placed([100.0, 100.0, 80.0, 30.0], 4.0, size, window),
            (100.0, 134.0)
        );
    }
}
