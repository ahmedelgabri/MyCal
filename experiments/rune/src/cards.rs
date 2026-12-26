//! How an event looks: a card in the hours of its day, a bar over whole days, or a line in the month.

use chrono::{NaiveDate, NaiveDateTime};
use rune::tok::TextStyle;
use rune::{Color, Cursor, El, Pixels, PointerEvent, Shadow, col, el, icon, row, text};

use crate::dates;
use crate::grid::Entry;
use crate::icons;
use crate::kit::{cut_text, from_here, shadowed};
use crate::model::{Event, Kind, Location, Reply, only_guest_declined};
use crate::more::More;
use crate::state::State;
use crate::theme::{Theme, channels, mix, parse};

/// The width of the stripe that each further copy of an event has on a bar or a line.
const COPY_STRIPE: f32 = 3.0;

/// Slanted stripes from `from` to `period` points of each period, in pixels of a Retina screen.
pub fn stripes(
    (width, height): (f32, f32),
    color: Color,
    (from, period): (f32, f32),
    rising: bool,
) -> Pixels {
    let (columns, rows) = ((width * 2.0).round() as u32, (height * 2.0).round() as u32);
    let ink = channels(color).map(|c| (c * 255.0).round() as u8);
    let mut picture = Vec::with_capacity((columns * rows * 4) as usize);
    for y in 0..rows {
        let down = (if rising { rows - 1 - y } else { y } as f32 + 0.5) / 2.0;
        for x in 0..columns {
            let along = ((x as f32 + 0.5) / 2.0 + down) / std::f32::consts::SQRT_2;
            picture.extend(if along.rem_euclid(period) >= from {
                ink
            } else {
                [0; 4]
            });
        }
    }
    Pixels::from_rgba(columns, rows, picture)
}

/// The ground of a card and the color of its text, before the looks of an answer or a kind.
struct Ink {
    color: Color,
    ground: Color,
    /// The ground under the pointer, and under a press. Without a fill of its own a card keeps its ground.
    touched: Option<(Color, Color)>,
    title: Color,
    time: Color,
    bar: Color,
}

pub fn own_color(s: &State, event: &Event) -> Color {
    parse(
        event
            .color
            .as_deref()
            .unwrap_or_else(|| s.sources.color_of(&event.source_id)),
    )
}

fn ink(s: &State, t: &Theme, entry: &Entry, event: &Event, solid: bool) -> Ink {
    let color = t.drawable(if entry.under.is_empty() {
        entry.color
    } else {
        own_color(s, event)
    });
    let base = t.event_ground(color);
    let text = t.event_ink(color);
    let faint = entry.past && solid;
    let hollow = !event.busy || matches!(event.response, Some(Reply::Pending | Reply::Declined));
    let ground = if hollow {
        t.grid
    } else {
        mix(base, color, if faint { 0.1 } else { 0.3 })
    };
    let bar = if event.response == Some(Reply::Declined) {
        0.5
    } else if entry.past {
        0.45
    } else {
        1.0
    };
    Ink {
        color,
        ground,
        touched: (!hollow && !faint).then(|| (mix(base, color, 0.35), mix(base, color, 0.4))),
        title: text.alpha(text.a * if faint { 0.74 } else { 1.0 }),
        time: text.alpha(text.a * if faint { 0.74 } else { 0.8 }),
        bar: color.alpha(bar),
    }
}

const FADED: f32 = 0.55;

/// CSS fades a card as one picture. Rune fades every shape by itself, so the ground of the card would
/// show through what lies on it. This is the color that then looks the same.
fn on_faded(t: &Theme, color: Color, ground: Color) -> Color {
    let ([r, g, b, a], ground, behind) = (channels(color), channels(ground), channels(t.grid));
    let [r, g, b, _] = std::array::from_fn(|i| {
        let flat = ([r, g, b, 1.0][i] * a + ground[i] * (1.0 - a)).min(1.0);
        (((flat + (1.0 - FADED) * (behind[i] - ground[i])).clamp(0.0, 1.0)) * 255.0).round() as u32
    });
    Color::srgb(r << 16 | g << 8 | b)
}

