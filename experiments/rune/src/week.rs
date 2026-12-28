//! The calendar with hours: one scroll area with every day, its header and hour labels held in place.

use rune::tok::TextStyle;
use rune::{Color, Current, Cursor, Curve, Easing, El, Pixels, col, el, icon, memo, row, text};

use chrono::{NaiveDate, Timelike};

use crate::cards::{self, Frame, Pose, Shape};
use crate::dates;
use crate::grid::{self, Entry};
use crate::icons;
use crate::kit::{from_here, lit, pressable};
use crate::language;
use crate::layout::{self, Placement, Span};
use crate::moving::{Slot, Time};
use crate::prefs::LOCAL_ZONE;
use crate::rows::{self, Bar, Rows};
use crate::state::State;
use crate::theme::{Theme, pixel};

pub const KEY: &str = "calendar";
/// The names of the days, with the line under them.
const HEAD: f32 = 45.0;
/// The room above midnight, for the top half of its label.
const ABOVE: f32 = 8.0;
/// The title and time of an event: one drawn over another starts under these.
const EVENT_HEADER: f32 = 40.0;
/// How far each card of a stack of copies stands in from the card under it.
const STACK_STEP: f32 = 9.0;
const ALONE: Placement = Placement {
    depth: 0,
    column: 0,
    columns: 1,
};
const ZONE: f32 = 34.0;
const ZONE_GAP: f32 = 10.0;

/// The measures of the calendar at its size and settings.
#[derive(Clone, Copy, PartialEq)]
pub struct Measures {
    pub axis: f32,
    /// The column that the places of the others are counted from.
    anchor: i32,
    /// Where column 0 is in the scrolled content, from the end of the axis.
    start: f32,
    pub day: f32,
    pub hour: f32,
    /// The height of the header with the all-day row and its lines.
    pub head: f32,
    names: f32,
    /// The days are so narrow that the text is smaller and stands nearer to the edges.
    tight: bool,
}

impl Measures {
    pub fn of(s: &State) -> Self {
        let width = s.calendar_size().0;
        let zones = grid::zones(&s.prefs.settings, s.narrow()).count() as f32;
        let plus = if can_add_zone(s) { 28.0 } else { 0.0 };
        let axis = 14.0 + plus + zones * ZONE + (zones - 1.0) * ZONE_GAP + 8.0;
        let hour = s.prefs.settings.slot_height * 2.0;
        // A sidebar on its way leaves a part of a point, and MyCal reads the width as a whole number.
        let room = (width - axis).round();
        let day = s.grid.day_width(room);
        // Chromium scrolls by whole pixels of a Retina screen, to where ten days of the exact width end.
        // That leaves the first day in view a little off the edge.
        let ahead = pixel(10.0 * room / s.grid.visible as f32) - 10.0 * day;
        let anchor = s.grid.anchor();
        let edge = anchor as f32 * day;
        let tight = room / s.grid.visible as f32 <= 100.0;
        let names = if s.prefs.settings.secondary_calendar == crate::secondary::Calendar::None {
            HEAD
        } else {
            HEAD + 14.0
        };
        Self {
            axis,
            anchor,
            start: pixel(edge) - edge - ahead,
            day,
            hour,
            names,
            head: names + s.row.now.round() + 1.0,
            tight,
        }
    }

    /// Where a part of a day starts under midnight, and how high it is.
    fn span(&self, span: Span) -> (f32, f32) {
        (
            span.start / 60.0 * self.hour,
            (span.end - span.start) / 60.0 * self.hour,
        )
    }

    /// Midnight in the scrolled content.
    fn midnight(&self) -> f32 {
        self.head + ABOVE
    }

    /// The top of the line of the present time.
    fn now_line(&self, s: &State) -> f32 {
        let hours = s.now.time().num_seconds_from_midnight() as f32 / 3600.0;
        self.midnight() + hours * self.hour - 1.0
    }

    pub fn height(&self) -> f32 {
        self.midnight() + 24.0 * self.hour
    }

    pub fn x(&self, column: i32) -> f32 {
        self.axis + self.start + column as f32 * self.day
    }

