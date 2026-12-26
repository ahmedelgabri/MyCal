//! MyCal's week view in Rune, to compare with the same view in MyCal Next.
//! `MYCAL_RUNE_DATA` names a folder with a copy of `events.db` and `calendars.json`.

#![forbid(unsafe_code)]

mod bench;
mod copies;
mod data;
mod dates;
mod editing;
mod keys;
mod layout;
mod meeting;
mod model;
mod prefs;
mod sky;
mod sources;
mod theme;

use std::rc::Rc;

use chrono::{Datelike, Days, Duration, Local, NaiveDate, NaiveDateTime, Timelike};
use rune::tok::{Family, TextStyle};
use rune::{App, AppSpec, Color, Cursor, Cx, Drag, El, Key, KeyEvent, Phase, ScrollPos, Tx, col, el, memo, oklch, row, text};

use bench::Bench;
use data::{Event, Store};
use layout::Placement;

/// The window of the benchmark in `scripts/measure/compare.ts`.
const SIZE: (f32, f32) = (1280.0, 820.0);
const GRID: &str = "grid";
const TOOLBAR: f32 = 44.0;
const AXIS: f32 = 52.0;
const DAY_HEAD: f32 = 46.0;
const LANE: f32 = 22.0;
const HOUR: f32 = 48.0;
const DAY: f32 = HOUR * 24.0;
/// The title and time of an event, as EVENT_HEADER_PX in `src/renderer/overlap-layout.ts`.
const EVENT_HEADER: f32 = 40.0;
/// Days that can be scrolled to on each side of today's week.
const REACH: i32 = 1400;
const WEEK: i32 = 7;
/// Days drawn on each side of the visible week, as in MyCal Next.
const BUFFER: i32 = 10;
/// The drawn days move along when fewer than this many are left on one side.
const MARGIN: i32 = 3;

#[derive(Clone, Copy)]
struct Theme {
    dark: bool,
    canvas: Color,
    side: Color,
    text: Color,
    text_2: Color,
    text_3: Color,
    line: Color,
    now: Color,
}

fn theme(dark: bool) -> Theme {
    let pick = |light, night| Color::srgb(if dark { night } else { light });
    Theme {
        dark,
        canvas: pick(0xfbfcfd, 0x12151c),
        side: pick(0xf2f5f9, 0x171b24),
        text: pick(0x1a2231, 0xe8ecf4),
        text_2: pick(0x586377, 0xa1abbc),
        text_3: pick(0x8a94a6, 0x6c7789),
        line: pick(0xe2e7ee, 0x262c39),
        now: pick(0xee5b3c, 0xff7a5c),
    }
}

const fn style(size: f32, weight: f32, line_height: f32) -> TextStyle {
    TextStyle {
        size,
        weight,
        family: Family::Sans,
        line_height,
        tracking: 0.0,
        variations: "",
        features: "'tnum' 1",
        optical_size: rune::OpticalSize::Auto,
        italic: false,
    }
}
const HEADING: TextStyle = style(17.0, 600.0, 22.0);
const BUTTON: TextStyle = style(13.0, 500.0, 18.0);
const WEEKDAY: TextStyle = style(11.0, 500.0, 14.0);
const DATE: TextStyle = style(16.0, 600.0, 20.0);
const HOUR_LABEL: TextStyle = style(11.0, 400.0, 14.0);
const TITLE: TextStyle = style(12.0, 600.0, 14.4);
const TIME: TextStyle = style(11.0, 400.0, 13.2);

struct Dragged {
    key: Rc<str>,
    by: Duration,
}

pub struct State {
    store: Store,
    events: Vec<Event>,
    /// Counts changes to `events`: the memoized days are drawn again.
    revision: u64,
    /// Where dropped events are now. Only in memory.
    moved: std::collections::HashMap<Rc<str>, Duration>,
    /// Day 0 of the scrolled content.
    origin: NaiveDate,
    now: NaiveDateTime,
    /// The first drawn day and the first visible one, counted from `origin`.
    drawn: i32,
    shown: i32,
    day_width: f32,
    dragged: Option<Dragged>,
    placed: bool,
    bench: Option<Bench>,
}

