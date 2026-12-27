//! The controls of the window, with the looks of `src/renderer/kit`.

use std::hash::Hash;
use std::ops::Range;

use rune::tok::TextStyle;
use rune::{
    Align, Anim, CaretStyle, Color, ColorSpan, Cursor, El, Icon, Link, ScrollSpec, Shadow, Side,
    TextDecoration, TextEdit, Transition, Tx, Vec2, col, el, icon, row, text, text_input,
};

use crate::icons;
use crate::meeting::Part;
use crate::state::State;
use crate::theme::{Theme, css, mix, parse, pixel};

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

/// A line just inside the edge.
pub const fn ring_inside(width: f32, color: Color) -> Shadow {
    shadow(0.0, 0.0, width, color, true)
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
            if look == Look::Danger {
                return (control, ink);
            }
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

/// Something to press, without a look of its own. Its look changes at once, as in MyCal.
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
        .hover_motion(Anim::INSTANT, Anim::INSTANT)
        .press_motion(Anim::INSTANT, Anim::INSTANT)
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
    // It gives way a little under a press.
    let answer = t.travel(0.5);
    let base = base
        .press_scale(if t.pace > 0.0 { 0.97 } else { 1.0 })
        .hover_motion(answer, answer)
        .press_motion(answer, answer);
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

/// How wide a text is on one line.
pub fn wide(content: &str, style: TextStyle) -> f32 {
    rune::text::measure(content, &[], style, None).0
}

/// Text in more than one style, over as many lines of this width as it needs, and how many those are.
pub fn written(parts: &[(&str, TextStyle, Color)], width: f32) -> (El, usize) {
    written_with(parts, width, |_, run, _| run)
}

/// `written`, where `dress` gets each run of a line: the part it is of, and its text.
pub fn written_with(
    parts: &[(&str, TextStyle, Color)],
    width: f32,
    dress: impl Fn(usize, El, &str) -> El,
) -> (El, usize) {
    // The words, each in the pieces it has: a word goes on into the next part when no space ends it.
    let mut words: Vec<Vec<(usize, &str)>> = vec![];
    let mut ended = true;
    for (at, (part, ..)) in parts.iter().enumerate() {
        for piece in part.split_inclusive(' ') {
            match words.last_mut() {
                Some(word) if !ended => word.push((at, piece)),
                _ => words.push(vec![(at, piece)]),
            }
            ended = piece.ends_with(' ');
        }
    }
    // The part each run is of, and its text.
    let mut lines: Vec<Vec<(usize, String)>> = vec![vec![]];
    let mut taken = 0.0;
    for word in words {
        let size = |cut: fn(&str) -> &str| -> f32 {
            let pieces = word
                .iter()
                .map(|&(at, piece)| wide(cut(piece), parts[at].1));
            pieces.sum()
        };
        // The space after the last word of a line may stand outside.
        if taken + size(str::trim_end) > width {
            lines.push(vec![]);
            taken = 0.0;
        }
        taken += size(|piece| piece);
        let Some(line) = lines.last_mut() else {
            continue;
        };
        for (at, piece) in word {
            match line.last_mut() {
                Some((last, run)) if *last == at => run.push_str(piece),
                _ => line.push((at, piece.to_owned())),
            }
        }
    }
    let count = lines.len();
    let lines = lines.into_iter().map(|line| {
        row().children(line.into_iter().map(|(at, run)| {
            let (_, style, color) = parts[at];
            let shown = text(run.clone()).font(style).color(color).nowrap();
            dress(at, shown, &run)
        }))
    });
    (col().w(width).children(lines), count)
}

/// A small note with some words in bold, over as many lines as it needs.
pub fn noted(t: &Theme, parts: &[(&str, bool)], width: f32) -> El {
    let parts: Vec<_> = parts
        .iter()
        .map(|&(part, bold)| {
            let (weight, color) = if bold {
                (600.0, t.text)
            } else {
                (400.0, t.text_2)
            };
            (part, t.lined(12.0, weight, 16.0), color)
        })
        .collect();
    written(&parts, width).0
}

/// A text with a line under all of it.
pub fn underlined(words: El, content: &str, color: Color) -> El {
    let under = TextDecoration::underline(0..content.len());
    words.text_decoration(under.thickness(1.0).offset(1.0).color(color))
}

/// A control that does nothing while this is true.
pub fn off(control: El, off: bool) -> El {
    if off {
        control.disabled(true).layer_opacity(0.5)
    } else {
        control
    }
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

pub fn small_button_width(t: &Theme, label: &str) -> f32 {
    css(wide(label, t.font(t.control_text, 500.0))) + 16.0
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

/// A button that copies something and says so for a moment. It has room for both of its labels all the
/// time, so nothing beside it moves.
pub fn copy_button(
    t: &Theme,
    key: &str,
    (label, done): (&str, &str),
    copied: bool,
    ink: Color,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    let (base, _) = plain_button(
        t,
        key.into(),
        label.into(),
        Look::Plain,
        t.control_small,
        press,
    );
    let style = t.font(t.control_text, 500.0);
    let room = css(wide(label, style)).max(css(wide(done, style))) + 20.0;
    let shown = |sign, content| {
        row()
            .w(room)
            .gap(6.0)
            .items_center()
            .child(icon(sign, 14.0).color(ink))
            .child(text(String::from(content)).font(style).color(ink).nowrap())
    };
    base.px(8.0).child(if copied {
        shown(&icons::TICK, done).justify_center()
    } else {
        shown(&icons::COPY, label)
    })
}

/// `copy_button` without an icon before its words, and its width.
pub fn plain_copy_button(
    t: &Theme,
    key: &str,
    (label, done): (&str, &str),
    copied: bool,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> (El, f32) {
    let style = t.font(t.control_text, 500.0);
    let room = css(wide(label, style)).max(css(wide(done, style)) + 20.0);
    let shown = if copied { "" } else { label };
    let button = small_button(t, key, shown, Look::Plain, press)
        .label(label)
        .w(room + 16.0);
    let done = copied.then(|| {
        row()
            .gap(6.0)
            .items_center()
            .child(icon(&icons::TICK, 14.0).color(t.text))
            .child(words(t, done, t.control_text, 500.0, t.text))
    });
    (button.gap(0.0).children(done), room + 16.0)
}

pub fn key_cap_width(t: &Theme, name: &str) -> f32 {
    (css(wide(name, t.font(11.0, 500.0))) + 8.0).max(20.0)
}

/// A key of the keyboard, as shown next to a command.
pub fn key_cap(t: &Theme, name: &str) -> El {
    cap(t, name, 15.4)
}

/// A key of the keyboard in a line of small text, whose lines are lower.
pub fn small_key_cap(t: &Theme, name: &str) -> El {
    cap(t, name, 44.0 / 3.0)
}

fn cap(t: &Theme, name: &str, line: f32) -> El {
    row()
        .h(20.0)
        .min_w(20.0)
        .px(4.0)
        .pt(css((20.0 - css(line)) / 2.0))
        .justify_center()
        .items_start()
        .radius(t.r_s)
        .fill(t.field)
        .child(
            text(name.to_owned())
                .font(t.lined(11.0, 500.0, css(line)))
                .color(t.text_2)
                .nowrap(),
        )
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

/// A square button of the small size with only an icon.
pub fn small_icon_button(
    t: &Theme,
    key: impl Into<String>,
    sign: &'static Icon,
    name: &str,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    let (base, ink) = plain_button(
        t,
        key.into(),
        name.into(),
        Look::Quiet,
        t.control_small,
        press,
    );
    base.w(t.control_small).child(icon(sign, 14.0).color(ink))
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
    let answer = t.travel(0.5);
    pressable(t, key, name, move |s, tx| change(s, !on, tx))
        .role("switch")
        .animated_changes()
        .frame_motion(answer)
        .checked(on)
        .size(28.0, 17.0)
        .radius(8.5)
        .fill(if on { t.accent } else { t.line_strong })
        .child(
            el().absolute(1.0, 1.0)
                .size(15.0, 15.0)
                .radius(7.5)
                .fill(if on { t.on_accent } else { t.knob })
                .offset(if on { 11.0 } else { 0.0 }, 0.0)
                .offset_motion(answer)
                .frame_motion(answer),
        )
}

/// The check of a calendar, in its color: it fills as its tick grows.
pub fn calendar_check(t: &Theme, color: Color, on: bool) -> El {
    let share = if on { 1.0 } else { 0.0 };
    let tick = icon(&icons::PICKED_COLOR, 10.0)
        .color(Color::WHITE)
        .scale(share)
        .scale_motion(t.grow())
        .opacity(share)
        .opacity_motion(t.fade());
    el().size(14.0, 14.0)
        .center()
        .radius(t.check_radius.min(7.0))
        .animated_changes()
        .fill(color.alpha(share))
        .frame_motion(t.exit())
        .box_shadow(ring_inside(1.5, color))
        .child(tick)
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
    let thumb = || {
        el().key(format!("{key}-thumb"))
            .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
            .radius(r)
            .fill(t.surface)
            .box_shadow(shadow(0.0, 0.0, 1.0, t.line_strong, false))
            .animated_changes()
            .transition(Transition::none())
            .matched(format!("{key}-thumb"))
            .matched_motion(t.travel(0.7))
            .matched_in_place()
    };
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
            .children(on.then(thumb))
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
                // The piece under the chosen word travels from word to word, and under them all.
                part.paint_order(-1)
            } else {
                part
            }
        }))
}

/// How wide `segmented` is.
pub fn segmented_width<V>(t: &Theme, options: &[(V, &str)], at: Option<usize>) -> f32 {
    let parts = options.iter().enumerate().map(|(index, (_, label))| {
        let weight = if at == Some(index) { 500.0 } else { 400.0 };
        css(wide(label, t.font(t.control_text, weight))) + 20.0
    });
    parts.sum::<f32>() + 2.0 * (options.len().max(1) - 1) as f32 + 4.0
}

/// Choices under each other, each with a line that explains it, or none.
pub fn choices<V: Copy + PartialEq + 'static>(
    t: &Theme,
    key: &str,
    width: f32,
    options: &[(V, &str, &str)],
    value: V,
    change: impl Fn(&mut State, V, &mut Tx) + Clone + 'static,
) -> El {
    let style = t.font(t.control_text, 400.0);
    let options = options.iter().enumerate();
    let options = options.map(|(at, &(option, label, hint))| {
        let on = option == value;
        let change = change.clone();
        let mark = el().size(16.0, 16.0).radius(8.0).mt(1.0).center();
        let mark = if on {
            let inside = el().size(8.0, 8.0).radius(4.0).fill(t.on_accent);
            mark.fill(t.accent).child(inside)
        } else {
            mark.fill(t.button)
                .box_shadow(ring_inside(1.0, t.line_strong))
        };
        let line = |content, color| {
            flow(content, style, color, width - 24.0, |line, _| {
                line.selectable(false)
            })
        };
        let lines = col()
            .child(line(label, t.text))
            .children((!hint.is_empty()).then(|| line(hint, t.text_2)));
        pressable(t, format!("{key}-{at}"), label, move |s, tx| {
            change(s, option, tx)
        })
        .role("radio")
        .checked(on)
        .gap(8.0)
        .items_start()
        .radius(t.r_s)
        .child(mark)
        .child(lines)
    });
    col()
        .key(key.to_owned())
        .role("radiogroup")
        .focus_group()
        .gap(8.0)
        .children(options)
}