    /// The half hour, or the day of the all-day row, under a point of the calendar.
    pub fn slot(&self, s: &State, x: f32, y: f32) -> Option<Slot> {
        if x < self.axis || y < self.names {
            return None;
        }
        let column = ((x + s.scrolled[0] - self.x(0)) / self.day).floor() as i32;
        let day = dates::midnight(s.grid.date(column));
        if y < self.head {
            return Some(Slot {
                at: day,
                all_day: true,
            });
        }
        let halves = ((y + s.scrolled[1] - self.midnight()) / self.hour * 2.0).floor();
        (0.0..48.0).contains(&halves).then(|| Slot {
            at: day + chrono::Duration::minutes(halves as i64 * 30),
            all_day: false,
        })
    }

    /// The scroll position that brings a column to the left edge.
    pub fn scroll_to(&self, column: i32) -> f32 {
        pixel(self.anchor as f32 * self.day) + pixel((column - self.anchor) as f32 * self.day)
    }
}

fn can_add_zone(s: &State) -> bool {
    !s.narrow() && s.prefs.settings.zone_columns.len() < crate::prefs::MAX_ZONE_COLUMNS
}

pub fn view(s: &State, t: &Theme, dark: bool) -> El {
    let (width, height) = s.calendar_size();
    let m = Measures::of(s);
    let version = (
        s.grid.revision,
        dark,
        m.day.to_bits(),
        m.hour.to_bits(),
        m.axis.to_bits(),
        s.grid.columns(),
        s.marked(),
        s.drag_marks(),
    );
    let total = m.x(s.grid.total());
    let days = el()
        .absolute(0.0, 0.0)
        .size(total, m.height())
        .offset(s.slide.now, 0.0)
        .children(s.grid.columns().map(|column| {
            let version = (
                s.grid.revision,
                dark,
                m.day.to_bits(),
                m.hour.to_bits(),
                m.head.to_bits(),
                s.marked(),
                s.drag_marks(),
            );
            memo(format!("day-{column}"), version, || {
                day_column(s, t, &m, column)
            })
            .absolute(m.x(column), m.midnight())
            // The ring and the shadow of the open event go over the days beside it.
            .paint_order(i16::from(s.has_open(s.grid.date(column))))
        }));
    let content = el()
        .size(total, m.height())
        // The line at the left of the days: the shade of the hours outside work lies over it.
        .child(
            row().absolute(0.0, 0.0).size(total, m.height()).child(
                el().sticky_left(m.axis)
                    .size(1.0, m.height())
                    .ml(m.axis)
                    .fill(t.line),
            ),
        )
        .child(days)
        // As in MyCal, the line of the present time ends with the days that are drawn around today.
        .children(
            s.grid
                .draws(s.now.date())
                .then(|| now_line(s, t, &m).key("now-line").offset(s.slide.now, 0.0)),
        )
        .child(
            col()
                .size(total, m.height())
                .child(
                    memo("calendar-head", (version.clone(), m.head.to_bits()), || {
                        head(s, t, &m, total)
                    })
                    .sticky_top(0.0)
                    .offset(s.slide.now, 0.0),
                )
                .child(
                    el().sticky_left(0.0)
                        .size(m.axis, m.height() - m.head)
                        .child(memo(
                            "calendar-hours",
                            (dark, m.hour.to_bits(), m.axis.to_bits(), s.grid.revision),
                            || hours(s, t, &m),
                        ))
                        .child(now_time(s, t, &m)),
                ),
        );
    let area = el()
        .key(KEY)
        .size(width, height)
        .scroll_xy()
        .role("grid")
        .label(label(s))
        .on_scroll_offset_state(crate::scrolled)
        .child(content);
    el().size(width, height)
        .child(area)
        .child(corner(s, t, &m).key("calendar-corner").absolute(0.0, 0.0))
}

/// Where the dates and the hours meet: the names of the time zones. It never moves, so it lies over the
/// scroll area.
fn corner(s: &State, t: &Theme, m: &Measures) -> El {
    el().size(m.axis, m.head)
        .fill(t.grid)
        .child(zone_names(s, t, m))
        .child(all_day_toggle(s, t, m))
        .children(
            [m.names - 1.0, m.head - 1.0]
                .map(|y| el().absolute(0.0, y).size(m.axis, 1.0).fill(t.line)),
        )
        .child(
            el().absolute(m.axis, 0.0)
                .size(1.0, m.names - 1.0)
                .fill(t.line),
        )
        .child(
            el().absolute(m.axis, m.names)
                .size(1.0, m.head - m.names - 1.0)
                .fill(t.line),
        )
}