const fn ring(width: f32, color: Color, inset: bool) -> Shadow {
    Shadow {
        x: 0.0,
        y: 0.0,
        blur: 0.0,
        spread: width,
        color,
        inset,
    }
}

/// The stripes at the left of an event on more than one calendar. As in MyCal, the stripe of the last
/// calendar lies over the ones before it.
fn striped_with(card: El, copies: &[Color]) -> El {
    let stripe = |(at, color): (usize, &Color)| Shadow {
        x: (at + 1) as f32 * COPY_STRIPE,
        ..ring(0.0, *color, true)
    };
    copies
        .iter()
        .enumerate()
        .map(stripe)
        .fold(card, El::box_shadow)
}

/// The bar at the left edge, in the color of the calendar.
fn side_bar(t: &Theme, color: Color, height: f32) -> Option<El> {
    (t.bar > 0.0).then(|| {
        el().absolute(3.0, 4.0)
            .size(t.bar, (height - 8.0).max(0.0))
            .radius(t.bar_radius)
            .fill(color)
    })
}

/// The dot in the corner: something to answer, or a block that MyCal does not update now.
fn mark(event: &Event, color: Color) -> Option<Color> {
    let stopped =
        event.block_stopped.is_some() || event.blocks.iter().any(|block| block.stopped.is_some());
    if stopped {
        Some(Color::srgb(0xf6bf26))
    } else {
        (event.response == Some(Reply::Pending)).then_some(color)
    }
}

/// The ground, the ring and the bar of an event: what its answer and its kind change.
fn dressed(
    t: &Theme,
    event: &Event,
    ink: &Ink,
    (width, height): (f32, f32),
    apart: bool,
    copies: &[Color],
    open: bool,
) -> El {
    let r = t.event_radius;
    let mut card = el().size(width, height).radius(r).shadow_outside();
    let striped = |stripes: Pixels| {
        el().absolute(0.0, 0.0)
            .size(width, height)
            .clip_rounded(r)
            .child(el().size(width, height).pixels(&stripes))
    };
    // Rune leaves the shadow out from under a ground that is not solid. Under a solid one it stays, and
    // shows once a past event is faded.
    let solid = |ground: Color| ground.alpha(if open { 0.999 } else { ground.a });
    card = card.fill(solid(ink.ground));
    if let Some((hover, press)) = ink.touched {
        card = card.hover_fill(solid(hover)).press_fill(solid(press));
    }
    let declined = event.response == Some(Reply::Declined);
    if declined {
        card = card
            .border(1.0, ink.color.alpha(0.55))
            .border_dash(3.0, 3.0);
    }
    if open {
        card = shadowed(
            card,
            vec![
                ring(1.5, ink.color, false),
                Shadow {
                    y: 6.0,
                    blur: 16.0,
                    ..ring(-6.0, ink.color.alpha(0.6), false)
                },
            ],
        );
    } else if !copies.is_empty() {
        card = striped_with(card, copies);
    } else if event.response == Some(Reply::Pending) {
        card = card
            .box_shadow(ring(1.5, t.grid, false))
            .box_shadow(ring(1.5, ink.color, true));
    } else if !declined {
        if apart || !event.busy {
            card = card.box_shadow(ring(1.5, t.grid, false));
        }
        if !event.busy {
            card = card.box_shadow(ring(1.0, mix(t.grid, ink.color, 0.45), true));
        }
    }
    if event.response == Some(Reply::Maybe) {
        card = card.child(striped(stripes(
            (width, height),
            ink.color.alpha(0.22),
            (4.0, 8.0),
            true,
        )));
    }
    if event.block_of.is_some() {
        card = card.child(striped(stripes(
            (width, height),
            ink.color.alpha(0.14),
            (5.0, 10.0),
            false,
        )));
    }
    card = card.children(side_bar(t, ink.bar, height));
    if let Some(color) = mark(event, ink.color) {
        card = card.child(
            el().absolute(width - 12.0, 5.0)
                .size(7.0, 7.0)
                .radius(3.5)
                .fill(color),
        );
    }
    if event.pending {
        card.saturate(0.35)
    } else {
        card
    }
}