/// A calendar's color.
pub fn dot(color: Color) -> El {
    el().size(9.0, 9.0).radius(4.5).fill(color)
}

/// The frame of a field. It tells where the caret is, and a wrong value.
pub fn framed(t: &Theme, field: El, focused: bool, wrong: bool) -> El {
    let line = |spread, color, inset| shadow(0.0, 0.0, spread, color, inset);
    let field = field.radius(t.r_m).fill(t.input);
    if wrong {
        field.box_shadow(line(1.5, t.bad, true))
    } else if focused {
        field
            .box_shadow(line(1.0, t.ring, true))
            .box_shadow(line(2.0, t.ring.alpha(t.ring.a * 0.3), false))
            .shadow_outside()
    } else {
        field.box_shadow(line(1.0, t.line_strong, true))
    }
}

/// Something in one color, and in another while the pointer is on the button around it, which needs
/// `hover_group`.
pub fn lit(make: impl Fn(Color) -> El, rest: Color, over: Color) -> El {
    el().child(make(rest).group_opacity(1.0, 0.0))
        .child(make(over).absolute(0.0, 0.0).group_opacity(0.0, 1.0))
}

/// Keeps in mind which field has the caret.
pub fn watched(field: El, key: &str) -> El {
    let own = key.to_owned();
    field.on_focus_change(move |s: &mut State, on, _| {
        if on {
            s.focus = Some(own.clone());
        } else if s.focus.as_ref() == Some(&own) {
            s.focus = None;
        }
    })
}