fn label(s: &State) -> String {
    let (first, after) = s.grid.in_view();
    format!(
        "{} – {}",
        first.format("%b %-d"),
        dates::add(after, -1).format("%b %-d, %Y")
    )
}

/// The dates over the days, and the events that last all day.
fn head(s: &State, t: &Theme, m: &Measures, total: f32) -> El {
    let lines =
        [m.names - 1.0, m.head - 1.0].map(|y| el().absolute(0.0, y).size(total, 1.0).fill(t.line));
    let days = s.grid.columns().map(|column| {
        let day = s.grid.date(column);
        let today = day == s.now.date();
        let cell = el()
            .key(format!("head-{column}"))
            .absolute(m.x(column), 0.0)
            .size(m.day, m.head - 1.0);
        // The names of narrow days stand without lines between them.
        let line = if m.tight { 0.0 } else { 1.0 };
        let cell = cell
            .child(el().size(line, m.names - 1.0).fill(t.line))
            .child(day_name(s, t, day, m.day - line).absolute(line, 0.0))
            .children(s.prefs.settings.secondary(day).map(|date| {
                let label = if s.grid.view == grid::View::Day {
                    date.full
                } else {
                    date.day
                };
                row()
                    .key("secondary")
                    .absolute(line, 38.0)
                    .w(m.day - line)
                    .justify_center()
                    .child(s.prefs.settings.secondary_label(t, label))
            }));
        let row = cards::free(el())
            .absolute(0.0, m.names)
            .size(m.day, m.head - m.names - 1.0)
            .child(el().size(1.0, m.head - m.names - 1.0).fill(t.line));
        cell.child(if today { row.fill(t.today_wash()) } else { row })
    });
    el().size(total, m.head)
        .clip_y()
        .fill(t.grid)
        .children(lines)
        .children(days)
        .children(marked_days(s, t, m))
        .children(all_day_cards(s, t, m))
}

/// The days of the all-day row that a drag marks.
fn marked_days(s: &State, t: &Theme, m: &Measures) -> Option<El> {
    let (from, to) = s.marked_days()?;
    let (start, end) = (s.grid.column(from), s.grid.column(to));
    let mark = el()
        .absolute(m.x(start) + 1.0, m.names)
        .size(m.x(end) - m.x(start) - 1.0, m.head - m.names - 1.0)
        .fill(t.selected);
    (start < end).then_some(mark)
}

pub fn day_name(s: &State, t: &Theme, day: NaiveDate, width: f32) -> El {
    let today = day == s.now.date();
    let style = if today {
        TextStyle {
            weight: 600.0,
            ..t.display(14.0)
        }
    } else {
        t.display(16.0)
    };
    let (style, top) = t.capped(t.numeric(style), 26.0);
    let number = text(day.format("%-d").to_string())
        .font(style)
        .color(if today { t.on_today() } else { t.text });
    let circle = el().size(26.0, 26.0).radius(13.0).child(
        row()
            .absolute(0.0, top)
            .w(26.0)
            .justify_center()
            .child(number),
    );
    row()
        .size(width, HEAD - 1.0)
        .pt(10.0)
        .pb(8.0)
        .gap(6.0)
        .justify_center()
        .items_center()
        .child(
            text(language::day(day, language::SHORT_WEEKDAY))
                .font(t.lined(11.0, 500.0, 16.5))
                .color(t.text_2),
        )
        .child(if today {
            circle.current(Current::Date).fill(t.today_fill())
        } else {
            circle
        })
}

/// The place of the time zone name that the pointer drags.
struct ZoneAt(usize);

