//! The month and the clock that open from the date and time fields. MyCal has those of Chromium there, so
//! these look and act as its `calendar_picker.js` and `time_picker.js`, in Chromium's own colors.

use chrono::{Datelike, Days, NaiveDate, NaiveTime, Timelike};
use rune::{
    Align, Anim, Color, Cursor, Drag, El, Family, Icon, Key, KeyEvent, Phase, Shadow, Side,
    TextStyle, Transition, Tx, WheelEvent, el, icon, text,
};

use crate::form::When;
use crate::kit::{pressable, shadow, shadowed};
use crate::moment::{Moment, Order, Part};
use crate::state::State;
use crate::theme::{Theme, css};
use crate::when::part_key;
use crate::{dates, language};

/// The part with the days, and the one with the years and their months: they take the keys.
const TABLE: &str = "popup-days";
const YEARS: &str = "popup-years";

/// Where Tab goes in the month.
const STOPS: [&str; 6] = [
    "popup-title",
    "popup-back",
    "popup-next",
    TABLE,
    "popup-clear",
    "popup-today",
];

const DAY: f32 = 28.0;
const WEEKS: f32 = 6.0;
/// Where the content of the month begins, in its border and its padding.
const EDGE: f32 = 11.0;
const TABLE_TOP: f32 = EDGE + 34.0;
const TABLE_WIDTH: f32 = 7.0 * DAY;
const MONTH_SIZE: (f32, f32) = (TABLE_WIDTH + 2.0 * EDGE, 281.0);

const YEAR: f64 = 25.0;
/// A year that shows its months.
const OPEN_YEAR: f64 = 128.0;
const YEARS_HEIGHT: f64 = 227.0;
/// The list of the years with its bar.
const YEARS_WIDTH: f32 = 194.0;
const LAST_YEAR: i32 = 9999;
/// The bar that is pulled to turn the years: the longer the pull, the faster they go.
const PULL: f64 = 30.0;
const PULL_RESTS: f64 = (YEARS_HEIGHT - PULL) / 2.0;

const CELL: f32 = 36.0;
const CELL_WIDTH: f32 = 52.0;
const CLOCK_HEIGHT: f32 = 252.0;

/// How long a way takes, in seconds.
const TURN: f64 = 0.3;

/// A length on its way. Chromium draws it at whole points.
#[derive(Clone, Copy)]
struct Slide {
    now: f64,
    from: f64,
    to: f64,
    since: Option<f64>,
    seconds: f64,
    /// It starts and ends slowly.
    eased: bool,
}

impl Slide {
    const fn at(now: f64, eased: bool) -> Self {
        Self {
            now,
            from: now,
            to: now,
            since: None,
            seconds: TURN,
            eased,
        }
    }

    const fn go(&mut self, to: f64) {
        (self.from, self.to, self.since) = (self.now, to, None);
    }

    const fn jump(&mut self, to: f64) {
        (self.now, self.from, self.to) = (to, to, to);
    }

    fn moves(&self) -> bool {
        self.now != self.to
    }

    fn step(&mut self, clock: f64) {
        if !self.moves() {
            return;
        }
        let since = *self.since.get_or_insert(clock);
        let part = ((clock - since) / self.seconds).min(1.0);
        let part = match (self.eased, part * 2.0) {
            (true, half) if half < 1.0 => half.powi(3) / 2.0,
            (true, half) => (half - 2.0).powi(3) / 2.0 + 1.0,
            (false, _) => part,
        };
        self.now = if part >= 1.0 {
            self.to
        } else {
            (self.to - self.from).mul_add(part, self.from)
        };
    }
}

/// The years, one of which shows its months.
struct Years {
    month: NaiveDate,
    open: i32,
    /// The heights of the open year and of those that close.
    tall: Vec<(i32, Slide)>,
    list: Slide,
    thumb: Slide,
    /// How far the bar is pulled, from -1 to 1, and up to when the years have moved for it.
    pull: Option<(f64, f64)>,
}

impl Years {
    fn new(month: NaiveDate) -> Self {
        let row = month.year() - 1;
        let mut years = Self {
            month,
            open: row,
            tall: vec![(row, Slide::at(OPEN_YEAR, true))],
            list: Slide::at(0.0, false),
            thumb: Slide {
                seconds: 0.1,
                ..Slide::at(PULL_RESTS, true)
            },
            pull: None,
        };
        years.list.jump(Self::held(f64::from(row) * YEAR));
        years
    }

    /// The list ends with the last year.
    fn held(offset: f64) -> f64 {
        let most = f64::from(LAST_YEAR - 1).mul_add(YEAR, OPEN_YEAR) - YEARS_HEIGHT;
        offset.floor().clamp(0.0, most)
    }

    fn height(&self, row: i32) -> f64 {
        let tall = self.tall.iter().find(|(tall, _)| *tall == row);
        tall.map_or(YEAR, |(_, slide)| slide.now)
    }

    /// The rows in view, each with its place.
    fn rows(&self) -> impl Iterator<Item = (i32, f64)> {
        let offset = Self::held(self.list.now);
        let more = OPEN_YEAR - YEAR;
        let first = ((offset - more * self.tall.len() as f64) / YEAR).max(0.0) as i32;
        let place = move |row: i32| {
            let above = self.tall.iter().filter(|(tall, _)| *tall < row);
            let more: f64 = above.map(|(_, slide)| slide.now - YEAR).sum();
            f64::from(row).mul_add(YEAR, more) - offset
        };
        (first..LAST_YEAR)
            .map(move |row| (row, place(row)))
            .skip_while(|(row, top)| top + self.height(*row) <= 0.0)
            .take_while(|(_, top)| *top < YEARS_HEIGHT)
    }