/// A field for one line of text. The caller says where the text is, with `on_edit`.
pub fn field(t: &Theme, s: &State, key: &str, name: &str, edit: &TextEdit, hint: &str) -> El {
    let field = bare_field(t, key, name, edit, hint, t.control_text)
        .h(t.control)
        .w_full()
        .px(8.0);
    framed(t, watched(field, key), s.has_caret(key), false)
}

/// The colors of a text field. Its frame, if it has one, tells where the caret is.
pub fn inked(t: &Theme, input: El) -> El {
    input
        .color(t.text)
        .caret_color(t.caret.unwrap_or(t.text))
        .caret_style(CaretStyle {
            width: 1.0,
            ..CaretStyle::DEFAULT
        })
        .no_focus_ring()
}

/// A field without a frame.
pub fn bare_field(
    t: &Theme,
    key: impl Into<String>,
    name: &str,
    edit: &TextEdit,
    hint: &str,
    size: f32,
) -> El {
    let style = t.font(size, 400.0);
    // Chromium centers the letters of a field, not a line of text.
    let (ascent, descent) = t.letters(&style);
    let input = text_input(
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
    .placeholder(hint, t.text_2);
    inked(t, input)
}

/// A field for more than one line. It grows with its text.
pub fn text_area(t: &Theme, s: &State, key: &str, name: &str, edit: &TextEdit, hint: &str) -> El {
    let field = text_input(edit, t.font(t.control_text, 400.0))
        .key(key.to_owned())
        .return_inserts_newline(true)
        .label(name)
        .placeholder(hint, t.text_2)
        .w_full()
        .min_h(64.0)
        .px(8.0)
        .py(6.0);
    framed(t, watched(inked(t, field), key), s.has_caret(key), false)
}

/// What is wrong with a field, under it.
pub fn problem(t: &Theme, message: &str, width: f32) -> El {
    let style = t.font(t.control_text, 400.0);
    flow(message, style, t.bad, width, |line, _| line).role("alert")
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

/// The room between a popover and its place, and the one it keeps to the edges of the window.
const GAP: f32 = 6.0;
const EDGE: f32 = 5.0;

/// The point that a card grows from: a part of its own size, and points from there.
#[derive(Clone, Copy)]
pub struct Origin {
    part: (f32, f32),
    plus: (f32, f32),
}

impl Origin {
    /// Of a card under or over the place that it belongs to, or beside it. It grows from the edge that it
    /// shares with that place, and with none from the middle of the place. As `useAnchorPositioning` of Base UI.
    pub fn at(from: [f32; 4], card: [f32; 4], beside: bool, gap: f32) -> Self {
        let line = |at: usize| {
            let (place, own) = ((from[at], from[at + 2]), (card[at], card[at + 2]));
            if (own.0 - place.0).abs() <= 1.0 {
                (0.0, 0.0)
            } else if (own.0 + own.1 - place.0 - place.1).abs() <= 1.0 {
                (1.0, 0.0)
            } else {
                (0.0, (place.0 + place.1 / 2.0 - own.0).clamp(0.0, own.1))
            }
        };
        let side = |at: usize| {
            let (place, own) = ((from[at], from[at + 2]), (card[at], card[at + 2]));
            if own.0 >= place.0 + place.1 - 0.5 {
                (0.0, -gap)
            } else if own.0 + own.1 <= place.0 + 0.5 {
                (1.0, gap)
            } else {
                (0.0, place.0 + place.1 / 2.0 - own.0)
            }
        };
        let (x, y) = if beside {
            (side(0), line(1))
        } else {
            (line(0), side(1))
        };
        Self {
            part: (x.0, y.0),
            plus: (x.1, y.1),
        }
    }

    /// The same point for what holds the card and is as large as the window. Rune moves what is taken away
    /// by itself, not what that holds, so there it is the ground that moves.
    pub fn in_window(self, card: [f32; 4], window: (f32, f32)) -> Self {
        let part = |at: f32, long: f32, part: f32, plus: f32, all: f32| {
            (long.mul_add(part, at) + plus) / all
        };
        let ((x, y), (right, down)) = (self.part, self.plus);
        Self {
            part: (
                part(card[0], card[2], x, right, window.0),
                part(card[1], card[3], y, down, window.1),
            ),
            plus: (0.0, 0.0),
        }
    }
}

/// How an overlay comes forward from where it belongs, and leaves faster than it came.
pub fn appearing(t: &Theme, card: El, origin: Origin) -> El {
    let less = (1.0 - t.from) * t.pace;
    let (part, plus) = (origin.part, origin.plus);
    let small = Transition::scale_anchor(1.0 - less, Vec2::new(part.0, part.1));
    let away = Transition::offset(plus.0 * less, plus.1.mul_add(less, t.rise * t.pace));
    card.instant_changes()
        .transition(small.combined(away).combined(Transition::opacity()))
        .transition_motion(t.enter(), t.leave())
        .transition_opacity_motion(t.fade(), t.exit())
}

/// A card at a place in the window, which a press outside or Escape closes.
pub fn popover(
    t: &Theme,
    s: &State,
    key: &str,
    name: &str,
    at: [f32; 4],
    side: Side,
    align: Align,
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
        .anchored_rect_fit(at, side, align, GAP);
    let left = match align {
        Align::End => at[0] + at[2] - width,
        _ => at[0],
    };
    let left = left.min(s.window.0 - EDGE - width).max(EDGE);
    // How high it is does not matter under its place.
    let own = [left, at[1] + at[3] + GAP, width, 0.0];
    appearing(t, body, Origin::at(at, own, false, GAP))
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
    /// The room at the left and the right, over the content and under it.
    pub padding: (f32, f32, f32),
    /// It stands over a form that it asks about: the window under that is dimmed already.
    pub within: bool,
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
            padding: (16.0, 16.0, 16.0),
            within: false,
        }
    }
}