fn zone_names(s: &State, t: &Theme, m: &Measures) -> El {
    let settings = &s.prefs.settings;
    let names = grid::zones(settings, s.narrow()).map(|(index, column)| {
        let name = if column.label.is_empty() {
            let zone = column.zone.parse().ok().or_else(|| dates::local_zone());
            zone.map_or_else(String::new, |zone| dates::zone_label(zone, s.now))
        } else {
            column.label.clone()
        };
        let zone = grid::zone_id(column).replace('_', " ");
        let key = format!("zone-{index}");
        let open = from_here(key.clone(), move |s: &mut State, [x, y, w, h], point, _| {
            // With a key there is no pointer: the menu stands under the name.
            let at = point.unwrap_or((x + w / 2.0, y + h));
            s.open_menu_here(s.zone_menu(index), at);
        });
        pressable(t, key, name.as_str(), open)
            .help(format!(
                "{zone}. Drag to reorder, click to rename or remove."
            ))
            .drag_payload(ZoneAt(index))
            .drag_preview_opacity(1.0)
            .accepts_payload(move |_: &State, from| from.is::<ZoneAt>())
            .on_payload_drop(move |s: &mut State, from, _, _| {
                if let Some(ZoneAt(from)) = from.downcast_ref()
                    && *from != index
                {
                    s.change_settings(|settings| {
                        let column = settings.zone_columns.remove(*from);
                        settings.zone_columns.insert(index, column);
                    });
                }
            })
            .cursor(Cursor::Grab)
            .hover_group()
            .min_w(ZONE)
            .h(17.33)
            .py(2.0)
            .radius(4.0)
            .justify_end()
            .hover(t.hover)
            .child(lit(
                |color| {
                    let style = t.lined(10.0, 400.0, 13.333);
                    text(name.clone()).font(style).color(color)
                },
                t.text_3,
                t.text_2,
            ))
    });
    let names = row()
        .absolute(0.0, 18.0)
        .size(m.axis - 8.0, 18.0)
        .gap(ZONE_GAP)
        .justify_end()
        .items_center()
        .children(names);
    let line = el().child(names);
    if !can_add_zone(s) {
        return line;
    }
    let plus = |color| text("+").font(t.lined(14.0, 400.0, 14.0)).color(color);
    // The picker lies over the button, which keeps the look it has under the pointer.
    let open_now = s.picks_zone();
    let open = from_here("add-zone", |s: &mut State, at, _, _| s.pick_zone(at));
    line.child(
        pressable(t, "add-zone", "Add time zone", open)
            .hover_group()
            .absolute(14.0, 18.0)
            .size(18.0, 18.0)
            .radius(4.0)
            .center()
            .hover(t.hover)
            .fill(if open_now {
                t.hover
            } else {
                Color::TRANSPARENT
            })
            .child(lit(plus, if open_now { t.text } else { t.text_3 }, t.text)),
    )
}

fn all_day_toggle(s: &State, t: &Theme, m: &Measures) -> El {
    let collapsed = s.prefs.settings.all_day_collapsed;
    let name = if collapsed {
        "Expand all-day events"
    } else {
        "Collapse all-day events"
    };
    let turn = if collapsed {
        -std::f32::consts::FRAC_PI_2
    } else {
        0.0
    };
    let sign = lit(
        |ink| icon(&icons::ALL_DAY, 14.0).color(ink),
        t.text_3,
        t.text_2,
    );
    pressable(t, "all-day-toggle", name, |s, _| {
        s.change_settings(|settings| settings.all_day_collapsed ^= true)
    })
    .expanded(!collapsed)
    .absolute(14.0, m.names + 10.0)
    .size(20.0, 20.0)
    .radius(4.0)
    .center()
    .hover(t.hover)
    .hover_group()
    .child(
        sign.animated_changes()
            .rotate(turn)
            .rotate_motion(Curve::tween(t.panel_time(), Easing::EASE)),
    )
}

/// The labels of the hours, for each zone.
fn hours(s: &State, t: &Theme, m: &Measures) -> El {
    let settings = &s.prefs.settings;
    let mut axis = el()
        .size(m.axis, m.height() - m.head)
        .fill(t.grid)
        .a11y_hidden();
    let zones: Vec<_> = grid::zones(settings, s.narrow()).collect();
    for (place, (_, column)) in zones.iter().rev().enumerate() {
        let own = column.zone == LOCAL_ZONE;
        let right = m.axis - 8.0 - place as f32 * (ZONE + ZONE_GAP);
        let color = if own {
            t.text_2
        } else {
            t.text_3.alpha(t.text_3.a * 0.7)
        };
        axis = axis.children(
            grid::hour_labels(column, s.now.date(), settings.use_24_hour)
                .into_iter()
                .enumerate()
                .map(|(hour, label)| {
                    let line = if m.tight { 12.0 } else { 14.667 };
                    let top = ABOVE + hour as f32 * m.hour + 1.0 - line / 2.0;
                    let label = text(label)
                        .font(t.numeric(t.lined(11.0, 400.0, line)))
                        .color(color);
                    row()
                        .absolute(right - ZONE, top)
                        .size(ZONE, line)
                        .justify_end()
                        .child(label)
                }),
        );
    }
    axis
}

