//! Lengths that change over a few frames. Rune can move what it draws by itself, but the calendar has to
//! be laid out again beside a sidebar that slides, so the window counts these on its own.

use std::time::Duration;

use rune::{Easing, Tx, WakeKey};

use crate::sidebar;
use crate::state::State;
use crate::week;

/// A length on its way, as a CSS transition moves it.
#[derive(Clone, Copy, Default, PartialEq)]
pub struct Glide {
    pub now: f32,
    from: f32,
    to: f32,
    since: f64,
    /// Where it would turn back to, and the part of the time that it takes then: a way that turns back
    /// halfway takes half as long, as a CSS transition does.
    back: f32,
    share: f32,
}

/// How long a way takes, and how the speed changes on it.
pub type Pace = (f32, Easing);

impl Glide {
    /// A length that shrinks to nothing from now on.
    pub fn home(from: f32, clock: f64) -> Self {
        Self {
            now: from,
            from,
            to: 0.0,
            since: clock,
            back: from,
            share: 1.0,
        }
    }

    /// Goes on to where the length should be. True while it is on its way.
    pub fn step(&mut self, to: f32, (seconds, easing): Pace, clock: f64) -> bool {
        if to != self.to {
            let way = self.to - self.from;
            if to == self.back && way != 0.0 {
                let done = (self.now - self.from) / way;
                self.share = done * self.share + 1.0 - self.share;
                self.back = self.to;
            } else {
                (self.share, self.back) = (1.0, self.now);
            }
            (self.from, self.to, self.since) = (self.now, to, clock);
        }
        let seconds = seconds * self.share;
        let gone = (clock - self.since) as f32;
        let on_the_way = gone < seconds && self.from != self.to;
        self.now = if on_the_way {
            self.from + (self.to - self.from) * easing.eval(gone / seconds)
        } else {
            self.to
        };
        on_the_way
    }
}

/// What gives way when the sidebar comes or goes.
#[derive(Clone, Copy, Default, PartialEq)]
pub struct Panel {
    /// How much of the sidebar shows.
    pub shown: Glide,
    /// How much room the calendar leaves for it. A sidebar that peeks in takes none.
    pub taken: Glide,
    /// Where the line over the calendar begins, after the window buttons.
    pub start: Glide,
    /// The room in that line for the button that brings the sidebar back, and for the mark.
    pub toggle: Glide,
    pub mark: Glide,
    /// The height of the line that says what is next.
    pub next: Glide,
}

/// The hours stay where they are for this long after the days moved by hand, so that none moves under the
/// pointer.
const REST: f64 = 0.1;
const RESTED: WakeKey = WakeKey::new(2);

impl State {
    /// The days move under the user's hand.
    pub fn panning(&mut self, tx: &mut Tx) {
        self.rests_at = tx.clock() + REST;
        tx.wake_after_key(RESTED, Duration::from_secs_f64(REST));
    }

    /// Once the days rest, there is as much to scroll to on both sides again.
    /// A card under a drag is on one of the days, so these wait until it is dropped.
    pub fn rest(&mut self, tx: &mut Tx) -> bool {
        if self.rests_at == 0.0 || !self.rested() || self.moving.is_some() {
            return false;
        }
        self.rests_at = 0.0;
        let first = |s: &Self| week::Measures::of(s).scroll_to(s.grid.shown);
        let beside = self.scrolled[0] - first(self);
        if !self.grid.recount() {
            return false;
        }
        if self.grid.view.has_hours() {
            tx.scroll_to_x(week::KEY, first(self) + beside);
        } else {
            self.scroll_back(tx);
        }
        tx.instant();
        true
    }

    fn rested(&self) -> bool {
        self.clock + 0.002 >= self.rests_at
    }

    /// Gives the row of whole days the height that the days in view need, without a way there.
    pub fn place_row(&mut self) {
        self.rests_at = 0.0;
        self.move_row(0.0);
    }

    /// True while the row is on its way.
    fn move_row(&mut self, seconds: f32) -> bool {
        if !self.grid.view.has_hours() || !self.rested() {
            return self
                .row
                .step(self.row.to, self.theme(false).move_time(), self.clock);
        }
        let height = week::all_day_height(self);
        let (_, easing) = self.theme(false).move_time();
        self.row.step(height, (seconds, easing), self.clock)
    }

    /// Puts the sidebar and all beside it where they belong, without a way there.
    pub fn place_panel(&mut self) {
        self.move_panel(0.0);
    }

    /// Moves on what is on its way. True when the window has to be drawn again.
    pub fn glide(&mut self, tx: &mut Tx) -> bool {
        let t = self.theme(false);
        let before = (self.panel, self.slide, self.row);
        let panel = self.move_panel(t.panel_time());
        let row = self.move_row(t.move_time().0);
        if self.slide.step(0.0, t.move_time(), self.clock) || panel || row {
            tx.request_poll();
        }
        before != (self.panel, self.slide, self.row)
    }

    /// True while something is on its way.
    fn move_panel(&mut self, seconds: f32) -> bool {
        let hidden = self.sidebar_hidden();
        let side = |here: bool| if here { sidebar::WIDTH } else { 0.0 };
        let next = if self.next_in_bar() {
            self.theme(false).control_small + 13.0
        } else {
            0.0
        };
        let toggle = if self.toggle_in_bar() { 36.0 } else { 0.0 };
        let start = if self.right() || hidden { 88.0 } else { 20.0 };
        let clock = self.clock;
        let panel = &mut self.panel;
        let mut on_the_way = false;
        for (glide, to) in [
            (&mut panel.shown, side(!hidden || self.peeking)),
            (&mut panel.taken, side(!hidden)),
            (&mut panel.start, start),
            (&mut panel.toggle, toggle),
            (&mut panel.mark, if hidden { 30.0 } else { 0.0 }),
            (&mut panel.next, next),
        ] {
            on_the_way |= glide.step(to, (seconds, Easing::EASE_OUT), clock);
        }
        on_the_way
    }
}