impl State {
    fn open(dir: &std::path::Path, now: NaiveDateTime, bench: Option<Bench>) -> Self {
        let today = now.date();
        let monday = today - Days::new(today.weekday().num_days_from_monday().into());
        let mut state = Self {
            store: Store::open(dir).expect("a folder with events.db and calendars.json"),
            events: vec![],
            revision: 0,
            moved: Default::default(),
            origin: monday - Duration::days(REACH.into()),
            now,
            drawn: REACH - BUFFER,
            shown: REACH,
            day_width: day_width(SIZE.0),
            dragged: None,
            placed: false,
            bench,
        };
        state.load();
        state
    }

    fn date(&self, day: i32) -> NaiveDate {
        self.origin + Duration::days(day.into())
    }

    fn drawn_days(&self) -> std::ops::Range<i32> {
        self.drawn..self.drawn + WEEK + 2 * BUFFER
    }

    fn load(&mut self) {
        let days = self.drawn_days();
        self.events = self.store.events(self.date(days.start), self.date(days.end)).expect("the cache can be read");
        for event in &mut self.events {
            if let Some(&by) = self.moved.get(&event.key) {
                event.start += by;
                event.end += by;
            }
        }
        self.revision += 1;
    }

    /// Follows the scrolling. Returns whether the view has to be built again.
    fn scrolled_to(&mut self, day: i32) -> bool {
        let title = self.heading();
        self.shown = day;
        let left = day - self.drawn;
        if left < MARGIN || left > 2 * BUFFER - MARGIN {
            self.drawn = day - BUFFER;
            self.load();
            return true;
        }
        title != self.heading()
    }

    fn heading(&self) -> String {
        self.date(self.shown + WEEK / 2).format("%B %Y").to_string()
    }

    fn go_to(&mut self, day: i32, tx: &mut Tx) {
        let day = day.clamp(0, 2 * REACH);
        self.scrolled_to(day);
        tx.scroll_to_x(GRID, day as f32 * self.day_width);
        tx.instant();
    }

    /// The Monday of the week that is on screen, moved by `weeks`.
    fn go_by(&mut self, weeks: i32, tx: &mut Tx) {
        self.go_to((self.shown + WEEK / 2).div_euclid(WEEK) * WEEK + weeks * WEEK, tx);
    }

    fn drag(&mut self, key: &Rc<str>, drag: &Drag, tx: &mut Tx) {
        let by = layout::dragged(drag.dx, drag.dy, self.day_width, HOUR);
        match drag.phase {
            Phase::Down => tx.live_only(),
            Phase::Move => {
                let before = self.dragged.as_ref().map_or(Duration::zero(), |d| d.by);
                if by == before {
                    tx.live_only();
                } else {
                    self.dragged = Some(Dragged { key: Rc::clone(key), by });
                }
            }
            Phase::Up => {
                self.dragged = None;
                // The last move and the release can come in one frame: only the release is sure to be here.
                if !drag.cancelled() && by != Duration::zero() {
                    self.drop_event(key, by);
                }
            }
        }
        tx.instant();
    }

    fn drop_event(&mut self, key: &Rc<str>, by: Duration) {
        let Some(event) = self.events.iter_mut().find(|e| e.key == *key) else { return };
        event.start += by;
        event.end += by;
        *self.moved.entry(Rc::clone(key)).or_insert(Duration::zero()) += by;
        self.revision += 1;
    }
}

fn day_width(window: f32) -> f32 {
    ((window - AXIS) / WEEK as f32).floor()
}

fn times(start: NaiveDateTime, end: NaiveDateTime) -> String {
    format!("{} – {}", start.format("%H:%M"), end.format("%H:%M"))
}

/// The colors of a card: `oklch(from color 0.36 min(c, 0.13) h)` for the text, a tint for the back.
fn card_colors(color: Color, t: Theme) -> (Color, Color) {
    let [_, a, b, _] = color.to_oklab();
    let ink = oklch(if t.dark { 0.87 } else { 0.36 }, a.hypot(b).min(0.13), b.atan2(a).to_degrees());
    (t.canvas.mix(color, 0.2), ink)
}

struct Look {
    past: bool,
    lifted: bool,
    ghost: bool,
}