/// How the title of an event fills its room.
#[derive(Clone, Copy)]
enum Room {
    /// One line that is cut off where the card ends.
    Cut,
    /// One line of this width, with "…" where it stops.
    Line(f32),
    /// As many lines of this width.
    Lines(f32, usize),
}

/// The words that show in `lines` lines. Chromium keeps the words of the last line where they are
/// and puts "…" after them; Rune would fill that line with letters of the next word.
fn clamped(words: &str, style: TextStyle, width: f32, indent: f32, lines: usize) -> String {
    use rune::text::{RichLayoutOptions, measure, measure_lines_with};
    let broken = |words: &str, width| {
        measure_lines_with(
            words,
            style,
            Some(width),
            RichLayoutOptions::new().wrap_anywhere(),
        )
    };
    let mut ranges: Vec<_> = broken(words, width - indent)
        .into_iter()
        .map(|(range, _)| range)
        .collect();
    if let (true, Some(second)) = (indent > 0.0, ranges.get(1).map(|range| range.start)) {
        ranges.truncate(1);
        ranges.extend(
            broken(&words[second..], width)
                .into_iter()
                .map(|(range, _)| range.start + second..range.end + second),
        );
    }
    if ranges.len() <= lines {
        return words.into();
    }
    let last = ranges[lines - 1].clone();
    let room = if lines == 1 { width - indent } else { width };
    let mut kept = words[last.clone()].trim_end().to_string();
    while !kept.is_empty() && measure(&format!("{kept}…"), &[], style, None).0 > room {
        kept.pop();
    }
    format!("{}{kept}…", &words[..last.start])
}

/// The title of an event, with the signs before it: the only other guest said no, or the kind of
/// time it is.
fn title(t: &Theme, event: &Event, style: TextStyle, color: Color, room: Room) -> El {
    let (ascent, descent) = t.letters(&style);
    let top =
        ((style.line_height - ascent - descent) / 2.0 * 2.0).floor() / 2.0 + ascent + 1.0 - 11.0;
    let refused = only_guest_declined(event).then_some((&icons::DECLINED, t.now));
    let kind = event.kind.map(|kind| {
        (
            if kind == Kind::OutOfOffice {
                &icons::AWAY
            } else {
                &icons::FOCUS
            },
            color,
        )
    });
    let signs: Vec<_> = refused.into_iter().chain(kind).collect();
    let indent = signs.len() as f32 * 15.0;
    let declined = event.response == Some(Reply::Declined);
    let struck = |words: El, shown: &str| {
        if declined {
            words.strike(0, shown.len(), None)
        } else {
            words
        }
    };
    let shown = match room {
        Room::Lines(width, lines) if lines < usize::MAX => {
            clamped(&event.title, style, width, indent, lines)
        }
        _ => event.title.clone(),
    };
    let words = || {
        struck(
            text(shown.clone())
                .font(style)
                .color(color)
                .text_indent(indent),
            &shown,
        )
    };
    let words = match room {
        Room::Cut => words().nowrap(),
        Room::Line(width) => cut_text(&shown, style, color, width - indent, struck).ml(indent),
        Room::Lines(width, _) => words().w(width).wrap_anywhere(),
    };
    if signs.is_empty() {
        return words;
    }
    let signs = signs.into_iter().enumerate().map(|(at, (sign, color))| {
        icon(sign, 11.0)
            .color(color)
            .absolute(at as f32 * 15.0, top)
    });
    el().child(words).children(signs)
}