    fn unfold(&mut self, row: i32) {
        if row != self.open {
            for (_, slide) in &mut self.tall {
                slide.go(YEAR);
            }
            let mut slide = Slide::at(self.height(row), true);
            slide.go(OPEN_YEAR);
            self.tall.retain(|(tall, _)| *tall != row);
            self.tall.push((row, slide));
            self.open = row;
        }
        self.list.go(f64::from(row) * YEAR);
    }

    fn choose(&mut self, month: NaiveDate) {
        if (1..=LAST_YEAR).contains(&month.year()) {
            self.month = month;
            self.unfold(month.year() - 1);
        }
    }

    /// Takes a key that moves the choice. False for another one.
    fn press(&mut self, key: &Key) -> bool {
        let month = self.month.month0() as i32;
        let by = match key {
            Key::Left => -1,
            Key::Right => 1,
            Key::Up => -4,
            Key::Down => 4,
            Key::PageUp => -12,
            Key::PageDown => 12,
            Key::Home => -(if month == 0 { 12 } else { month }),
            Key::End => {
                if month == 11 {
                    12
                } else {
                    11 - month
                }
            }
            _ => return false,
        };
        self.choose(dates::add_months(self.month, by));
        true
    }

    /// Follows the pointer on the bar.
    fn pulled(&mut self, drag: &Drag, clock: f64) {
        if matches!(drag.phase, Phase::Up) {
            self.pull = None;
            self.thumb.go(PULL_RESTS);
            return;
        }
        let (first, last) = (2.0, YEARS_HEIGHT - PULL - 4.0);
        let top = (f64::from(drag.y) - PULL / 2.0).clamp(first, last);
        self.thumb.jump(top);
        let pull = (top - first) / (last - first) * 2.0 - 1.0;
        let since = self.pull.map_or(clock, |(_, since)| since);
        self.pull = Some((pull, since));
    }

    fn moves(&self) -> bool {
        self.pull.is_some()
            || self.list.moves()
            || self.thumb.moves()
            || self.tall.iter().any(|(_, slide)| slide.moves())
    }

    fn step(&mut self, clock: f64) {
        const TICK: f64 = 0.016;
        if let Some((pull, since)) = &mut self.pull {
            while clock - *since >= TICK {
                *since += TICK;
                let by = *pull * pull.abs() * 10.0;
                self.list.jump(Self::held(self.list.now + by));
            }
        }
        self.list.step(clock);
        self.thumb.step(clock);
        for (_, slide) in &mut self.tall {
            slide.step(clock);
        }
        let open = self.open;
        self.tall
            .retain(|(row, slide)| *row == open || slide.moves());
    }
}

/// The days of a month, which is always the one of the chosen day.
struct Month {
    day: NaiveDate,
    first: NaiveDate,
    weeks: Slide,
    week_start: u32,
    /// The days have the focus.
    focused: bool,
    years: Option<Years>,
    /// The arrow that is held down, and the way it goes.
    held: Option<i32>,
}

impl Month {
    fn new(day: NaiveDate, week_start: u32) -> Self {
        let mut month = Self {
            day,
            first: day,
            weeks: Slide::at(0.0, false),
            week_start,
            focused: true,
            years: None,
            held: None,
        };
        month.weeks.jump(month.top());
        month
    }

    /// The first day in the first week that there is.
    fn moves(&self) -> bool {
        self.weeks.moves() || self.years.as_ref().is_some_and(Years::moves)
    }

    fn origin(&self) -> NaiveDate {
        let second = NaiveDate::from_ymd_opt(1, 1, 8).unwrap_or_default();
        dates::start_of_week(second, self.week_start)
    }

    /// Where the weeks of the month begin.
    fn top(&self) -> f64 {
        let first = dates::start_of_week(dates::month_start(self.day), self.week_start);
        ((first - self.origin()).num_days() / 7) as f64 * f64::from(DAY)
    }

    fn choose(&mut self, day: NaiveDate) {
        if !(1..=LAST_YEAR).contains(&day.year()) {
            return;
        }
        let turns = dates::month_start(day) != dates::month_start(self.day);
        self.day = day;
        if turns {
            self.weeks.go(self.top());
        }
    }

    /// The same day in another month, or its last one.
    fn turn(&mut self, months: i32) {
        self.choose(in_month(
            self.day,
            dates::add_months(dates::month_start(self.day), months),
        ));
    }

    /// Takes a key that moves the choice. False for another one.
    fn press(&mut self, key: &Key) -> bool {
        let to = |days| dates::add(self.day, days);
        let start = dates::month_start(self.day);
        let day = match key {
            Key::Left => to(-1),
            Key::Right => to(1),
            Key::Up => to(-7),
            Key::Down => to(7),
            Key::PageUp | Key::PageDown => {
                self.turn(if *key == Key::PageUp { -1 } else { 1 });
                return true;
            }
            Key::Home if self.day == start => dates::add_months(start, -1),
            Key::Home => start,
            Key::End => dates::add(dates::add_months(to(1), 1), -1),
            _ => return false,
        };
        self.choose(day);
        true
    }

    fn leave_years(&mut self, month: Option<NaiveDate>) {
        self.years = None;
        if let Some(month) = month {
            self.choose(in_month(self.day, month));
            self.weeks.jump(self.weeks.to);
        }
    }
}

fn in_month(day: NaiveDate, month: NaiveDate) -> NaiveDate {
    let last = dates::add(dates::add_months(month, 1), -1);
    month.with_day(day.day()).unwrap_or(last)
}

/// One part of the time. All but the halves of the day go around.
struct Column {
    part: Part,
    chosen: i64,
    first: i64,
    top: f32,
    /// The way it was last scrolled.
    down: bool,
}

