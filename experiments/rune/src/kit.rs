//! The controls of the window, with the looks of `src/renderer/kit`.

use std::hash::Hash;
use std::ops::Range;

use rune::tok::TextStyle;
use rune::{
    Align, Color, ColorSpan, Cursor, El, Icon, Link, PopupItem, PopupMenu, ScrollSpec, Shadow,
    Side, TextDecoration, TextEdit, Transition, Tx, col, el, icon, row, text, text_input,
};

use crate::icons;
use crate::meeting::Part;
use crate::state::State;
use crate::theme::{Theme, css, mix, parse};

#[derive(Clone, Copy, PartialEq)]
pub enum Look {
    Primary,
    Plain,
    Quiet,
    Danger,
}

const fn shadow(y: f32, blur: f32, spread: f32, color: Color, inset: bool) -> Shadow {
    Shadow {
        x: 0.0,
        y,
        blur,
        spread,
        color,
        inset,
    }
}

/// How a control follows the pointer: 12 % of its text color on hover, 22 % under a press.
fn dressed(control: El, t: &Theme, look: Look) -> (El, Color) {
    match look {
        Look::Primary | Look::Danger => {
            let (fill, ink) = if look == Look::Primary {
                (t.accent, t.on_accent)
            } else {
                (t.danger, t.on_danger)
            };
            let control = control
                .fill(fill)
                .hover_fill(mix(fill, ink, 0.12))
                .press_fill(mix(fill, ink, 0.22));
            let raised = control
                .box_shadow(shadow(1.0, 0.0, 0.0, Color::WHITE.alpha(0.14), true))
                .box_shadow(shadow(1.0, 2.0, 0.0, Color::BLACK.alpha(0.16), false));
            (raised, ink)
        }
        Look::Plain => {
            let framed = control
                .fill(t.button)
                .box_shadow(shadow(0.0, 0.0, 1.0, t.line_strong, true))
                .box_shadow(shadow(1.0, 1.0, 0.0, Color::BLACK.alpha(0.06), false));
            // A shadow in CSS stops at the edge, also under a button that is see-through.
            (
                framed
                    .shadow_outside()
                    .hover_fill(t.hover)
                    .press_fill(t.selected),
                t.text,
            )
        }
        Look::Quiet => (control.hover(t.hover).press(t.selected), t.text),
    }
}

/// Something to press, without a look of its own.
pub fn pressable(
    t: &Theme,
    key: impl Into<String>,
    name: impl Into<String>,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    row()
        .key(key.into())
        .role("button")
        .label(name.into())
        .focusable(true)
        .press_on_return()
        .focus_ring(2.0, 0.0, t.ring)
        .cursor(Cursor::Default)
        .on_press(press)
}

/// The point of the pointer in the window; a press with a key has none.
pub type Point = Option<(f32, f32)>;

/// What a press on the element with this key does, with the place where that element stands.
pub fn from_here(
    key: impl Into<String>,
    open: impl Fn(&mut State, [f32; 4], Point, &mut Tx) + 'static,
) -> impl Fn(&mut State, &mut Tx) {
    let (key, open) = (key.into(), std::rc::Rc::new(open));
    move |_, tx| {
        let open = std::rc::Rc::clone(&open);
        let point = tx.press_point().map(|at| (at.window_x, at.window_y));
        tx.read_layout(key.as_str(), move |s: &mut State, place, tx| {
            if let Some(place) = place {
                open(s, place, point, tx);
            }
        });
    }
}