pub fn timed(
    s: &State,
    t: &Theme,
    entry: &Entry,
    event: &Event,
    (width, height): (f32, f32),
    tight: bool,
) -> El {
    let ink = ink(s, t, entry, event, true);
    let use_24_hour = s.prefs.settings.use_24_hour;
    let (start, end) = (
        dates::time(entry.start, use_24_hour),
        dates::time(entry.end, use_24_hour),
    );
    let card = dressed(t, event, &ink, (width, height), true, &[], s.is_open(event));
    // The room inside the padding decides how much of the text shows.
    let (room, tall) = (width - t.lead - 1.0, height - 2.0);
    let wide = room >= 86.0;
    let inner = (room - 8.0).max(0.0);
    let body = if height < 34.0 {
        let line = row()
            .absolute(t.lead + 3.0, -1.0)
            .size(inner, height)
            .gap(4.0)
            .items_center()
            .child(title(
                t,
                event,
                t.lined(11.0, 600.0, 12.0),
                ink.title,
                Room::Cut,
            ));
        let line = if wide {
            line.child(
                text(start)
                    .font(t.numeric(t.lined(11.0, 400.0, 12.0)))
                    .color(ink.time),
            )
        } else {
            line
        };
        // Words without room end at the edge of the card.
        el().absolute(1.0, 1.0)
            .size(width - 2.0, tall)
            .clip_x()
            .clip_y()
            .child(line)
    } else {
        let lines = if tall < 44.0 {
            1
        } else if tall < 60.0 {
            2
        } else {
            usize::MAX
        };
        let (style, pad) = if tight {
            (t.lined(11.0, 600.0, 13.2), 2.0)
        } else {
            (t.lined(12.0, 600.0, 14.4), 4.0)
        };
        let inner = (room - 2.0 * pad).max(0.0);
        let name = title(t, event, style, ink.title, Room::Lines(inner, lines));
        let time = if wide {
            format!("{start} – {end}")
        } else {
            start
        };
        let time = text(time)
            .font(t.numeric(t.lined(11.0, 400.0, 14.3)))
            .color(ink.time)
            .truncate()
            .max_w(inner);
        let mut body = col()
            .absolute(t.lead + pad, 1.0)
            .w(inner)
            .pt(3.0)
            .items_start()
            .child(name)
            .child(time);
        if tall >= 44.0 && !entry.under.is_empty() && event.key() == s.grid.event(entry).key() {
            let colors = entry
                .under
                .iter()
                .map(|at| &s.grid.events[*at])
                .map(|copy| {
                    el().size(7.0, 7.0)
                        .radius(2.0)
                        .fill(t.drawable(own_color(s, copy)))
                });
            body = body.child(row().mt(3.0).px(0.0).gap(3.0).children(colors));
        }
        body
    };
    let calendar = s.sources.title_of(&event.source_id);
    card.child(body)
        .cursor(Cursor::Pointer)
        .role("button")
        .label(format!(
            "{}, {}, {calendar}",
            event.title,
            dates::time(entry.start, use_24_hour)
        ))
}

/// Lets the user open an event that is drawn at this place, or its menu.
pub fn live(s: &State, card: El, event: &Event, place: impl std::fmt::Display) -> El {
    let (own, menu) = (event.occurrence(), event.occurrence());
    let key = format!("event-{place}-{own}");
    // The event with its details open is over the others.
    let card = card.paint_order(i16::from(s.is_open(event)));
    let card = if s.is_wanted(event) {
        card.on_layout_tx(State::found)
    } else {
        card
    };
    card.key(key.as_str())
        .on_press(from_here(key, move |s, at, point, tx| {
            s.press_event(&own, at, point, tx)
        }))
        .on_secondary_press(move |s: &mut State, at, tx| {
            s.close_details(tx);
            if let Some(event) = s.event(&menu) {
                s.open_menu_here(s.event_menu(event), (at.x, at.y));
            }
        })
}

/// Lets the user add an event in time that has none. `slot` says which time is at this height.
pub fn free(cell: El, slot: impl Fn(f32) -> (NaiveDateTime, bool) + 'static) -> El {
    cell.on_secondary_press_local(move |s: &mut State, at: PointerEvent, tx| {
        s.close_details(tx);
        let (start, all_day) = slot(at.y);
        s.open_menu_here(
            State::empty_menu(start, all_day),
            (at.window_x, at.window_y),
        );
    })
}