fn card(event: &Event, width: f32, height: f32, look: Look, t: Theme) -> El {
    // Paler colors, not opacity: a card under this one must not show through it.
    let faded = |c: Color| if look.past { c.mix(t.canvas, 0.4) } else { c };
    let (tint, ink) = card_colors(event.color, t);
    let (tint, ink, edge) = (faded(tint), faded(ink), faded(event.color));
    let free = !event.busy || event.declined;
    let time = times(event.start, event.end);
    let short = height < 30.0;
    let mut title = text(event.title.clone()).font(TITLE).color(ink);
    if event.declined {
        title = title.strike(0, event.title.len(), None);
    }
    let words = if short {
        title.truncate()
    } else {
        let lines = ((height - 6.0 - TIME.line_height) / TITLE.line_height).floor().max(1.0);
        title.wrap().max_lines(lines as usize)
    };
    let mut body = col().w((width - 15.0).max(0.0)).child(words);
    if !short {
        body = body.child(text(time.clone()).font(TIME).color(ink.alpha(0.74)).truncate());
    }
    el().size(width, height)
        .radius(7.0)
        .fill(if free { t.canvas } else { tint })
        .border(if free { 1.0 } else { 1.5 }, if free { edge.mix(t.canvas, 0.55) } else { t.canvas })
        .shadow(6.0, 16.0, if look.lifted { event.color.alpha(0.45) } else { event.color.alpha(0.0) })
        .opacity(if look.ghost { 0.35 } else { 1.0 })
        .clip_rounded(7.0)
        .child(el().absolute(3.0, 4.0).size(3.0, (height - 8.0).max(4.0)).radius(2.0).fill(edge))
        .child(body.absolute(11.0, if short { ((height - TITLE.line_height) / 2.0).max(0.0) } else { 3.0 }))
        .cursor(Cursor::Pointer)
        .role("button")
        .label(format!("{}, {}, {}", event.title, time, event.calendar))
}

fn draggable(card: El, key: &Rc<str>) -> El {
    let id = Rc::clone(key);
    card.key(key.to_string())
        .focusable(true)
        .on_drag(move |s: &mut State, drag: &mut Drag, tx: &mut Tx| s.drag(&id, drag, tx))
}

struct Placed<'a> {
    event: &'a Event,
    span: layout::Span,
    at: Placement,
}

fn placed_on(s: &State, day: NaiveDate) -> Vec<Placed<'_>> {
    let (events, spans): (Vec<&Event>, Vec<layout::Span>) = s
        .events
        .iter()
        .filter(|e| !e.in_all_day_row)
        .filter_map(|e| Some((e, layout::on_day(e.start, e.end, day)?)))
        .unzip();
    let places = layout::place_overlaps(&spans, EVENT_HEADER / HOUR * 60.0);
    let mut placed: Vec<Placed> =
        events.into_iter().zip(spans).zip(places).map(|((event, span), at)| Placed { event, span, at }).collect();
    placed.sort_by_key(|p| (p.at.depth, p.at.column));
    placed
}

fn day_column(s: &State, day: i32, t: Theme) -> El {
    let date = s.date(day);
    let width = s.day_width;
    let weekend = date.weekday().num_days_from_monday() > 4;
    let off = |from: f32, to: f32| el().absolute(0.0, from * HOUR).size(width, (to - from) * HOUR).fill(t.side);
    let mut column = el().absolute(day as f32 * width, 0.0).size(width, DAY).role("group").label(date.format("%A %-d %B").to_string());
    column = if weekend { column.child(off(0.0, 24.0)) } else { column.child(off(0.0, 9.0)).child(off(18.0, 24.0)) };
    column = column
        .children((1..24).map(|hour| el().absolute(0.0, hour as f32 * HOUR).size(width, 1.0).fill(t.line)))
        .child(el().size(1.0, DAY).fill(t.line));
    column.children(placed_on(s, date).into_iter().map(|p| {
        let (left, card_width) = p.at.across(width - 6.0);
        let top = p.span.start / 60.0 * HOUR;
        let height = ((p.span.end - p.span.start) / 60.0 * HOUR).max(16.0);
        let ghost = s.dragged.as_ref().is_some_and(|d| d.key == p.event.key);
        let look = Look { past: p.event.end < s.now, lifted: false, ghost };
        draggable(card(p.event, card_width, height, look, t), &p.event.key).absolute(left + 2.0, top)
    }))
}