/// A picture of the hatch of the hours outside work, for a column this wide: `repeating-linear-gradient(
/// 135deg, transparent 0 6px, color 6px 7px)`. It starts at the top left, so it fits every height.
fn hatch(s: &State, t: &Theme, width: f32, height: f32) -> Pixels {
    let color = t.text;
    let version = u64::from(width.to_bits()) << 32
        | u64::from(height.to_bits()) ^ u64::from(t.dark) << 31 ^ (t.name as u64) << 24;
    let mut kept = s.pictures.hatch.borrow_mut();
    if let Some((_, picture)) = kept.iter().find(|(of, _)| *of == version) {
        return picture.clone();
    }
    let picture = cards::stripes(
        (width, height),
        color.alpha(color.a * t.off_hatch),
        (6.0, 7.0),
        false,
    );
    kept.truncate(3);
    kept.insert(0, (version, picture.clone()));
    picture
}

fn day_column(s: &State, t: &Theme, m: &Measures, column: i32) -> El {
    let day = s.grid.date(column);
    let height = 24.0 * m.hour;
    let mut cell = cards::free(el())
        .size(m.day, height)
        .role("group")
        .label(day.format("%A %-d %B").to_string());
    cell = cell.children((0..24).map(|hour| {
        el().absolute(0.0, hour as f32 * m.hour)
            .size(m.day, 1.0)
            .fill(t.line)
    }));
    if day == s.now.date() {
        cell = cell.child(
            el().absolute(0.0, 0.0)
                .size(m.day, height)
                .fill(t.today_wash()),
        );
    }
    cell = cell.child(el().absolute(0.0, 0.0).size(1.0, height).fill(t.line));
    for (from, to) in grid::off_hours(&s.prefs.settings, day) {
        let mut shade = el()
            .absolute(0.0, from * m.hour)
            .size(m.day, (to - from) * m.hour)
            .clip_soft(0.0)
            .fill(t.off_hours);
        if t.off_hatch > 0.0 {
            // On whole pixels, so that the stripes stay sharp.
            let (left, right) = (pixel(m.x(column)), pixel(m.x(column + 1)));
            let picture = hatch(s, t, right - left, height);
            shade = shade.child(
                el().absolute(left - m.x(column), 0.0)
                    .size(right - left, height)
                    .pixels(&picture),
            );
        }
        cell = cell.child(shade);
    }
    let (left, room) = lane(m);
    let drawn = s.drawn_time().filter(|time| !time.all_day);
    let drawn = drawn.and_then(|time| Some((time, layout::on_day(time.start, time.end, day)?)));
    let new = drawn.map(|(time, span)| {
        let (top, height) = m.span(span);
        let mark = el().absolute(0.0, top).size(m.day, height).fill(t.selected);
        let card = cards::fresh(s, t, time, (room, height - 1.0), m.tight);
        (mark, card.key("new").absolute(left, top).paint_order(5))
    });
    let (mark, new) = new.unzip();
    cell.children(mark)
        .children(timed_cards(s, t, m, day))
        .children(new)
}

/// The room for events in a day column: from its left edge, and how wide.
fn lane(m: &Measures) -> (f32, f32) {
    if m.tight {
        (2.0, m.day - 3.0)
    } else {
        (3.0, (m.day - 1.0) * 0.975 - 2.0)
    }
}