/// How high a bar is with the room under it. Chromium drops a part of a pixel.
pub const fn bar_line(tight: bool) -> f32 {
    if tight { 17.0 } else { 22.984_375 }
}

/// An event over whole days. `starts` and `ends` say whether its first and its last day are among them.
pub fn bar(
    s: &State,
    t: &Theme,
    entry: &Entry,
    width: f32,
    tight: bool,
    (starts, ends): (bool, bool),
) -> El {
    let event = s.grid.event(entry);
    let mut ink = ink(s, t, entry, event, false);
    let mut sign = t.text_2;
    if entry.past && event.working_location.is_none() {
        sign = on_faded(t, sign, ink.ground);
        ink.title = on_faded(t, ink.title, ink.ground);
        ink.bar = on_faded(t, ink.bar, ink.ground);
    }
    // The height, the room before the words and after them, and the size of the text.
    let (height, pad, size, line) = if tight {
        (16.0, 2.0, 11.0, 12.0)
    } else {
        (22.0, 4.0, 12.0, 16.0)
    };
    let copies = copies(s, entry);
    let mut left = if copies.is_empty() {
        t.lead
    } else {
        copies.len() as f32 * COPY_STRIPE
    };
    let mut right = 1.0;
    let mut card = if event.working_location.is_some() {
        el().size(width, height)
            .children(side_bar(t, ink.bar, height))
    } else {
        dressed(
            t,
            event,
            &ink,
            (width, height),
            false,
            &copies,
            s.is_open(event),
        )
    };
    if !tight {
        // An arrow where the event goes on in the week before or after.
        let arrow = |shape, x| {
            icon(shape, 12.0)
                .color(sign)
                .absolute(x - 6.0, height / 2.0 - 6.0)
        };
        if !starts {
            card = card.child(arrow(&icons::EARLIER, left + 8.0));
            left += 12.0;
        }
        if !ends {
            card = card.child(arrow(&icons::LATER, width - 8.0));
            right = 12.0;
        }
    }
    let use_24_hour = s.prefs.settings.use_24_hour;
    let style = t.lined(size, 600.0, line);
    let end = if mark(event, ink.color).is_some() {
        12.0
    } else {
        pad
    };
    let room = width - left - right;
    let words = row()
        .absolute(left, (height - line) / 2.0)
        .w(room)
        .items_start();
    let words = if let Some(place) = &event.working_location {
        let sign = if *place == Location::Home {
            &icons::AT_HOME
        } else {
            &icons::AT_OFFICE
        };
        let sign = icon(sign, 12.0)
            .color(t.text_2)
            .ml(2.0)
            .mr(4.0)
            .mt((line - 12.0) / 2.0);
        words
            .child(sign)
            .child(title(t, event, style, t.text_2, Room::Line(room - 18.0)))
    } else if starts && entry.days.is_some() && !event.all_day {
        let said = format!("{}, {}", event.title, dates::time(entry.start, use_24_hour));
        words.child(cut_text(&said, style, ink.title, room - pad - end, |piece, _| piece).ml(pad))
    } else {
        // An event of the month that goes over midnight says when it starts.
        let time = entry
            .days
            .is_none()
            .then(|| dates::time(entry.start, use_24_hour));
        let plain = t.lined(size, 400.0, line);
        let taken = time
            .as_ref()
            .map_or(0.0, |time| rune::text::measure(time, &[], plain, None).0);
        let time = time.map(|time| text(time).font(plain).color(ink.title));
        words.children(time).child(
            title(
                t,
                event,
                style,
                ink.title,
                Room::Line(room - taken - pad - end),
            )
            .ml(pad),
        )
    };
    let card = card
        .child(words)
        .cursor(Cursor::Pointer)
        .role("button")
        .label(format!("{}, all day", event.title));
    if entry.past {
        card.opacity(FADED)
    } else {
        card
    }
}