/// The card under the pointer. The original stays in its place, so the gesture keeps its element.
fn dragged_card(s: &State, t: Theme) -> Option<El> {
    let dragged = s.dragged.as_ref()?;
    let mut event = s.events.iter().find(|e| e.key == dragged.key)?.clone();
    event.start += dragged.by;
    event.end += dragged.by;
    let day = (event.start.date() - s.origin).num_days() as f32;
    let top = event.start.time().num_seconds_from_midnight() as f32 / 3600.0 * HOUR;
    let height = ((event.end - event.start).num_minutes() as f32 / 60.0 * HOUR).max(16.0);
    let look = Look { past: false, lifted: true, ghost: false };
    let lifted = card(&event, s.day_width - 6.0, height, look, t);
    Some(lifted.key("dragged").a11y_hidden().absolute(day * s.day_width + 2.0, top))
}

fn now_line(s: &State, t: Theme) -> El {
    let day = (s.now.date() - s.origin).num_days() as f32;
    let top = s.now.time().num_seconds_from_midnight() as f32 / 3600.0 * HOUR;
    let days = s.drawn_days();
    el().absolute(days.start as f32 * s.day_width, top - 4.0)
        .size(days.len() as f32 * s.day_width, 8.0)
        .a11y_hidden()
        .child(el().absolute(0.0, 3.5).size(days.len() as f32 * s.day_width, 1.0).fill(t.now.alpha(0.35)))
        .child(el().absolute((day - days.start as f32) * s.day_width, 3.0).size(s.day_width, 2.0).fill(t.now))
        .child(el().absolute((day - days.start as f32) * s.day_width - 4.0, 0.0).size(8.0, 8.0).radius(4.0).fill(t.now))
}

fn day_head(s: &State, day: i32, t: Theme) -> El {
    let date = s.date(day);
    let today = date == s.now.date();
    let number = text(date.day().to_string()).font(DATE).color(if today { t.canvas } else { t.text });
    let number = el().h(26.0).min_w(26.0).px(4.0).radius(13.0).center().child(number);
    row().absolute(day as f32 * s.day_width, 0.0)
        .size(s.day_width, DAY_HEAD)
        .center()
        .gap(6.0)
        .child(text(date.format("%a").to_string()).font(WEEKDAY).color(if today { t.now } else { t.text_2 }))
        .child(if today { number.fill(t.now) } else { number })
}

fn all_day_card(s: &State, event: &Event, span: (i32, i32), lane: usize, t: Theme) -> El {
    let (tint, ink) = card_colors(event.color, t);
    let width = (span.1 - span.0) as f32 * s.day_width - 6.0;
    el().key(event.key.to_string())
        .absolute(span.0 as f32 * s.day_width + 2.0, DAY_HEAD + lane as f32 * LANE)
        .size(width, LANE - 2.0)
        .radius(5.0)
        .fill(if event.busy { tint } else { t.canvas })
        .border(1.0, if event.busy { tint } else { event.color.mix(t.canvas, 0.55) })
        .role("button")
        .label(format!("{}, all day, {}", event.title, event.calendar))
        .child(row().w_full().px(7.0).pt(2.8).child(text(event.title.clone()).font(TITLE).color(ink).truncate().max_w(width - 14.0).sticky_left(AXIS + 7.0)))
}

fn all_day(s: &State) -> Vec<(&Event, (i32, i32))> {
    let events = s.events.iter().filter(|e| e.in_all_day_row);
    let day = |t: NaiveDateTime| (t.date() - s.origin).num_days() as i32;
    let last = |e: &Event| (e.end - Duration::seconds(1)).max(e.start);
    events.map(|e| (e, (day(e.start), day(last(e)) + 1))).collect()
}

fn header(s: &State, total: f32, t: Theme) -> El {
    let all_day = all_day(s);
    let lanes = layout::lanes(&all_day.iter().map(|(_, span)| *span).collect::<Vec<_>>());
    let height = header_height(&lanes);
    let days = el().absolute(AXIS, 0.0).size(total - AXIS, height)
        .children(s.drawn_days().map(|day| day_head(s, day, t)))
        .children(all_day.iter().zip(&lanes).map(|(&(event, span), &lane)| all_day_card(s, event, span, lane, t)));
    row().size(total, height).fill(t.canvas)
        .child(el().key("corner").sticky_left(0.0).size(AXIS, height).fill(t.canvas))
        .child(days)
        .child(el().absolute(0.0, height - 1.0).size(total, 1.0).fill(t.line))
}