impl Column {
    fn new(part: Part, chosen: u32) -> Self {
        let chosen = i64::from(chosen);
        let top = if part == Part::Half {
            0.0
        } else {
            chosen as f32 * CELL
        };
        Self {
            part,
            chosen,
            first: chosen,
            top,
            down: false,
        }
    }

    const fn count(&self) -> i64 {
        match self.part {
            Part::Half => 2,
            Part::Hour12 => 12,
            Part::Hour24 => 24,
            _ => 60,
        }
    }

    /// The lines in view: each with what it stands for and its place.
    fn lines(&self) -> Vec<(i64, f32)> {
        if self.part == Part::Half {
            // The half that was chosen at first stands on top.
            return vec![(self.first, 0.0), (1 - self.first, CELL)];
        }
        let first = (self.top / CELL).floor() as i64;
        let place = |line: i64| (line as f32).mul_add(CELL, -self.top);
        (first..first + 8)
            .map(|line| (line.rem_euclid(self.count()), place(line)))
            .filter(|(_, top)| *top < CLOCK_HEIGHT)
            .collect()
    }

    fn label(&self, value: i64) -> String {
        match (self.part, value) {
            (Part::Half, 0) => "AM".into(),
            (Part::Half, _) => "PM".into(),
            (Part::Hour12, 0) => "12".into(),
            _ => format!("{value:02}"),
        }
    }

    /// Goes one line on or back, and shows it.
    fn step(&mut self, by: i64) {
        self.chosen = (self.chosen + by).rem_euclid(self.count());
        if self.part == Part::Half {
            return;
        }
        // The same number stands once in each round: this is the one nearest to what shows.
        let around = self.count() as f32 * CELL;
        let middle = self.top + (CLOCK_HEIGHT - CELL) / 2.0;
        let own = self.chosen as f32 * CELL;
        let top = ((middle - own) / around).round().mul_add(around, own);
        self.top = self.top.clamp(top + CELL - CLOCK_HEIGHT, top);
    }

    fn choose(&mut self, value: i64) {
        self.chosen = value;
        if self.part != Part::Half {
            self.top = value as f32 * CELL;
        }
    }

    /// Ends a scroll at the edge of a line.
    fn settle(&mut self) {
        let lines = self.top / CELL;
        self.top = CELL
            * if self.down {
                lines.ceil()
            } else {
                lines.floor()
            };
    }
}

struct Clock {
    columns: Vec<Column>,
    /// The column with the focus.
    at: Option<usize>,
}

impl Clock {
    fn new(at: NaiveTime, use_24_hour: bool, focused: usize) -> Self {
        let minutes = Column::new(Part::Minute, at.minute());
        let columns = if use_24_hour {
            vec![Column::new(Part::Hour24, at.hour()), minutes]
        } else {
            let hours = Column::new(Part::Hour12, at.hour() % 12);
            vec![hours, minutes, Column::new(Part::Half, at.hour() / 12)]
        };
        let focused = if focused < columns.len() { focused } else { 0 };
        Self {
            columns,
            at: Some(focused),
        }
    }

    fn time(&self) -> NaiveTime {
        let value = |part| {
            let column = self.columns.iter().find(|column| column.part == part);
            column.map_or(0, |column| column.chosen as u32)
        };
        let hour = value(Part::Hour24) + value(Part::Hour12) + 12 * value(Part::Half);
        NaiveTime::from_hms_opt(hour, value(Part::Minute), 0).unwrap_or_default()
    }

    fn changed(&self) -> bool {
        self.columns
            .iter()
            .any(|column| column.chosen != column.first)
    }
}

enum Shows {
    Month(Month),
    Clock(Clock),
}

/// The month or the clock that is open, and the field it is for.
pub struct Popup {
    field: When,
    /// The part of the field that the keys go back to.
    part: usize,
    from: [f32; 4],
    before: Moment,
    shows: Shows,
}

fn column_key(at: usize) -> String {
    format!("popup-column-{at}")
}

fn month_in(s: &mut State) -> Option<&mut Month> {
    match &mut s.popup.as_mut()?.shows {
        Shows::Month(month) => Some(month),
        Shows::Clock(_) => None,
    }
}

fn column_in(s: &mut State, at: usize) -> Option<&mut Column> {
    match &mut s.popup.as_mut()?.shows {
        Shows::Clock(clock) => clock.columns.get_mut(at),
        Shows::Month(_) => None,
    }
}

impl State {
    /// Opens the month or the clock for a field of the open form or of Settings.
    pub fn open_popup(&mut self, field: When, from: [f32; 4]) {
        let part = self.focused_part(field).unwrap_or(0);
        let Some(before) = self.moment(field).cloned() else {
            return;
        };
        let shows = if before.is_date() {
            let day = before.day().unwrap_or_else(|| self.now.date());
            Shows::Month(Month::new(day, language::first_weekday()))
        } else {
            let at = before.clock().unwrap_or_else(|| self.now.time());
            let use_24_hour = self.prefs.settings.use_24_hour;
            Shows::Clock(Clock::new(at, use_24_hour, part))
        };
        self.popup = Some(Popup {
            field,
            part,
            from,
            before,
            shows,
        });
    }

    /// The part of this field that has the focus. The field keeps it while its month or clock is open.
    pub fn focused_part(&self, field: When) -> Option<usize> {
        let popup = self.popup.as_ref().filter(|popup| popup.field == field);
        popup
            .map(|popup| popup.part)
            .or_else(|| self.spot.as_ref()?.part_of(field))
    }

    fn close_popup(&mut self, tx: &mut Tx) {
        if let Some(popup) = self.popup.take() {
            tx.focus(part_key(popup.field, popup.part), false);
        }
    }

