//! What a press that moves on does in the calendar: it draws a new event over free time, moves an event,
//! or gives it another end. The rules are the ones of FullCalendar's interactions.

use chrono::{Duration as Span, NaiveDate, NaiveDateTime};
use rune::{CubicBezier, Curve, Drag, Easing, El, Phase, Tx};

use crate::cards::{self, Frame, Pose};
use crate::dates;
use crate::editing::Fields;
use crate::grid::{Entry, View};
use crate::model::Event;
use crate::state::State;
use crate::theme::Theme;
use crate::{month, week};

/// How far the pointer moves before a press is a drag.
pub const SLOP: f32 = 5.0;
/// This near an edge of the days, they scroll under the pointer, at most this fast each second.
const EDGE: f32 = 50.0;
const FASTEST: f32 = 300.0;
/// How long a card that landed nowhere takes to go back.
const RETURN_MS: u64 = 500;
const EASE: Easing = Easing::CubicBezier(CubicBezier::new(0.25, 0.1, 0.25, 1.0));

/// A half hour of a day, or the day itself.
#[derive(Clone, Copy, Debug, Hash, PartialEq, Eq)]
pub struct Slot {
    pub at: NaiveDateTime,
    pub all_day: bool,
}

/// When an event is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Time {
    pub start: NaiveDateTime,
    pub end: NaiveDateTime,
    pub all_day: bool,
    /// An event of whole days that came to the hours: it takes an hour, and says only its start.
    pub open_ended: bool,
}

impl Time {
    /// The days it is on, with the day after the last.
    fn days(&self) -> (NaiveDate, NaiveDate) {
        if self.all_day {
            (self.start.date(), self.end.date())
        } else {
            dates::days_touched(self.start, self.end)
        }
    }
}

#[derive(Clone, Copy, Debug, Hash, PartialEq, Eq)]
pub enum What {
    New,
    Move,
    Resize,
}

/// The card that is grabbed.
#[derive(Clone)]
pub struct Grabbed {
    pub occurrence: String,
    pub frame: Frame,
    pub what: What,
}

pub struct Moving {
    what: What,
    event: Option<(String, Frame)>,
    from: Slot,
    to: Option<Slot>,
    /// The time of the event as it came to the day it is on.
    came: Option<Time>,
    /// Where the card was in the window, and how far the pointer went since.
    place: [f32; 4],
    by: [f32; 2],
    /// Where the pointer is in the window.
    pointer: [f32; 2],
    started: bool,
    /// The card goes back to its place.
    returning: bool,
    /// The scroll position while the days scroll under the pointer: they move by less than a pixel a frame.
    scrolled: Option<([f32; 2], f64)>,
    /// Whether the pointer went left or up, and right or down: a press near an edge does not scroll.
    toward: [[bool; 2]; 2],
}

/// The card of a dragged event at its new time.
pub struct Lifted<'a> {
    pub entry: Entry,
    pub event: &'a Event,
    pub pose: fn(bool) -> Pose,
    pub time: Time,
    /// Its time as it came to this day. As in MyCal, the events that overlap make room for it once, not at
    /// every step of the pointer.
    pub came: Time,
}

/// What a drag changes in the picture: what is drawn from it is drawn again when this changes.
pub type Marks = Option<(What, Option<String>, Option<Slot>)>;

impl State {
    /// The part of the calendar under a point of the window.
    pub fn slot_at(&self, [x, y]: [f32; 2]) -> Option<Slot> {
        let [left, top, width, height] = self.calendar_place();
        let (x, y) = (x - left, y - top);
        if !(0.0..width).contains(&x) || !(0.0..height).contains(&y) {
            return None;
        }
        match self.grid.view {
            View::Year => None,
            View::Month => month::Measures::of(self).slot(self, x, y),
            _ => week::Measures::of(self).slot(self, x, y),
        }
    }

    fn moves(&self) -> Option<&Moving> {
        self.moving.as_ref().filter(|moving| moving.started)
    }

    pub fn drag_marks(&self) -> Marks {
        self.moves().map(|moving| {
            let event = moving.event.as_ref().map(|(own, _)| own.clone());
            (moving.what, event, moving.to)
        })
    }

    /// Events stay as they are while a button is down, a change is on its way, or a question about it is open.
    pub const fn held(&self) -> bool {
        self.moving.is_some() || self.sending > 0 || self.dropped.is_some()
    }

    /// Whether the press that ends now was a drag.
    pub fn was_drag(&self) -> bool {
        self.dragged || self.moves().is_some()
    }