fn plain_button(
    t: &Theme,
    key: String,
    name: String,
    look: Look,
    height: f32,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> (El, Color) {
    let base = pressable(t, key, name, press)
        .h(height)
        .center()
        .gap(6.0)
        .radius(t.r_m);
    dressed(base, t, look)
}

pub fn words(t: &Theme, content: impl Into<String>, size: f32, weight: f32, color: Color) -> El {
    text(content.into()).font(t.font(size, weight)).color(color)
}

/// The part of a line that shows in this width, and where "…" stands after it. Chromium leaves the
/// letters where they are in the whole line; Rune would set the part anew.
fn cut(content: &str, style: TextStyle, width: f32) -> Option<(usize, f32)> {
    let wide = |part: &str| rune::text::measure(part, &[], style, None).0;
    if wide(content) <= width {
        return None;
    }
    let room = width - wide("…");
    let places: Vec<(usize, char)> = content.char_indices().collect();
    let after = |(at, letter): (usize, char)| {
        let end = at + letter.len_utf8();
        // The room to the next letter depends on both.
        let next = content[end..].chars().next().map_or(0.0, |next| {
            let pair: String = [letter, next].iter().collect();
            wide(&pair) - wide(&letter.to_string()) - wide(&next.to_string())
        });
        (end, wide(&content[..end]) + next)
    };
    let kept = places.partition_point(|place| after(*place).1 <= room);
    Some(
        kept.checked_sub(1)
            .map_or((0, 0.0), |last| after(places[last])),
    )
}

/// One line that ends with "…" where the room ends. `dress` gets each piece of it.
pub fn cut_text(
    content: &str,
    style: TextStyle,
    color: Color,
    width: f32,
    dress: impl Fn(El, &str) -> El,
) -> El {
    let piece = |part: &str| {
        dress(
            text(part.to_owned()).font(style).color(color).nowrap(),
            part,
        )
    };
    match cut(content, style, width) {
        None => piece(content),
        Some((end, place)) => el()
            .w(width)
            .h(style.line_height)
            .child(piece(&content[..end]))
            .child(piece("…").absolute(place, 0.0)),
    }
}

/// Text that goes on over as many lines of this width as it needs. Each line is a text of its own:
/// Chromium rounds the place of every line to a pixel, Rune only that of the first. `dress` gets each
/// line and the bytes in it.
pub fn flow(
    content: &str,
    style: TextStyle,
    color: Color,
    width: f32,
    dress: impl Fn(El, Range<usize>) -> El,
) -> El {
    use rune::text::{RichLayoutOptions, measure_lines_with};
    let options = RichLayoutOptions::new().wrap_anywhere();
    let lines = measure_lines_with(content, style, Some(width), options);
    col().w(width).children(lines.into_iter().map(|(bytes, _)| {
        let shown = content[bytes.clone()].trim_end_matches('\n');
        let line = text(shown.to_owned())
            .font(style)
            .color(color)
            .nowrap()
            .selectable(true)
            .copy_breaks(0, 0);
        el().h(style.line_height)
            .child(dress(line, bytes.start..bytes.start + shown.len()))
    }))
}

/// The text of these parts, and what makes the links in it links.
fn joined(t: &Theme, parts: &[Part]) -> (String, impl Fn(El, Range<usize>) -> El + use<>) {
    let mut links = vec![];
    let mut content = String::new();
    for part in parts {
        let from = content.len();
        content.push_str(&part.text);
        links.extend(part.url.clone().map(|url| (from..content.len(), url)));
    }
    let color = t.link;
    (content, move |words: El, shown: Range<usize>| {
        // The part of each link that is in this line.
        let links = links.iter().filter_map(|(range, url)| {
            let (from, to) = (range.start.max(shown.start), range.end.min(shown.end));
            (from < to).then(|| (from - shown.start..to - shown.start, url.as_str()))
        });
        let colors: Vec<ColorSpan> = links
            .clone()
            .map(|(range, _)| ColorSpan::new(range.start as u32, range.end as u32, color))
            .collect();
        if colors.is_empty() {
            return words;
        }
        let words = words
            .color_spans_shared(colors.into())
            .on_link(|s: &mut State, url: &str, tx: &mut Tx| s.open_url(url, tx));
        links.fold(words, |words, (range, url)| {
            let under = TextDecoration::underline(range.clone());
            words
                .text_decoration(under.thickness(1.0).offset(2.0).color(color))
                .link(Link::new(range, url).href(url))
        })
    })
}

/// Text with links in it, over as many lines as it needs.
pub fn linked(t: &Theme, parts: &[Part], color: Color, width: f32) -> El {
    let (content, dress) = joined(t, parts);
    flow(&content, t.font(t.control_text, 400.0), color, width, dress)
}

/// Text with links in it on one line, with "…" where the room ends.
pub fn linked_line(t: &Theme, parts: &[Part], color: Color, width: f32) -> El {
    let (content, dress) = joined(t, parts);
    let color = if let [Part { url: Some(_), .. }] = parts {
        t.link
    } else {
        color
    };
    let style = t.font(t.control_text, 400.0);
    cut_text(&content, style, color, width, |words, shown| {
        // The "…" has no line under it.
        if shown == "…" {
            words
        } else {
            dress(words, 0..shown.len())
        }
    })
}

/// Text in the size of the controls that goes on over as many lines as it needs.
pub fn paragraph(t: &Theme, content: impl Into<String>, color: Color) -> El {
    words(t, content, t.control_text, 400.0, color).wrap()
}

pub fn button(
    t: &Theme,
    key: impl Into<String>,
    label: &str,
    look: Look,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    let (base, ink) = plain_button(t, key.into(), label.into(), look, t.control, press);
    base.px(10.0)
        .child(words(t, label, t.control_text, 500.0, ink))
}

pub fn small_button(
    t: &Theme,
    key: impl Into<String>,
    label: &str,
    look: Look,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    let (base, ink) = plain_button(t, key.into(), label.into(), look, t.control_small, press);
    base.px(8.0)
        .child(words(t, label, t.control_text, 500.0, ink))
}

/// A button with an icon before its words.
pub fn led_button(
    t: &Theme,
    key: impl Into<String>,
    sign: &'static Icon,
    label: &str,
    look: Look,
    small: bool,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    let (base, ink) = plain_button(
        t,
        key.into(),
        label.into(),
        look,
        if small { t.control_small } else { t.control },
        press,
    );
    let base = base
        .px(if small { 8.0 } else { 10.0 })
        .child(icon(sign, 14.0).color(ink));
    if label.is_empty() {
        base
    } else {
        base.child(words(t, label, t.control_text, 500.0, ink))
    }
}

/// A square button with only an icon, whose name shows as a tooltip.
pub fn icon_button(
    t: &Theme,
    key: impl Into<String>,
    sign: &'static Icon,
    name: &str,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    let (base, _) = plain_button(t, key.into(), name.into(), Look::Quiet, t.control, press);
    base.w(t.control)
        .help(name)
        .child(icon(sign, 14.0).color(t.text))
}

/// A smaller icon that stands in a list row.
pub fn tiny_button(
    t: &Theme,
    key: impl Into<String>,
    sign: &'static Icon,
    name: impl Into<String>,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    let name = name.into();
    pressable(t, key, name.clone(), press)
        .size(20.0, 20.0)
        .center()
        .radius(t.r_s)
        .hover(t.hover)
        .press(t.selected)
        .help(name)
        .child(icon(sign, 13.0).color(t.text_2))
}

/// Words that work as a link inside the app.
pub fn word_button(
    t: &Theme,
    key: impl Into<String>,
    label: &str,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    pressable(t, key, label, press).radius(3.0).child(words(
        t,
        label,
        t.control_text,
        500.0,
        t.link,
    ))
}

pub fn switch(
    t: &Theme,
    key: impl Into<String>,
    name: &str,
    on: bool,
    change: impl Fn(&mut State, bool, &mut Tx) + 'static,
) -> El {
    pressable(t, key, name, move |s, tx| change(s, !on, tx))
        .role("switch")
        .checked(on)
        .size(28.0, 17.0)
        .radius(8.5)
        .fill(if on { t.accent } else { t.line_strong })
        .child(
            el().absolute(1.0, 1.0)
                .size(15.0, 15.0)
                .radius(7.5)
                .fill(if on { t.on_accent } else { t.knob })
                .offset(if on { 11.0 } else { 0.0 }, 0.0),
        )
}

pub fn checkbox(
    t: &Theme,
    key: impl Into<String>,
    label: &str,
    on: bool,
    change: impl Fn(&mut State, bool, &mut Tx) + 'static,
) -> El {
    let square = el().size(16.0, 16.0).radius(4.0).center();
    let square = if on {
        square
            .fill(t.accent)
            .child(icon(&icons::PICKED, 14.0).color(t.on_accent))
    } else {
        square.fill(t.button).border(1.0, t.line_strong)
    };
    pressable(t, key, label, move |s, tx| change(s, !on, tx))
        .role("checkbox")
        .checked(on)
        .gap(8.0)
        .items_center()
        .radius(4.0)
        .child(square)
        .child(words(t, label, t.control_text, 400.0, t.text))
}

/// A few choices in one frame.
pub fn segmented<V: Copy + PartialEq + 'static>(
    t: &Theme,
    key: &str,
    name: &str,
    options: &[(V, &str)],
    value: Option<V>,
    small: bool,
    change: impl Fn(&mut State, V, &mut Tx) + Clone + 'static,
) -> El {
    let r = (t.r_m - 2.0).max(2.0);
    row()
        .key(key.to_owned())
        .role("radiogroup")
        .label(name)
        .focus_group()
        .gap(2.0)
        .padding(2.0)
        .radius(t.r_m)
        .fill(t.field)
        .children(options.iter().map(|&(option, label)| {
            let on = value == Some(option);
            let (weight, ink) = if on {
                (500.0, t.text)
            } else {
                (400.0, t.text_2)
            };
            let change = change.clone();
            let part = pressable(t, format!("{key}-{label}"), label, move |s, tx| {
                change(s, option, tx)
            })
            .role("radio")
            .checked(on)
            .focus_selected(on)
            .grow(1.0)
            .center()
            .h(if small { 20.0 } else { t.control - 4.0 })
            .px(if small { 8.0 } else { 10.0 })
            .radius(r)
            .child(
                text(label.to_owned())
                    .font(if small {
                        t.lined(12.0, weight, 16.0)
                    } else {
                        t.font(t.control_text, weight)
                    })
                    .color(ink),
            );
            if on {
                part.fill(t.surface)
                    .box_shadow(shadow(0.0, 0.0, 1.0, t.line_strong, false))
            } else {
                part
            }
        }))
}