    /// A press elsewhere took the focus away. One on the sign of the same field does not open it again.
    fn popup_left(&mut self, tx: &Tx) {
        if let Some(popup) = self.popup.take() {
            self.popup_left = Some((popup.field, tx.clock()));
        }
    }

    /// Whether the press that begins now on the sign of a field has just closed what that sign opened.
    pub fn popup_was_open(&self, field: When, clock: f64) -> bool {
        let open = self.popup.as_ref().map(|popup| (popup.field, clock));
        let was = open.or(self.popup_left);
        was.is_some_and(|(left, at)| left == field && (clock - at).abs() < 0.05)
    }

    /// Writes what is chosen into the field.
    fn popup_says(&mut self) {
        let Some(popup) = &self.popup else {
            return;
        };
        let said = match &popup.shows {
            Shows::Month(month) => Moment::date(Some(month.day), Order::here()),
            Shows::Clock(clock) => Moment::time(clock.time(), self.prefs.settings.use_24_hour),
        };
        self.set_moment(popup.field, said);
    }

    /// Escape first takes back what was chosen, and then closes.
    fn popup_escape(&mut self, tx: &mut Tx) {
        let Some(popup) = &mut self.popup else {
            return;
        };
        let changed = match &mut popup.shows {
            Shows::Month(month) => {
                let changed = month.day != month.first;
                month.choose(month.first);
                changed
            }
            Shows::Clock(clock) => {
                let changed = clock.changed();
                for column in &mut clock.columns {
                    column.choose(column.first);
                }
                changed
            }
        };
        if changed {
            let (field, before) = (popup.field, popup.before.clone());
            self.set_moment(field, before);
        } else {
            self.close_popup(tx);
        }
    }

    /// Tab stays in the month or the clock, as in a window of its own.
    fn popup_tab(&self, back: bool, tx: &mut Tx) {
        let Some(popup) = &self.popup else {
            return;
        };
        let stops: Vec<String> = match &popup.shows {
            Shows::Month(month) if month.years.is_some() => vec![YEARS.into()],
            Shows::Month(_) => STOPS.map(String::from).to_vec(),
            Shows::Clock(clock) => (0..clock.columns.len()).map(column_key).collect(),
        };
        let count = stops.len();
        let at = stops.iter().position(|key| tx.focus_within(key));
        let to = at.map_or(0, |at| (at + if back { count - 1 } else { 1 }) % count);
        tx.focus(stops[to].clone(), true);
    }

    /// A click on a day shows for a moment what it chose.
    fn pick_day(&mut self, day: NaiveDate, tx: &mut Tx) {
        if let Some(month) = month_in(self) {
            month.choose(day);
        }
        let done = |s: &mut Self, tx: &mut Tx| {
            s.popup_says();
            s.close_popup(tx);
        };
        self.after(100, "popup-day", done, tx);
    }

    fn turn_month(&mut self, by: i32) {
        if let Some(month) = month_in(self) {
            month.turn(by);
        }
    }

    /// An arrow that is held down goes on by itself.
    fn hold_arrow(&mut self, held: Option<i32>, tx: &mut Tx) {
        if let Some(month) = month_in(self) {
            month.held = held;
            if held.is_some() {
                self.after(600, "popup-arrow", Self::repeat_arrow, tx);
            }
        }
    }

    fn repeat_arrow(&mut self, tx: &mut Tx) {
        if let Some(by) = month_in(self).and_then(|month| month.held) {
            self.turn_month(by);
            self.after(300, "popup-arrow", Self::repeat_arrow, tx);
        }
    }

    fn show_years(&mut self) {
        if let Some(month) = month_in(self) {
            month.years = Some(Years::new(dates::month_start(month.day)));
        }
    }

    fn pick_month(&mut self, chosen: Option<NaiveDate>, tx: &mut Tx) {
        if let Some(month) = month_in(self) {
            month.leave_years(chosen);
            if chosen.is_some() {
                self.popup_says();
            }
            tx.focus(TABLE, false);
        }
    }

    fn day_key(&mut self, event: &KeyEvent, tx: &mut Tx) -> bool {
        if event.key == Key::Enter {
            self.popup_says();
            self.close_popup(tx);
            return true;
        }
        let moved = month_in(self).is_some_and(|month| month.press(&event.key));
        if moved {
            self.popup_says();
        }
        moved
    }

    fn year_key(&mut self, event: &KeyEvent, tx: &mut Tx) -> bool {
        let Some(years) = month_in(self).and_then(|month| month.years.as_mut()) else {
            return false;
        };
        let chosen = years.month;
        match event.key {
            Key::Enter => self.pick_month(Some(chosen), tx),
            Key::Escape => self.pick_month(None, tx),
            _ => return years.press(&event.key),
        }
        true
    }

    fn clock_key(&mut self, at: usize, event: &KeyEvent, tx: &mut Tx) -> bool {
        let Some(column) = column_in(self, at) else {
            return false;
        };
        let last = column.count() - 1;
        match event.key {
            Key::Up => column.step(-1),
            Key::Down => column.step(1),
            Key::Home => column.choose(0),
            Key::End if column.part == Part::Hour12 => column.choose(0),
            Key::End => column.choose(last),
            Key::Left if at > 0 => tx.focus(column_key(at - 1), false),
            Key::Right => tx.focus(column_key(at + 1), false),
            Key::Left => {}
            Key::Enter => {
                self.popup_says();
                self.close_popup(tx);
            }
            _ => return false,
        }
        if !matches!(event.key, Key::Left | Key::Right) {
            self.popup_says();
        }
        true
    }