fn copies(s: &State, entry: &Entry) -> Vec<Color> {
    entry
        .under
        .iter()
        .map(|at| own_color(s, &s.grid.events[*at]))
        .collect()
}

/// An event of the month that takes a part of one day: a dot in its color, the time and the title.
pub fn line(s: &State, t: &Theme, entry: &Entry, width: f32, tight: bool) -> El {
    let event = s.grid.event(entry);
    let color = t.drawable(entry.color);
    let copies = copies(s, entry);
    let left = if copies.is_empty() {
        5.0
    } else {
        copies.len() as f32 * COPY_STRIPE
    };
    let (size, height) = if tight { (11.0, 12.0) } else { (12.0, 16.0) };
    let faint = entry.past || event.response == Some(Reply::Declined);
    let dot = el().absolute(left, 6.5).size(7.0, 7.0).radius(3.5);
    let dot = if event.busy {
        dot.fill(color)
    } else {
        dot.box_shadow(ring(1.5, color, true))
    };
    let (time, numbers) = (
        dates::time(entry.start, s.prefs.settings.use_24_hour),
        t.numeric(t.lined(size, 400.0, height)),
    );
    let taken = rune::text::measure(&time, &[], numbers, None).0;
    let time = text(time).font(numbers).color(t.text_3);
    let mark = mark(event, color);
    let room = width - left - 12.0 - if mark.is_some() { 17.0 } else { 5.0 };
    let ink = if entry.past { t.text_2 } else { t.text };
    let words = row()
        .absolute(left + 12.0, (20.0 - height) / 2.0)
        .w(room)
        .gap(5.0)
        .items_start()
        .child(time)
        .child(title(
            t,
            event,
            t.lined(size, 500.0, height),
            ink,
            Room::Line(room - taken - 5.0),
        ));
    let card = striped_with(el().size(width, 20.0).radius(t.event_radius), &copies);
    let mut card = if s.is_open(event) {
        card.fill(t.selected)
    } else {
        card.hover(t.hover)
    };
    card = card
        .child(if faint { dot.opacity(0.45) } else { dot })
        .child(words);
    if let Some(color) = mark {
        card = card.child(
            el().absolute(width - 12.0, 5.0)
                .size(7.0, 7.0)
                .radius(3.5)
                .fill(color),
        );
    }
    card = card
        .cursor(Cursor::Pointer)
        .role("button")
        .label(event.title.clone());
    if event.pending {
        card.saturate(0.35)
    } else {
        card
    }
}

/// How high the link under the events of a day with more is.
pub const fn more_height(tight: bool) -> f32 {
    if tight { 18.0 } else { 24.0 }
}

/// The link under the events of a day that has more, for a day `width` points wide. The list of the day
/// opens from the corner of its cell, which is this far left of the link and over it.
pub fn more(
    t: &Theme,
    count: usize,
    width: f32,
    tight: bool,
    (day, left, over): (NaiveDate, f32, f32),
) -> El {
    let words = |size, line| {
        text(format!("{count} more"))
            .font(t.lined(size, 400.0, line))
            .color(t.text_2)
    };
    let link = if tight {
        el().size(width - 2.0, 18.0)
            .border(1.0, t.now)
            .child(words(11.0, 12.0).absolute(8.0, 3.0))
            .ml(1.0)
    } else {
        row()
            .h(24.0)
            .pl(10.0)
            .pr(10.0)
            .pt(4.0)
            .items_start()
            .child(words(12.0, 16.0))
            .ml(2.0)
    };
    let key = format!("more-{day}");
    let open = from_here(key.clone(), move |s, [x, y, ..], _, _| {
        s.more = Some(More::new(day, (x - left, y - over)));
    });
    el().key(key).child(
        link.radius(4.0)
            .hover(t.hover)
            .on_press(open)
            .cursor(Cursor::Pointer)
            .role("button"),
    )
}