fn header_height(lanes: &[usize]) -> f32 {
    DAY_HEAD + lanes.iter().max().map_or(0, |lane| lane + 1) as f32 * LANE + 4.0
}

fn hours(t: Theme) -> El {
    el().size(AXIS, DAY).fill(t.canvas).a11y_hidden().children((1..24).map(|hour| {
        row().absolute(0.0, hour as f32 * HOUR - 7.0).size(AXIS - 8.0, 14.0).justify_end()
            .child(text(format!("{hour:02}:00")).font(HOUR_LABEL).color(t.text_3))
    }))
}

fn button(key: &'static str, label: &'static str, t: Theme, press: fn(&mut State, &mut Tx)) -> El {
    el().key(key).h(28.0).px(10.0).radius(7.0).border(1.0, t.line).hover(t.text.alpha(0.06)).center()
        .role("button").label(key).focusable(true)
        .on_press(press)
        .child(text(label).font(BUTTON).color(t.text))
}

fn toolbar(s: &State, t: Theme) -> El {
    row().h(TOOLBAR).w_full().px(14.0).gap(8.0).items_center()
        .child(text(s.heading()).font(HEADING).color(t.text).role("heading"))
        .child(el().grow(1.0))
        .child(button("Previous", "‹", t, |s, tx| s.go_by(-1, tx)))
        .child(button("Today", "Today", t, |s, tx| s.go_to(REACH, tx)))
        .child(button("Next", "›", t, |s, tx| s.go_by(1, tx)))
}

fn view(s: &State, cx: &mut Cx<State>) -> El {
    let t = theme(cx.env().system_dark);
    let day_width = day_width(cx.window_size().0);
    if day_width != s.day_width {
        // The first frame, or a new window size: `resized` stores the width and the view runs again.
        return col().w_full().h_full().fill(t.canvas).key("sizing").on_layout_tx(resized);
    }
    let total = AXIS + (2 * REACH + WEEK) as f32 * day_width;
    let dragged = |day: i32| s.dragged.as_ref().is_some_and(|d| {
        s.events.iter().any(|e| e.key == d.key && e.start.date() <= s.date(day) && e.end.date() >= s.date(day))
    });
    let days = el().size(total - AXIS, DAY)
        .children(s.drawn_days().map(|day| {
            memo(format!("day-{day}"), (s.revision, day_width.to_bits(), t.dark, dragged(day)), || day_column(s, day, t))
        }))
        .child(now_line(s, t))
        .children(dragged_card(s, t));
    let content = col().size(total, header_height(&layout::lanes(&all_day(s).iter().map(|(_, span)| *span).collect::<Vec<_>>())) + DAY)
        .child(memo("header", (s.revision, day_width.to_bits(), t.dark), || header(s, total, t)).sticky_top(0.0))
        .child(row().child(memo("hours", t.dark, || hours(t)).sticky_left(0.0)).child(days));
    col().w_full().h_full().fill(t.canvas)
        .child(toolbar(s, t))
        .child(el().key(GRID).w_full().grow(1.0).scroll_xy().role("grid").label("Week").on_scroll_offset_state(scrolled).child(content))
}

fn resized(s: &mut State, rect: [f32; 4], tx: &mut Tx) {
    s.day_width = day_width(rect[2]);
    s.placed = false;
    tx.instant();
}

fn scrolled(s: &mut State, at: ScrollPos, tx: &mut Tx) {
    if !s.placed {
        s.placed = true;
        // As MyCal: this week, from 07:30.
        tx.scroll_to_instant(GRID, s.shown as f32 * s.day_width, 7.5 * HOUR);
        tx.instant();
        return;
    }
    if s.scrolled_to((at.offset[0] / s.day_width).round() as i32) {
        tx.instant();
    } else {
        tx.live_only();
    }
}