    /// Moves on what is on its way. True when the window has to be drawn again.
    pub fn move_popup(&mut self, tx: &mut Tx) -> bool {
        let clock = self.clock;
        let Some(month) = month_in(self) else {
            return false;
        };
        let moved = month.moves();
        month.weeks.step(clock);
        if let Some(years) = &mut month.years {
            years.step(clock);
        }
        if month.moves() {
            tx.request_poll();
        }
        moved
    }
}

struct Look {
    ground: Color,
    line: Color,
    text: Color,
    /// A day of another month.
    faint: Color,
    chosen: Color,
    on_chosen: Color,
    /// What is under the pointer: its ground, its line, and its text where that changes.
    hover: Color,
    hover_line: Color,
    hover_text: Option<Color>,
    /// The ring in what is chosen while the keys go there.
    ring: (f32, Color),
    /// The same in the clock, that is also there without the focus in the dark.
    clock_ring: Color,
    today: Color,
    link: Color,
    link_hover: Color,
    button_hover: Color,
    year: Color,
    year_ground: Color,
}

fn focus_color() -> Color {
    Color::srgb(0xe5_97_00)
}

impl Look {
    fn of(dark: bool) -> Self {
        let (white, black) = (Color::WHITE, Color::BLACK);
        let blue = Color::srgb(0x00_75_ff);
        if dark {
            let ground = Color::srgb(0x3b_3b_3b);
            let pale = Color::srgb(0xd1_e6_ff);
            Self {
                ground,
                line: Color::srgb(0x85_85_85),
                text: white,
                faint: white,
                chosen: Color::srgb(0x99_c8_ff),
                on_chosen: ground,
                hover: pale,
                hover_line: white,
                hover_text: Some(ground),
                ring: (1.0, white),
                clock_ring: white,
                today: Color::srgb(0x76_76_76),
                link: Color::srgb(0x99_c8_ff),
                link_hover: pale,
                button_hover: Color::srgb(0x54_54_54),
                year: white,
                year_ground: ground,
            }
        } else {
            let text = Color::srgb(0x10_10_10);
            let link = Color::srgb(0x00_78_d4);
            Self {
                ground: white,
                line: Color::srgb(0xbf_bf_bf),
                text,
                faint: Color::srgb(0x76_76_76),
                chosen: blue,
                on_chosen: white,
                hover: blue.alpha(0.3),
                hover_line: black,
                hover_text: None,
                ring: (2.0, focus_color()),
                clock_ring: text,
                today: Color::srgb(0x76_76_76),
                link,
                link_hover: link,
                button_hover: blue.alpha(0.3),
                year: black,
                year_ground: Color::srgb(0xef_ef_ef),
            }
        }
    }
}

fn style(t: &Theme, size: f32, bold: bool) -> TextStyle {
    TextStyle {
        family: Family::Named("Arial"),
        features: "",
        ..t.lined(size, if bold { 700.0 } else { 400.0 }, size)
    }
}

/// A text in the middle of a box.
fn letters(content: impl Into<String>, style: TextStyle, color: Color, group: Option<Color>) -> El {
    let line = text(content.into())
        .font(style)
        .color(color)
        .nowrap()
        .smoothed();
    group.map_or(line.clone(), |group| {
        line.group_color(group)
            .group_motion(Anim::INSTANT, Anim::INSTANT)
    })
}

/// What can be pressed. The pointer shows it with a ground and a line.
fn cell(
    t: &Theme,
    key: impl Into<String>,
    name: impl Into<String>,
    (hover, line): (Color, Color),
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    pressable(t, key, name, press)
        .no_focus_ring()
        .hover_group_pointer()
        .border(1.0, Color::TRANSPARENT)
        .hover_fill(hover)
        .hover_border(line)
}

/// A button of Chromium: a press gives it the focus.
fn button(
    t: &Theme,
    key: &str,
    name: &str,
    ground: Color,
    line: Color,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    cell(t, key, name, (ground, line), press)
        .focus_on_press()
        .focus_ring(2.0, -2.0, focus_color())
        .focus_ring_radius(4.0)
}

/// The triangle beside the month, and the arrows. Their boxes are square.
static TRIANGLE: Icon = Icon {
    name: "TRIANGLE",
    view: 7.0,
    body: r#"<path fill="currentColor" d="M0 1h7L3.5 5z"/>"#,
};
static ARROW_UP: Icon = Icon {
    name: "ARROW_UP",
    view: 16.0,
    body: r#"<path fill="currentColor" d="M14.6484 8.10156L8.5 1.95312V16H7.5V1.95312L1.35156 8.10156L0.648438 7.39844L8 0.046875L15.3516 7.39844L14.6484 8.10156Z"/>"#,
};
static ARROW_DOWN: Icon = Icon {
    name: "ARROW_DOWN",
    view: 16.0,
    body: r#"<path fill="currentColor" d="M15.3516 8.60156L8 15.9531L0.648438 8.60156L1.35156 7.89844L7.5 14.0469V0H8.5V14.0469L14.6484 7.89844L15.3516 8.60156Z"/>"#,
};

fn wide(content: &str, style: TextStyle) -> f32 {
    css(rune::text::measure(content, &[], style, None).0)
}

/// The room for the month over the days.
const TITLE_ROOM: f32 = TABLE_WIDTH - 80.0;

/// Whether the long name of every month has room there, with the last year that Chromium knows.
fn long_months(style: TextStyle) -> bool {
    let months = (1..=12).filter_map(|month| NaiveDate::from_ymd_opt(262_142, month, 1));
    months
        .map(|month| language::day(month, language::MONTH_AND_YEAR))
        .all(|name| wide(&name, style) + 12.0 <= TITLE_ROOM)
}