    fn dragged_event(&self) -> Option<(&Moving, &Entry, &Event)> {
        let moving = self.moves()?;
        let (own, _) = moving.event.as_ref()?;
        let on = |entry: &Entry| {
            let mut copies = std::iter::once(&entry.event).chain(&entry.under);
            copies
                .find(|at| self.grid.events[**at].occurrence() == *own)
                .copied()
        };
        let mut entries = self.grid.entries.iter();
        let (entry, at) = entries.find_map(|entry| Some((entry, on(entry)?)))?;
        Some((moving, entry, &self.grid.events[at]))
    }

    /// When the event will be; none where it cannot be.
    fn time_of(&self, moving: &Moving) -> Option<Time> {
        let (from, to) = (moving.from, moving.to?);
        if moving.what == What::New {
            if from.all_day != to.all_day {
                return None;
            }
            let long = if from.all_day {
                Span::days(1)
            } else {
                Span::minutes(30)
            };
            return Some(Time {
                start: from.at.min(to.at),
                end: from.at.max(to.at) + long,
                all_day: from.all_day,
                open_ended: false,
            });
        }
        let (_, entry, event) = self.dragged_event()?;
        let by = to.at - from.at;
        let same = Time {
            start: entry.start,
            end: entry.end,
            all_day: event.all_day,
            open_ended: false,
        };
        match moving.what {
            What::Resize => {
                let end = entry.end + by;
                (from.all_day == to.all_day && end > entry.start).then_some(Time { end, ..same })
            }
            _ if from.all_day == to.all_day => Some(Time {
                start: entry.start + by,
                end: entry.end + by,
                ..same
            }),
            _ => Some(Time {
                start: to.at,
                end: to.at
                    + if to.all_day {
                        Span::days(1)
                    } else {
                        Span::hours(1)
                    },
                all_day: to.all_day,
                open_ended: !to.all_day,
            }),
        }
    }

    /// The new event while it is drawn.
    pub fn drawn_time(&self) -> Option<Time> {
        let moving = self.moves().filter(|moving| moving.what == What::New)?;
        self.time_of(moving)
    }