fn timed_cards(s: &State, t: &Theme, m: &Measures, day: NaiveDate) -> Vec<El> {
    // The dragged event takes room among the others at its new time, and keeps it at the old one.
    let lifted = s.lifted();
    let moved = lifted.as_ref().and_then(|lifted| {
        let span = |time: Time| layout::on_day(time.start, time.end, day);
        let now = span(lifted.time)?;
        Some((
            (&lifted.entry, Some((lifted, now))),
            span(lifted.came).unwrap_or(now),
        ))
    });
    // One that comes from the whole days has no end yet: it lies over all others.
    let alone = lifted.as_ref().is_some_and(|lifted| lifted.time.open_ended);
    let (moved, over) = if alone { (None, moved) } else { (moved, None) };
    let (entries, spans): (Vec<_>, Vec<Span>) = s
        .grid
        .entries
        .iter()
        .filter(|entry| entry.days.is_none())
        .filter_map(|entry| Some(((entry, None), layout::on_day(entry.start, entry.end, day)?)))
        .chain(moved)
        .unzip();
    let places = layout::place_overlaps(&spans, EVENT_HEADER / m.hour * 60.0);
    let mut placed: Vec<((&Entry, _), Span, Placement)> = entries
        .into_iter()
        .zip(spans)
        .zip(places)
        .map(|((entry, span), place)| (entry, span, place))
        .chain(over.map(|(entry, span)| (entry, span, ALONE)))
        .collect();
    placed.sort_by_key(|(_, _, place)| place.depth * place.columns + place.column);
    let (left, room) = lane(m);
    let mut drawn = vec![];
    for ((entry, moved), span, place) in placed {
        let (x, width) = place.across(room);
        let (top, height) = m.span(moved.map_or(span, |(_, now)| now));
        let height = height.max(16.0) - 1.0;
        if let Some((lifted, _)) = moved {
            let frame = Frame {
                shape: Shape::Timed((width, height)),
                tight: m.tight,
            };
            let from = m.x(s.grid.column(day)) + left + x - s.scrolled[0];
            let over = s.drags_over([from, m.midnight() + top - s.scrolled[1], width, height]);
            let card = cards::card(s, t, entry, lifted.event, frame, (lifted.pose)(over));
            let card = card.key("moved").inert();
            drawn.push(card.absolute(left + x, top).paint_order(6));
            continue;
        }
        // The copies stand under the event, each a step less far in, so that the colors of all show.
        let copies = entry.under.iter().rev().chain([&entry.event]).enumerate();
        for (above, event) in copies {
            let shift = above as f32 * STACK_STEP;
            let event = &s.grid.events[*event];
            let frame = Frame {
                shape: Shape::Timed((width - shift, height)),
                tight: m.tight,
            };
            let card = cards::live(s, t, entry, event, frame, day);
            drawn.push(card.absolute(left + x + shift, top));
        }
    }
    drawn
}

/// The all-day events of the drawn days, and where they are in the row.
struct AllDay<'a> {
    entries: Vec<&'a Entry>,
    bars: Vec<Bar>,
    rows: Rows,
}

impl<'a> AllDay<'a> {
    fn of(s: &'a State, tight: bool) -> Self {
        let drawn = s.grid.columns();
        let height = cards::bar_line(tight);
        let (entries, bars): (Vec<_>, Vec<_>) = s
            .grid
            .entries
            .iter()
            .filter_map(|entry| {
                let (first, after) = entry.days?;
                let (start, end) = (
                    s.grid.column(first).max(drawn.start),
                    s.grid.column(after).min(drawn.end),
                );
                (start < end).then(|| {
                    (
                        entry,
                        Bar {
                            start: (start - drawn.start) as usize,
                            end: (end - drawn.start) as usize,
                            height,
                        },
                    )
                })
            })
            .unzip();
        let rows = if s.prefs.settings.all_day_collapsed {
            rows::lines(&bars, 1, true)
        } else {
            rows::lines(&bars, 10, false)
        };
        Self {
            entries,
            bars,
            rows,
        }
    }
}

/// The height that the days in view need for what lasts all day, with one empty line to click in.
pub fn all_day_height(s: &State) -> f32 {
    let tight = Measures::of(s).tight;
    let all = AllDay::of(s, tight);
    // MyCal counts the day before the first one in view too.
    let first = s.grid.shown - 1 - s.grid.columns().start;
    let need = (first..=first + s.grid.visible)
        .map(|day| all.rows.bottom(&all.bars, day as usize))
        .fold(0.0, f32::max);
    let spare = if need == 0.0 {
        18.0
    } else {
        cards::bar_line(tight)
    };
    (need + spare).max(40.0)
}