fn head(t: &Theme, look: &Look, month: &Month, [_, _, choose, next, back]: [&str; 5]) -> El {
    let bold = style(t, 12.0, true);
    let form = if long_months(bold) {
        language::MONTH_AND_YEAR
    } else {
        language::SHORT_MONTH_AND_YEAR
    };
    let name = language::day(month.day, form);
    let ink = if t.dark { Color::WHITE } else { Color::BLACK };
    let long = wide(&name, bold);
    let label = format!("{name}, {choose}");
    let mut title = pressable(t, "popup-title", label, |s, tx| {
        s.show_years();
        tx.focus(YEARS, false);
    })
    .focus_on_press()
    .focus_ring(2.0, -1.0, focus_color())
    .focus_ring_radius(4.0)
    .absolute(EDGE, EDGE)
    .size(long + 12.0, 24.0);
    let mut head = el().absolute(0.0, 0.0).size(MONTH_SIZE.0, EDGE + 24.0);
    if month.years.is_some() {
        let ink = if t.dark {
            ink
        } else {
            Color::srgb(0x10_10_10).alpha(0.9)
        };
        title = title
            .disabled(true)
            .opacity(0.7)
            .child(title_letters(&name, bold, ink, long));
    } else {
        title = title.child(title_letters(&name, bold, ink, long));
        let arrow = |key: &'static str, name: &str, sign, by: i32, left| {
            let turn = move |s: &mut State, _: &mut Tx| {
                s.turn_month(by);
                s.popup_says();
            };
            button(t, key, name, look.button_hover, look.hover_line, turn)
                .help(name)
                .on_pressing_change(move |s: &mut State, on, tx| {
                    s.hold_arrow(on.then_some(by), tx);
                })
                .absolute(left, EDGE)
                .size(DAY, 24.0)
                .child(
                    el().absolute(6.0, 5.0)
                        .child(icon(sign, 16.0).color(look.text)),
                )
        };
        let right = EDGE + TABLE_WIDTH - DAY;
        head = head
            .child(arrow("popup-back", back, &ARROW_UP, -1, right - DAY - 4.0))
            .child(arrow("popup-next", next, &ARROW_DOWN, 1, right));
    }
    head.child(title)
}

fn title_letters(name: &str, bold: TextStyle, ink: Color, long: f32) -> El {
    el().size(long + 12.0, 24.0)
        .child(
            el().absolute(0.0, 0.0)
                .size(long, 24.0)
                .center()
                .child(letters(name, bold, ink, None)),
        )
        .child(
            el().absolute(long + 4.0, 9.0)
                .child(icon(&TRIANGLE, 7.0).color(ink)),
        )
}

fn days(s: &State, t: &Theme, look: &Look, month: &Month) -> El {
    let plain = style(t, 12.0, false);
    let weekday = |at: u32| {
        let day = dates::add(month.origin(), i64::from(at));
        let name = language::narrow_weekday(day);
        el().absolute(EDGE + at as f32 * DAY, TABLE_TOP + 1.0)
            .size(DAY, DAY)
            .center()
            .child(letters(
                name,
                plain,
                if t.dark { Color::WHITE } else { Color::BLACK },
                None,
            ))
    };
    let top = month.weeks.now.floor();
    let first = (top / f64::from(DAY)).floor();
    let shift = (first * f64::from(DAY) - top) as f32;
    let start = month.origin() + Days::new(7 * first.max(0.0) as u64);
    let shown = (0..7 * 7).map(|at| {
        let day = dates::add(start, at);
        let chosen = day == month.day;
        let name = language::day(day, language::DATE);
        let hover = if chosen {
            (look.chosen, Color::TRANSPARENT)
        } else {
            (look.hover, look.hover_line)
        };
        let same = dates::month_start(day) == dates::month_start(month.day);
        let (color, group) = if chosen {
            (look.on_chosen, None)
        } else {
            (if same { look.text } else { look.faint }, look.hover_text)
        };
        let number = letters(day.day().to_string(), style(t, 12.0, chosen), color, group);
        let button = cell(t, format!("popup-{day}"), name, hover, move |s, tx| {
            s.pick_day(day, tx);
        })
        .focusable(false)
        .checked(chosen)
        .absolute((at % 7) as f32 * DAY, ((at / 7) as f32).mul_add(DAY, shift))
        .size(DAY, DAY)
        .radius(2.0)
        .child(
            el().absolute(0.0, 2.0)
                .size(DAY, 26.0)
                .center()
                .child(number),
        );
        let today = day == s.now.date();
        if chosen {
            let button = button.fill(look.chosen);
            let (width, ring) = look.ring;
            if month.focused {
                button.border(width, ring).hover_border(ring)
            } else if today {
                button.border(1.0, look.today).hover_border(look.today)
            } else {
                button
            }
        } else if today {
            button.border(1.0, look.today)
        } else {
            button
        }
    });
    let table = el()
        .key(TABLE)
        .role("grid")
        .absolute(EDGE, TABLE_TOP + 29.0)
        .size(TABLE_WIDTH, WEEKS * DAY)
        .clip_x()
        .clip_y()
        .focusable(true)
        .focus_on_press()
        .no_focus_ring()
        .on_press(|_: &mut State, _: &mut Tx| {})
        .on_mount(|_: &mut State, tx: &mut Tx| tx.focus(TABLE, false))
        .on_focus_change(|s: &mut State, on, _| {
            if let Some(month) = month_in(s) {
                month.focused = on;
            }
        })
        .on_key(|s: &mut State, event: &KeyEvent, tx: &mut Tx| s.day_key(event, tx))
        .on_wheel(|s: &mut State, wheel: WheelEvent, _: &mut Tx| {
            if let Some(month) = month_in(s) {
                month.weeks.jump(scrolled(month.weeks.now, wheel).max(0.0));
            }
            true
        })
        .children(shown);
    el().absolute(0.0, 0.0)
        .size(MONTH_SIZE.0, MONTH_SIZE.1)
        .children((0..7).map(weekday))
        .child(table)
}