fn on_key(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    match &event.key {
        Key::Left => s.go_by(-1, tx),
        Key::Right => s.go_by(1, tx),
        Key::Text(typed) if typed == "t" => s.go_to(REACH, tx),
        _ => return false,
    }
    true
}

fn open() -> State {
    let dir = std::env::var_os("MYCAL_RUNE_DATA").expect("MYCAL_RUNE_DATA names the folder with the copied data");
    State::open(dir.as_ref(), Local::now().naive_local(), Bench::from_env())
}

fn spec() -> AppSpec<State> {
    AppSpec {
        fonts: &[
            include_bytes!("../../../node_modules/@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2"),
            include_bytes!("../../../node_modules/@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-ext-wght-normal.woff2"),
        ],
        families: ("Schibsted Grotesk Variable", "ui-monospace"),
        setup: Some(bench::setup),
        poll: Some(bench::poll),
        on_key: Some(on_key),
        ..AppSpec::new("MyCal Rune", SIZE, open, view)
    }
}

fn main() {
    rune::prewarm_gpu();
    App::new(spec()).on_ready(|_| bench::first_frame()).run();
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    use rune::{Env, Runtime};

    /// A folder with one calendar and one event, on Wednesday 30 December 2026 from 10:00 to 11:00.
    fn fixture(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("mycal-rune-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("calendars.json"), r##"[{"sourceId":"s","title":"Work","color":"#3257d6"}]"##).unwrap();
        let at = |hour| Local.with_ymd_and_hms(2026, 12, 30, hour, 0, 0).unwrap();
        let event = serde_json::json!({
            "id": "e", "sourceId": "s", "title": "Standup", "allDay": false, "busy": true,
            "start": at(10).to_rfc3339(), "end": at(11).to_rfc3339(),
        });
        let db = rusqlite::Connection::open(dir.join("events.db")).unwrap();
        db.execute_batch("CREATE TABLE IF NOT EXISTS events(source_id, id, start_ms, end_ms, data)").unwrap();
        db.execute(
            "INSERT INTO events VALUES('s', 'e', ?1, ?2, ?3)",
            rusqlite::params![at(10).timestamp_millis(), at(11).timestamp_millis(), event.to_string()],
        )
        .unwrap();
        dir
    }

    fn window(name: &str) -> Runtime<State> {
        let dir = fixture(name);
        let now = NaiveDate::from_ymd_opt(2026, 12, 29).unwrap().and_hms_opt(9, 30, 0).unwrap();
        let state = State::open(&dir, now, None);
        std::fs::remove_dir_all(dir).unwrap();
        let mut rt = Runtime::new(state, view, SIZE, Env { system_dark: false, scale: 2.0 });
        frames(&mut rt);
        rt
    }

    fn frames(rt: &mut Runtime<State>) {
        for _ in 0..4 {
            rt.frame(1.0 / 60.0);
        }
    }

    #[test]
    fn dragging_an_event_moves_it_by_a_day_and_half_an_hour() {
        let mut rt = window("drag");
        let (x, y) = rt.find("s|e").expect("the event is on screen");
        rt.pointer_down(x, y);
        rt.pointer_move(x + rt.state.day_width, y + 10.0);
        frames(&mut rt);
        assert!(rt.state.dragged.is_some());
        rt.pointer_up(x + rt.state.day_width, y + HOUR / 2.0);
        frames(&mut rt);
        assert_eq!(rt.state.events[0].start.to_string(), "2026-12-31 10:30:00");
        let (dropped_x, dropped_y) = rt.find("s|e").expect("the event is still on screen");
        assert_eq!((dropped_x - x, dropped_y - y), (rt.state.day_width, HOUR / 2.0));
    }

    #[test]
    fn far_scrolling_and_back_keeps_the_events() {
        let mut rt = window("scroll");
        for _ in 0..6 {
            press(&mut rt, "Next");
        }
        assert!(rt.find("s|e").is_none());
        assert_eq!(rt.state.heading(), "February 2027");
        press(&mut rt, "Today");
        assert!(rt.find("s|e").is_some());
        assert_eq!(rt.state.heading(), "December 2026");
    }

    fn press(rt: &mut Runtime<State>, key: &str) {
        let (x, y) = rt.find(key).expect("the button is on screen");
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        frames(rt);
    }
}