    /// The card of the moved event at its new time in the hours.
    pub fn lifted(&self) -> Option<Lifted<'_>> {
        let (moving, entry, event) = self.dragged_event()?;
        let time = self.time_of(moving)?;
        if moving.to?.all_day || time.all_day {
            return None;
        }
        let end = if time.open_ended {
            time.start
        } else {
            time.end
        };
        let entry = Entry {
            start: time.start,
            end,
            days: None,
            past: time.end <= self.now,
            ..entry.clone()
        };
        let pose = if moving.what == What::Resize {
            Pose::Resizing
        } else {
            Pose::Lifted
        };
        Some(Lifted {
            entry,
            event,
            pose,
            time,
            came: moving.came.unwrap_or(time),
        })
    }

    /// The days that a drag over whole days marks, with the day after the last.
    pub fn marked_days(&self) -> Option<(NaiveDate, NaiveDate)> {
        let moving = self.moves()?;
        let time = self.time_of(moving)?;
        moving.to?.all_day.then(|| time.days())
    }

    /// The event of whole days that gets another end, and the days it then has.
    pub fn longer(&self) -> Option<(Entry, (NaiveDate, NaiveDate))> {
        let (moving, entry, _) = self.dragged_event()?;
        let days = self.marked_days().filter(|_| moving.what == What::Resize)?;
        let longer = Entry {
            end: self.time_of(moving)?.end,
            days: entry.days.map(|_| days),
            past: days.1 <= self.now.date(),
            ..entry.clone()
        };
        Some((longer, days))
    }

    /// Whether the pointer that drags is over this part of the calendar.
    pub fn drags_over(&self, [x, y, w, h]: [f32; 4]) -> bool {
        let [left, top, ..] = self.calendar_place();
        self.moves().is_some_and(|moving| {
            let [px, py] = moving.pointer;
            (x..x + w).contains(&(px - left)) && (y..y + h).contains(&(py - top))
        })
    }

    /// Whether this event is under the pointer now, and what it left in its place is faint, or nothing.
    pub fn is_dragged(&self, event: &Event) -> Option<What> {
        let moving = self.moves()?;
        let (own, _) = moving.event.as_ref()?;
        let gone = || moving.what == What::Move || self.time_of(moving).is_some();
        (*own == event.occurrence() && gone()).then_some(moving.what)
    }

    /// Follows a press on free time.
    pub fn drag_free(&mut self, drag: &mut Drag, tx: &mut Tx) {
        let clicks = drag.clicks;
        let slot = self.slot_at(drag.window);
        self.follow(None, drag, tx);
        // A second click on the same place, as macOS counts them.
        if drag.phase == Phase::Up
            && clicks == 2
            && !drag.cancelled()
            && !self.dragged
            && let Some(Slot { at, all_day }) = slot
        {
            self.create(at, None, all_day, tx);
        }
    }

    /// Follows a press on an event.
    pub fn drag_event(&mut self, grabbed: &Grabbed, drag: &mut Drag, tx: &mut Tx) {
        self.follow(Some(grabbed), drag, tx);
    }

    fn follow(&mut self, grabbed: Option<&Grabbed>, drag: &mut Drag, tx: &mut Tx) {
        match drag.phase {
            Phase::Down => {
                self.dragged = false;
                self.moving = self.slot_at(drag.window).map(|from| Moving {
                    what: grabbed.map_or(What::New, |grabbed| grabbed.what),
                    event: grabbed.map(|grabbed| (grabbed.occurrence.clone(), grabbed.frame)),
                    from,
                    to: Some(from),
                    came: None,
                    place: [
                        drag.window[0] - drag.x,
                        drag.window[1] - drag.y,
                        drag.w,
                        drag.h,
                    ],
                    by: [0.0; 2],
                    pointer: drag.window,
                    started: false,
                    returning: false,
                    scrolled: None,
                    toward: [[false; 2]; 2],
                });
            }
            Phase::Move => self.pull(drag, tx),
            Phase::Up => {
                if drag.cancelled() {
                    self.dragged = self.moves().is_some();
                    self.moving = None;
                } else {
                    self.pull(drag, tx);
                    self.drop_it(tx);
                }
                self.let_go();
            }
        }
        tx.instant();
    }

    fn pull(&mut self, drag: &Drag, tx: &mut Tx) {
        let to = self.slot_at(drag.window);
        let Some(moving) = &mut self.moving else {
            return;
        };
        for (axis, by) in [drag.dx, drag.dy].into_iter().enumerate() {
            moving.toward[axis][0] |= by < moving.by[axis];
            moving.toward[axis][1] |= by > moving.by[axis];
        }
        moving.by = [drag.dx, drag.dy];
        moving.pointer = drag.window;
        moving.to = to;
        if !moving.started && drag.dx.hypot(drag.dy) >= SLOP {
            moving.started = true;
            let own = moving.event.as_ref().map(|(own, _)| own.clone());
            let event = own.and_then(|own| self.event(&own).cloned());
            if let Some(event) = event.filter(|event| !event.editable) {
                self.dragged = true;
                self.moving = None;
                if event.guests_can_modify {
                    self.toast(
                        "To move this event for everyone, open it in Google Calendar.",
                        tx,
                    );
                }
                return;
            }
        }
        let time = self.moving.as_ref().and_then(|moving| self.time_of(moving));
        if let Some(moving) = &mut self.moving {
            let day = |time: Option<Time>| time.map(|time| (time.start.date(), time.all_day));
            if day(time) != day(moving.came) {
                moving.came = time;
            }
        }
        self.scroll_at_edge(drag, tx);
    }

    /// Scrolls the days while the pointer is near an edge of them, the faster the nearer it is.
    fn scroll_at_edge(&mut self, drag: &Drag, tx: &mut Tx) {
        let [left, top, width, height] = self.calendar_place();
        let (key, first, last, above) = match self.grid.view {
            View::Year => return,
            View::Month => {
                let m = month::Measures::of(self);
                (
                    month::KEY,
                    [0.0, m.scroll_to(self.grid.columns().start)],
                    [
                        0.0,
                        m.scroll_to(self.grid.columns().end - self.grid.visible),
                    ],
                    [0.0, month::HEAD],
                )
            }
            _ => {
                let m = week::Measures::of(self);
                (
                    week::KEY,
                    [m.scroll_to(self.grid.columns().start), 0.0],
                    [
                        m.scroll_to(self.grid.columns().end - self.grid.visible),
                        m.height() - height,
                    ],
                    [m.axis, m.head],
                )
            }
        };
        let at = self.scrolled;
        let Some(moving) = self.moving.as_mut().filter(|moving| moving.started) else {
            return;
        };
        let point = [drag.window[0] - left, drag.window[1] - top];
        let room = [width, height];
        let within = (0..2).all(|axis| (above[axis]..=room[axis]).contains(&point[axis]));
        // The edge that the pointer is nearest to.
        let nearest = (0..2)
            .flat_map(|axis| {
                [
                    (axis, 0, point[axis] - above[axis]),
                    (axis, 1, room[axis] - point[axis]),
                ]
            })
            .filter(|&(axis, side, away)| {
                let more = if side == 0 {
                    at[axis] > first[axis]
                } else {
                    at[axis] < last[axis]
                };
                within && away <= EDGE && moving.toward[axis][side] && more
            })
            .min_by(|a, b| a.2.total_cmp(&b.2));
        let Some((axis, side, away)) = nearest else {
            moving.scrolled = None;
            return;
        };
        let (mut to, before) = moving.scrolled.unwrap_or((at, drag.time));
        let near = (EDGE - away) / EDGE;
        let step = near * near * FASTEST * (drag.time - before).clamp(0.0, 0.1) as f32;
        to[axis] = (to[axis] + if side == 0 { -step } else { step }).clamp(first[axis], last[axis]);
        moving.scrolled = Some((to, drag.time));
        tx.scroll_to_instant(key, to[0], to[1]);
        tx.drag_repeat_next_frame();
    }

    /// Ends the drag where the pointer is.
    fn drop_it(&mut self, tx: &mut Tx) {
        let Some(moving) = self.moving.take_if(|moving| !moving.returning) else {
            return;
        };
        if !moving.started {
            return;
        }
        self.dragged = true;
        self.moving = Some(moving);
        let Some(moving) = &self.moving else { return };
        let time = self.time_of(moving);
        if moving.what == What::New {
            self.moving = None;
            if let Some(time) = time {
                self.create(time.start, Some(time.end), time.all_day, tx);
            }
            return;
        }
        let event = self
            .dragged_event()
            .map(|(_, entry, event)| (entry.days, event.clone()));
        let moved = moving.to != Some(moving.from);
        let loose = self.carried().is_some();
        if let (Some(time), Some((days, event)), true) = (time, event, moved) {
            self.moving = None;
            // An event with hours that takes whole days goes from day to day only.
            if days.is_none() || event.all_day || !time.open_ended {
                let fields = Fields::of(&event).at(time.start, time.end, time.all_day);
                self.put(event, fields, tx);
            }
            return;
        }
        let pace = self.pace();
        if let Some(moving) = self.moving.as_mut().filter(|_| loose && pace > 0.0) {
            moving.returning = true;
            moving.by = [0.0; 2];
            let back = |s: &mut Self, _: &mut Tx| {
                if s.moving.as_ref().is_some_and(|moving| moving.returning) {
                    s.moving = None;
                    s.let_go();
                }
            };
            self.after(RETURN_MS, "return", back, tx);
        } else {
            self.moving = None;
        }
    }

    /// Shows an event at its new time, and sends the change.
    fn put(&mut self, event: Event, fields: Fields, tx: &mut Tx) {
        let own = event.occurrence();
        if let Some(shown) = self
            .grid
            .events
            .iter_mut()
            .find(|event| event.occurrence() == own)
        {
            shown.start.clone_from(&fields.start);
            shown.end.clone_from(&fields.end);
            shown.all_day = fields.all_day;
            self.dropped = Some((shown.occurrence(), event.clone()));
            self.redraw();
        }
        self.change_event(event, fields, tx);
    }

    /// Puts an event back where it was: the user closed the question about its change.
    pub fn put_back(&mut self) {
        if let Some((now, event)) = self.dropped.take() {
            if let Some(shown) = self
                .grid
                .events
                .iter_mut()
                .find(|event| event.occurrence() == now)
            {
                *shown = event;
            }
            self.redraw();
            self.let_go();
        }
    }

    /// Takes in what waited for the end of a drag or a change.
    pub fn let_go(&mut self) {
        if self.moving.is_none() {
            self.grid.scrolled_to(self.grid.shown);
        }
        if !self.held() && (std::mem::take(&mut self.behind) || self.grid.needs_events()) {
            self.load_events();
        }
    }

    /// The card that goes with the pointer: where whole days are, and where the event cannot go.
    fn carried(&self) -> Option<(&Moving, &Entry, &Event, Frame)> {
        let (moving, entry, event) = self.dragged_event()?;
        let (_, frame) = moving.event.as_ref()?;
        (moving.what == What::Move && self.lifted().is_none())
            .then_some((moving, entry, event, *frame))
    }
}

pub fn view(s: &State, t: &Theme) -> Option<El> {
    let (moving, entry, event, frame) = s.carried()?;
    let [x, y, ..] = moving.place;
    let back = if moving.returning {
        Curve::tween(RETURN_MS as f32 / 1000.0, EASE)
    } else {
        Curve::tween(0.0, Easing::Linear)
    };
    let card = cards::card(s, t, entry, event, frame, Pose::Rest);
    Some(
        card.key("carried")
            // It fades as one picture.
            .layer_opacity(0.75)
            .a11y_hidden()
            .inert()
            .absolute(x, y)
            .offset(moving.by[0], moving.by[1])
            .offset_motion(back),
    )
}