/// Choices under each other, each with a line that explains it.
pub fn choices<V: Copy + PartialEq + 'static>(
    t: &Theme,
    key: &str,
    options: &[(V, String, String)],
    value: V,
    change: impl Fn(&mut State, V, &mut Tx) + Clone + 'static,
) -> El {
    col()
        .key(key.to_owned())
        .role("radiogroup")
        .focus_group()
        .gap(8.0)
        .children(
            options
                .iter()
                .enumerate()
                .map(|(at, (option, label, hint))| {
                    let on = *option == value;
                    let (change, option) = (change.clone(), *option);
                    let dot = el().size(16.0, 16.0).radius(8.0).mt(1.0).center();
                    let dot = if on {
                        dot.fill(t.accent)
                            .child(el().size(8.0, 8.0).radius(4.0).fill(t.on_accent))
                    } else {
                        dot.fill(t.button).border(1.0, t.line_strong)
                    };
                    let mut lines = col().shrink().child(words(
                        t,
                        label.clone(),
                        t.control_text,
                        400.0,
                        t.text,
                    ));
                    if !hint.is_empty() {
                        lines = lines.child(paragraph(t, hint.clone(), t.text_2));
                    }
                    pressable(t, format!("{key}-{at}"), label.clone(), move |s, tx| {
                        change(s, option, tx)
                    })
                    .role("radio")
                    .checked(on)
                    .gap(8.0)
                    .items_start()
                    .radius(t.r_s)
                    .child(dot)
                    .child(lines)
                }),
        )
}