/// The dimmed window and a dialog over it. They come and go each in its own way, and Rune moves only what
/// is taken away by itself, not what that holds.
pub fn dialog(
    t: &Theme,
    s: &State,
    sheet: Sheet,
    content: impl IntoIterator<Item = El>,
    close: impl Fn(&mut State, &mut Tx) + Clone + 'static,
) -> Vec<El> {
    let size = s.window;
    let (side, over, under) = sheet.padding;
    let width = sheet.width.min(size.0 - 32.0);
    let mut body = col().gap(16.0).px(side).pt(over).pb(under);
    if sheet.titled {
        let style = TextStyle {
            line_height: 20.0,
            ..t.display(14.0)
        };
        let lines = |content, style, color| {
            let inside = width - 2.0 * side;
            flow(content, style, color, inside, |line, _| {
                line.selectable(false)
            })
        };
        let title = lines(sheet.title, style, t.text).role("heading");
        let mut heading = col().gap(4.0).child(title);
        if !sheet.about.is_empty() {
            let style = t.font(t.control_text, 400.0);
            heading = heading.child(lines(sheet.about, style, t.text_2));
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
        .w(width)
        .max_h(size.1 - 32.0 - top)
        .scroll(ScrollSpec::default())
        .modal_tx(!sheet.keeps, close)
        .on_escape(escape);
    let around = col().key(format!("{}-place", sheet.key)).items_center();
    // It grows from its middle, so what holds it is as high as it is, or has the same middle.
    let whole = Some(0.0);
    let height = s.dialogs.iter().find(|(key, _)| key == sheet.key);
    let place = match height {
        _ if sheet.place == Place::Top => around.pin(whole, Some(top), whole, None),
        // On a whole pixel, as Chromium places the letters in it.
        Some((_, height)) => around.pin(whole, Some(pixel((size.1 - height) / 2.0)), whole, None),
        None => around.pin(whole, whole, whole, whole).justify_center(),
    };
    let own = sheet.key.to_owned();
    let body = body.on_layout_tx(move |s: &mut State, [_, _, _, height], tx| {
        let known = s.dialogs.iter().position(|(key, _)| *key == own);
        match known {
            Some(at) if s.dialogs[at].1 == height => tx.live_only(),
            Some(at) => s.dialogs[at].1 = height,
            None => s.dialogs.push((own.clone(), height)),
        }
    });
    let fade = t.fade();
    let dim = el()
        .key(format!("{}-dim", sheet.key))
        .pin(whole, whole, whole, whole)
        .fill(t.scrim)
        .backdrop_blur(t.scrim_blur)
        .transition(Transition::opacity())
        .transition_motion(fade, fade);
    let origin = Origin {
        part: (0.5, 0.5),
        plus: (0.0, 0.0),
    };
    let place = appearing(t, place.child(body), origin);
    let dim = (!sheet.within).then_some(dim);
    dim.into_iter().chain([place]).collect()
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