fn all_day_cards(s: &State, t: &Theme, m: &Measures) -> Vec<El> {
    let all = AllDay::of(s, m.tight);
    let first = s.grid.columns().start;
    // The room over the first card, and at the end of each.
    let (over, end) = if m.tight { (1.0, 2.0) } else { (2.0, 3.0) };
    let frame = |days: i32, (starts, ends)| {
        // A part of an event that is cut goes on up to the line of the next day.
        let width = days as f32 * m.day - if ends { end } else { 1.0 };
        let frame = Frame {
            shape: Shape::Bar(width, (starts, ends)),
            tight: m.tight,
        };
        (width, frame)
    };
    let cards = all.rows.shown.iter().map(|(piece, top)| {
        let bar = &all.bars[piece.bar];
        let days = (piece.end - piece.start) as i32;
        let (_, frame) = frame(days, (piece.start == bar.start, piece.end == bar.end));
        let entry = all.entries[piece.bar];
        let day = s.grid.date(first + piece.start as i32);
        cards::live(s, t, entry, s.grid.event(entry), frame, day)
            .absolute(m.x(first + piece.start as i32) + 1.0, m.names + over + top)
    });
    let links = (0..s.grid.columns().len()).filter_map(|day| {
        let hidden = all.rows.hidden_on(day);
        let top = m.names + over + all.rows.bottom(&all.bars, day);
        (hidden > 0).then(|| {
            let column = first + day as i32;
            let from = (s.grid.date(column), 1.0, top + 1.0);
            cards::more(t, hidden, m.day - 1.0, m.tight, from).absolute(m.x(column) + 1.0, top)
        })
    });
    // An event with another end lies over the others, in the line it was in.
    let longer = s.longer().map(|(entry, (from, to))| {
        let (start, end) = (s.grid.column(from), s.grid.column(to));
        let at = all.entries.iter().position(|other| other.key == entry.key);
        let mut shown = all.rows.shown.iter();
        let line = shown.find(|(piece, _)| Some(piece.bar) == at);
        let top = m.names + over + line.map_or(0.0, |(_, top)| *top);
        let (width, frame) = frame(end - start, (true, true));
        let x = m.x(start) + 1.0;
        let over = s.drags_over([x - s.scrolled[0], top, width, 22.0]);
        let event = s.grid.event(&entry);
        cards::card(s, t, &entry, event, frame, Pose::Resizing(over))
            .key("moved")
            .inert()
            .absolute(x, top)
    });
    cards.chain(links).chain(longer).collect()
}

/// The line of the present time, across every day, with its dot at the left edge of the days.
fn now_line(s: &State, t: &Theme, m: &Measures) -> El {
    let columns = s.grid.columns();
    let (left, right) = (m.x(columns.start), m.x(columns.end));
    let top = m.now_line(s);
    // Side by side, so that they do not show through each other.
    let now = t.now.alpha(0.75);
    let line = el()
        .absolute(8.75, 4.0)
        // While the days slide to the right, its end comes from the side with them.
        .size(s.calendar_size().0 - s.slide.now.min(0.0), 2.0)
        .fill(now);
    let dot = el()
        .key("now")
        .size(9.0, 9.0)
        .radius(4.5)
        .fill(now)
        .on_hover_change(|s: &mut State, on, _| s.on_now = on)
        .child(line);
    row()
        .absolute(left, top - 4.0)
        .size(right - left, 9.0)
        .a11y_hidden()
        .child(dot.sticky_left(m.axis))
}

/// The exact time, among the hour labels at the line's height. It shows while the pointer is on the dot.
fn now_time(s: &State, t: &Theme, m: &Measures) -> El {
    let height = 18.5;
    let time = dates::time(s.now, s.prefs.settings.use_24_hour);
    let label = row()
        .h(height)
        .px(5.0)
        .items_center()
        .radius(t.r_s)
        .fill(t.now)
        .child(
            text(time)
                .font(t.numeric(t.lined(11.0, 600.0, 16.5)))
                .color(Color::WHITE),
        );
    row()
        .key("now-time")
        .absolute(0.0, m.now_line(s) + 1.0 - m.head - height / 2.0)
        .w(m.axis - 4.0)
        .justify_end()
        .a11y_hidden()
        .animated_changes()
        .opacity(if s.on_now { 1.0 } else { 0.0 })
        .opacity_motion(t.exit())
        .child(label)
}