/// One choice of a list that macOS draws.
#[derive(Clone, Default, PartialEq)]
pub struct Entry {
    pub label: String,
    /// A calendar's color, before the name.
    pub color: Option<Color>,
    /// Entries of one account stand under its name.
    pub group: String,
}

impl Entry {
    pub fn new(label: impl Into<String>) -> Self {
        Self {
            label: label.into(),
            ..Self::default()
        }
    }
}

/// A button that opens a list to choose from. The list is a menu of macOS, as in any other Mac app.
pub fn select(
    t: &Theme,
    key: &str,
    name: &str,
    options: Vec<Entry>,
    at: Option<usize>,
    change: impl Fn(&mut State, usize, &mut Tx) + 'static,
) -> El {
    let shown = at
        .and_then(|at| options.get(at))
        .cloned()
        .unwrap_or_default();
    let own = key.to_owned();
    let change = std::rc::Rc::new(change);
    let base = pressable(
        t,
        key,
        format!("{name}, {}", shown.label),
        move |_: &mut State, tx| {
            let change = change.clone();
            tx.popup_menu(
                menu_of(&options, at),
                own.clone(),
                move |s: &mut State, picked: Option<&str>, tx: &mut Tx| {
                    if let Some(at) = picked.and_then(|id| id.parse().ok()) {
                        change(s, at, tx);
                    }
                },
            );
        },
    )
    .role("combobox")
    .h(t.control)
    .px(8.0)
    .gap(6.0)
    .items_center()
    .radius(t.r_m)
    .fill(t.button)
    .border(1.0, t.line_strong)
    .hover(t.hover)
    .press(t.selected);
    let mut base = base;
    if let Some(color) = shown.color {
        base = base.child(dot(color));
    }
    base.child(
        words(t, shown.label, t.control_text, 400.0, t.text)
            .truncate()
            .shrink(),
    )
    .child(el().grow(1.0))
    .child(icon(&icons::UP_DOWN, 14.0).color(t.text_2))
}