/// Chromium turns its own lists ten times as slowly as a page.
fn scrolled(now: f64, wheel: WheelEvent) -> f64 {
    (now - f64::from(wheel.dy) / 10.0).floor()
}

fn links(t: &Theme, look: &Look, [today, clear, ..]: [&'static str; 5]) -> [El; 2] {
    let plain = style(t, 12.0, false);
    let link = |key, name: &str, press: fn(&mut State, &mut Tx)| {
        button(t, key, name, look.button_hover, look.hover_line, press)
            .size(wide(name, plain) + 2.0, 20.0)
            .center()
            .pt(4.0)
            .child(letters(name, plain, look.link, Some(look.link_hover)))
    };
    let top = MONTH_SIZE.1 - 33.0;
    let clear = link("popup-clear", clear, |s, tx| {
        if let Some(field) = s.popup.as_ref().map(|popup| popup.field) {
            s.set_moment(field, Moment::date(None, Order::here()));
        }
        s.close_popup(tx);
    });
    let now = link("popup-today", today, |s, tx| {
        let today = s.now.date();
        s.pick_day(today, tx);
    });
    let right = MONTH_SIZE.0 - 21.0 - wide(today, plain) - 2.0;
    [clear.absolute(21.0, top), now.absolute(right, top)]
}

fn years_view(s: &State, t: &Theme, look: &Look, years: &Years) -> El {
    // The bar has a line on its left side in the dark.
    let bar = if t.dark { 15.0 } else { 14.0 };
    let width = YEARS_WIDTH - bar;
    let plain = style(t, 12.0, false);
    let this = dates::month_start(s.now.date());
    let months = |row: i32| {
        (0..12u32).filter_map(move |at| {
            let month = NaiveDate::from_ymd_opt(row + 1, at + 1, 1)?;
            let chosen = month == years.month;
            let color = if chosen { look.on_chosen } else { look.text };
            let name = language::day(month, language::SHORT_MONTH);
            let full = language::day(month, language::MONTH_AND_YEAR);
            let pick = move |s: &mut State, tx: &mut Tx| s.pick_month(Some(month), tx);
            let button = cell(
                t,
                format!("popup-{month}"),
                full,
                (look.hover, look.hover_line),
                pick,
            )
            .focusable(false)
            .checked(chosen)
            .absolute((at % 4) as f32 * width / 4.0, 26.0 + (at / 4) as f32 * 34.0)
            .size(width / 4.0, 34.0)
            .radius(2.0)
            .center()
            .child(letters(
                name,
                style(t, 12.0, chosen),
                color,
                look.hover_text,
            ));
            Some(if chosen {
                let (width, ring) = look.ring;
                button
                    .fill(look.chosen)
                    .border(width, ring)
                    .hover_border(ring)
            } else if month == this {
                button.border(1.0, look.today)
            } else {
                button
            })
        })
    };
    let rows = years.rows().map(|(row, top)| {
        let line = el()
            .absolute(0.0, 24.0)
            .size(width, 1.0)
            .fill(Color::srgb(0xce_ce_ce));
        let name = letters((row + 1).to_string(), plain, look.year, None);
        let label = pressable(t, format!("popup-year-{}", row + 1), "", move |s, _| {
            if let Some(years) = month_in(s).and_then(|month| month.years.as_mut())
                && years.open != row
            {
                years.unfold(row);
            }
        })
        .label((row + 1).to_string())
        .focusable(false)
        .size(width, 24.0)
        .pl(8.0)
        .items_center()
        .fill(look.year_ground)
        .child(name);
        let height = years.height(row);
        let tall = height > YEAR;
        // The ground of an open year is white under its name, in the dark as well.
        let gap = el().absolute(0.0, 25.0).size(width, 1.0).fill(Color::WHITE);
        el().absolute(0.0, top.floor() as f32)
            .size(width, height as f32)
            .clip_x()
            .clip_y()
            .fill(look.ground)
            .child(label)
            .child(line)
            .children(tall.then_some(gap))
            .children(tall.then(|| months(row)).into_iter().flatten())
    });
    let thumb = el()
        .absolute(bar - 12.0, years.thumb.now as f32 + 2.0)
        .size(4.0, PULL as f32)
        .fill(Color::srgb(0xd8_d8_d8));
    let bar = el()
        .key("popup-pull")
        .absolute(width, 0.0)
        .size(bar, YEARS_HEIGHT as f32)
        .on_drag(|s: &mut State, drag: &mut Drag, tx: &mut Tx| {
            let clock = tx.clock();
            if let Some(years) = month_in(s).and_then(|month| month.years.as_mut()) {
                years.pulled(drag, clock);
                tx.request_poll();
            }
        })
        .child(thumb);
    el().key(YEARS)
        .role("grid")
        .absolute(EDGE, TABLE_TOP)
        .size(YEARS_WIDTH, YEARS_HEIGHT as f32)
        .clip_x()
        .clip_y()
        .focusable(true)
        .focus_on_press()
        .no_focus_ring()
        .on_press(|_: &mut State, _: &mut Tx| {})
        .on_mount(|_: &mut State, tx: &mut Tx| tx.focus(YEARS, false))
        .on_key(|s: &mut State, event: &KeyEvent, tx: &mut Tx| s.year_key(event, tx))
        .on_wheel(|s: &mut State, wheel: WheelEvent, _: &mut Tx| {
            if let Some(years) = month_in(s).and_then(|month| month.years.as_mut()) {
                let to = Years::held(scrolled(years.list.now, wheel));
                years.list.jump(to);
            }
            true
        })
        .children(rows)
        .child(bar)
}

fn month_view(s: &State, t: &Theme, look: &Look, month: &Month) -> El {
    let labels = language::date_labels();
    let body = el().child(head(t, look, month, labels));
    match &month.years {
        Some(years) => body.child(years_view(s, t, look, years)),
        None => body
            .child(days(s, t, look, month))
            .children(links(t, look, labels)),
    }
    .size(MONTH_SIZE.0, MONTH_SIZE.1)
    .radius(2.0)
}

fn column_view(t: &Theme, look: &Look, clock: &Clock, at: usize) -> El {
    let column = &clock.columns[at];
    let focused = clock.at == Some(at);
    let lines = column.lines().into_iter().map(|(value, top)| {
        let chosen = value == column.chosen;
        let label = column.label(value);
        let (color, group) = if chosen {
            (look.on_chosen, None)
        } else {
            (look.text, look.hover_text)
        };
        let ground = if chosen { look.chosen } else { look.hover };
        let ring = if chosen && (focused || t.dark) {
            look.clock_ring
        } else {
            Color::TRANSPARENT
        };
        let key = format!("{}-{value}", column_key(at));
        let pick = move |s: &mut State, _: &mut Tx| {
            if let Some(column) = column_in(s, at) {
                column.chosen = value;
            }
            s.popup_says();
        };
        let line = cell(t, key, label.as_str(), (ground, ring), pick)
            .role("option")
            .focusable(false)
            .checked(chosen)
            .border(2.0, ring)
            .absolute(0.0, top)
            .size(CELL_WIDTH, CELL)
            .radius(2.0)
            .center()
            .child(letters(label, style(t, 14.0, chosen), color, group));
        if chosen { line.fill(ground) } else { line }
    });
    let key = column_key(at);
    let snap = ["popup-hours", "popup-minutes", "popup-half"][at];
    el().key(key.clone())
        .role("listbox")
        .label(column.part.name())
        .absolute(4.0 + at as f32 * 56.0, 4.0)
        .size(CELL_WIDTH, CLOCK_HEIGHT)
        .clip_x()
        .clip_y()
        .focusable(true)
        .focus_on_press()
        .no_focus_ring()
        .on_press(|_: &mut State, _: &mut Tx| {})
        .on_focus_change(move |s: &mut State, on, _| {
            if let Some(Popup {
                shows: Shows::Clock(clock),
                ..
            }) = &mut s.popup
            {
                if on {
                    clock.at = Some(at);
                } else if clock.at == Some(at) {
                    clock.at = None;
                }
            }
        })
        .on_mount(move |_: &mut State, tx: &mut Tx| {
            if focused {
                tx.focus(key.clone(), false);
            }
        })
        .on_key(move |s: &mut State, event: &KeyEvent, tx: &mut Tx| s.clock_key(at, event, tx))
        .on_wheel(move |s: &mut State, wheel: WheelEvent, tx: &mut Tx| {
            let Some(column) = column_in(s, at) else {
                return false;
            };
            if column.part != Part::Half && wheel.dy != 0.0 {
                column.down = wheel.dy < 0.0;
                column.top -= wheel.dy;
                let settle = move |s: &mut State, _: &mut Tx| {
                    if let Some(column) = column_in(s, at) {
                        column.settle();
                    }
                };
                s.after(1000, snap, settle, tx);
            }
            true
        })
        .children(lines)
}

fn clock_view(t: &Theme, look: &Look, clock: &Clock) -> El {
    let columns = (0..clock.columns.len()).map(|at| column_view(t, look, clock, at));
    el().size((clock.columns.len() as f32).mul_add(56.0, 4.0), 260.0)
        .children(columns)
}

pub fn view(s: &State, t: &Theme) -> Option<El> {
    let popup = s.popup.as_ref()?;
    let look = Look::of(t.dark);
    let content = match &popup.shows {
        Shows::Month(month) => month_view(s, t, &look, month),
        Shows::Clock(clock) => clock_view(t, &look, clock),
    };
    let card = content
        .key("popup")
        .role("dialog")
        .label(popup.field.name())
        .cursor(Cursor::Default)
        .fill(look.ground)
        .border(1.0, look.line)
        .on_key(|s: &mut State, event: &KeyEvent, tx: &mut Tx| {
            match event.key {
                Key::Escape => s.popup_escape(tx),
                Key::Tab => s.popup_tab(event.mods.shift, tx),
                _ => return false,
            }
            true
        })
        .on_focus_within_change(|s: &mut State, on, tx| {
            if !on {
                s.popup_left(tx);
            }
        })
        // It lies over the form, but the rest of the form stays there for a press.
        .modal_exempt(true)
        .anchored_rect(popup.from, Side::Bottom, Align::Start, 0.0)
        .anchored_margin(0.0)
        .anchored_round()
        .transition(Transition::none())
        .instant_changes();
    Some(shadowed(card, window_shadow(t.dark)))
}

/// The shadow that macOS gives to a small window, as measured: one below it, and thin lines around it.
fn window_shadow(dark: bool) -> Vec<Shadow> {
    let (below, lines): (f32, &[(f32, f32)]) = if dark {
        (0.306, &[(0.5, 0.82), (1.0, 0.16)])
    } else {
        (0.2235, &[(0.5, 0.185), (1.0, 0.098), (1.5, 0.012)])
    };
    let black = |part| Color::BLACK.alpha(part);
    let lines = lines
        .iter()
        .map(|(width, part)| shadow(0.0, 0.0, *width, black(*part), false));
    lines
        .chain([shadow(4.0, 15.5, 0.0, black(below), false)])
        .collect()
}