fn menu_of(options: &[Entry], at: Option<usize>) -> PopupMenu {
    let mut menu = PopupMenu::new();
    let mut group = "";
    for (index, option) in options.iter().enumerate() {
        if option.group != group {
            if !group.is_empty() {
                menu = menu.separator();
            }
            group = &option.group;
            menu = menu.item(PopupItem::new(format!("group-{index}"), group).enabled(false));
        }
        menu = menu.item(
            PopupItem::new(index.to_string(), option.label.clone()).checked(at == Some(index)),
        );
    }
    menu
}

/// A calendar's color.
pub fn dot(color: Color) -> El {
    el().size(9.0, 9.0).radius(4.5).fill(color)
}

/// A field for one line of text. The caller says where the text is, with `on_edit`.
pub fn field(t: &Theme, key: impl Into<String>, name: &str, edit: &TextEdit, hint: &str) -> El {
    bare_field(t, key, name, edit, hint)
        .h(t.control)
        .w_full()
        .px(8.0)
        .radius(t.r_m)
        .fill(t.input)
        .box_shadow(shadow(0.0, 0.0, 1.0, t.line_strong, true))
        .focus_border(t.ring)
}

/// A field without a frame.
pub fn bare_field(
    t: &Theme,
    key: impl Into<String>,
    name: &str,
    edit: &TextEdit,
    hint: &str,
) -> El {
    let style = t.font(t.control_text, 400.0);
    // Chromium centers the letters of a field, not a line of text.
    let (ascent, descent) = t.letters(&style);
    text_input(
        edit,
        TextStyle {
            line_height: ascent + descent,
            ..style
        },
    )
    .key(key.into())
    .single_line()
    .align_y(Align::Center)
    .label(name)
    .placeholder(hint, t.text_2)
    .color(t.text)
    .no_focus_ring()
}

/// A field for more than one line.
pub fn text_area(t: &Theme, key: impl Into<String>, name: &str, edit: &TextEdit, hint: &str) -> El {
    text_input(edit, t.font(t.control_text, 400.0))
        .key(key.into())
        .return_inserts_newline(true)
        .label(name)
        .placeholder(hint, t.text_2)
        .color(t.text)
        .no_focus_ring()
        .w_full()
        .min_h(64.0)
        .max_h(180.0)
        .px(8.0)
        .py(6.0)
        .radius(t.r_m)
        .fill(t.input)
        .box_shadow(shadow(0.0, 0.0, 1.0, t.line_strong, true))
        .focus_border(t.ring)
}

/// What is wrong with a field, under it.
pub fn problem(t: &Theme, message: &str) -> El {
    paragraph(t, message, t.bad).role("alert")
}

pub fn badge(t: &Theme, label: &str) -> El {
    row()
        .h(18.0)
        .px(6.0)
        .radius(9.0)
        // In the middle, where Chromium's units put it: a 64th of a point decides the pixel of the text.
        .pt(css((18.0 - css(15.4)) / 2.0))
        .items_start()
        .fill(t.field)
        .child(words(t, label, 11.0, 400.0, t.text_2))
}

const AVATARS: [&str; 6] = [
    "#b94e92", "#3471dd", "#1b8454", "#8a5cd6", "#9e6a10", "#ce432f",
];

pub fn initials(name: Option<&str>, email: &str) -> String {
    let words: Vec<&str> = name.unwrap_or_default().split_whitespace().collect();
    let letters: String = match words[..] {
        [first, second, ..] => first
            .chars()
            .take(1)
            .chain(second.chars().take(1))
            .collect(),
        [one] => one.chars().take(2).collect(),
        [] => email.chars().take(2).collect(),
    };
    letters.to_uppercase()
}

pub fn avatar(t: &Theme, name: Option<&str>, email: &str, size: f32) -> El {
    let sum: usize = email.chars().map(|c| c as usize).sum();
    el().size(size, size)
        .radius(size / 2.0)
        .center()
        .a11y_hidden()
        .fill(parse(AVATARS[sum % AVATARS.len()]))
        .child(words(
            t,
            initials(name, email),
            if size < 24.0 { 9.0 } else { 10.5 },
            600.0,
            Color::WHITE,
        ))
}

/// A line of details with its icon at the left.
pub fn info_line(t: &Theme, sign: &'static Icon, content: El) -> El {
    row()
        .w_full()
        .items_start()
        .child(el().w(20.0).pt(1.0).child(icon(sign, 14.0).color(t.text_3)))
        .child(col().shrink().grow(1.0).child(content))
}

/// A code to copy, without the spaces it is read with. It says so for a moment after the press.
pub fn copy_code(t: &Theme, s: &State, name: &str, value: &str) -> El {
    let taken = value.replace(' ', "");
    let (key, copied) = (format!("copy-{name}"), s.copied.as_ref() == Some(&taken));
    pressable(
        t,
        key,
        format!("Copy {name} {value}"),
        move |s: &mut State, tx| s.copy(taken.clone(), tx),
    )
    .h(22.0)
    .pl(6.0)
    .pr(4.0)
    .gap(6.0)
    .items_center()
    .radius(t.r_s)
    .fill(t.field)
    .border(1.0, t.line)
    .hover_border(t.text_3)
    .help(format!("Copy {name}"))
    .child(text(value.to_owned()).font(t.code()).color(t.text))
    .child(
        icon(if copied { &icons::TICK } else { &icons::COPY }, 13.0).color(if copied {
            t.accent
        } else {
            t.text_3
        }),
    )
}

/// With the shadows of something that lies over the window.
pub fn raised(t: &Theme, card: El) -> El {
    shadowed(card, t.shadows())
}

/// With these shadows, the first on top, as CSS lists them.
pub fn shadowed(card: El, shadows: Vec<Shadow>) -> El {
    shadows.into_iter().rev().fold(card, El::box_shadow)
}

/// The card of a popover or a dialog.
fn card(t: &Theme, content: El, radius: f32) -> El {
    raised(t, content.radius(radius).fill(t.surface))
}

/// How an overlay comes forward from where it belongs, and leaves faster than it came.
fn appearing(t: &Theme, s: &State, card: El) -> El {
    let pace = s.pace();
    let from = 1.0 - (1.0 - t.from) * pace;
    card.transition(Transition::scale(from))
        .transition_motion(t.enter(pace), t.exit(pace))
}

/// A card at a place in the window, which a press outside or Escape closes.
pub fn popover(
    t: &Theme,
    s: &State,
    key: &str,
    name: &str,
    at: [f32; 4],
    side: Side,
    width: f32,
    content: El,
    close: impl Fn(&mut State, &mut Tx) + Clone + 'static,
) -> El {
    let escape = close.clone();
    let body = card(t, content.w(width), t.r_l)
        .key(key.to_owned())
        .role("dialog")
        .label(name)
        .scroll(ScrollSpec::default())
        .modal_tx(true, close)
        .on_escape(escape)
        .anchored_rect_fit(at, side, Align::Start, 6.0);
    appearing(t, s, body)
}

#[derive(Clone, Copy, PartialEq)]
pub enum Place {
    Middle,
    /// A little under the top, for a list that grows.
    Top,
}

pub struct Sheet<'a> {
    pub key: &'a str,
    pub title: &'a str,
    pub about: &'a str,
    pub width: f32,
    pub place: Place,
    pub titled: bool,
    /// A press outside does not close it: what was typed must not be lost to a stray click.
    pub keeps: bool,
    pub padding: f32,
}

impl<'a> Sheet<'a> {
    pub const fn new(key: &'a str, title: &'a str, width: f32) -> Self {
        Self {
            key,
            title,
            about: "",
            width,
            place: Place::Middle,
            titled: true,
            keeps: false,
            padding: 16.0,
        }
    }
}

/// A dialog over the dimmed window.
pub fn dialog(
    t: &Theme,
    s: &State,
    sheet: Sheet,
    content: impl IntoIterator<Item = El>,
    close: impl Fn(&mut State, &mut Tx) + Clone + 'static,
) -> El {
    let size = s.window;
    let mut body = col().gap(16.0).padding(sheet.padding);
    if sheet.titled {
        let mut heading = col().gap(4.0).child(
            text(sheet.title.to_owned())
                .font(t.display(14.0))
                .color(t.text)
                .role("heading"),
        );
        if !sheet.about.is_empty() {
            heading = heading.child(paragraph(t, sheet.about, t.text_2));
        }
        body = body.child(heading);
    }
    let top = if sheet.place == Place::Top {
        size.1 * 0.14
    } else {
        0.0
    };
    let escape = close.clone();
    let body = card(t, body.children(content), t.r_xl)
        .key(sheet.key.to_owned())
        .role("dialog")
        .label(sheet.title)
        .w(sheet.width.min(size.0 - 32.0))
        .max_h(size.1 - 32.0 - top)
        .scroll(ScrollSpec::default())
        .modal_tx(!sheet.keeps, close)
        .on_escape(escape);
    let around = col()
        .key(format!("{}-scrim", sheet.key))
        .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
        .fill(t.scrim)
        .items_center();
    let around = if sheet.place == Place::Top {
        around.pt(top)
    } else {
        around.justify_center()
    };
    around
        .transition(Transition::opacity())
        .transition_motion(t.enter(s.pace() * 0.6), t.exit(s.pace()))
        .child(appearing(t, s, body))
}

/// The buttons at the end of a dialog.
pub fn actions(buttons: impl IntoIterator<Item = El>) -> El {
    row()
        .w_full()
        .mt(4.0)
        .gap(8.0)
        .justify_end()
        .flex_wrap()
        .children(buttons)
}

/// A name with its control under it.
pub fn labelled(t: &Theme, name: &str, control: El) -> El {
    col()
        .w_full()
        .gap(6.0)
        .child(words(t, name, t.control_text, 500.0, t.text))
        .child(control)
}

/// Rebuilds a part only when what it shows changed.
pub fn kept<V: Hash>(key: &'static str, version: V, build: impl FnOnce() -> El) -> El {
    rune::memo(key, version, build)
}
