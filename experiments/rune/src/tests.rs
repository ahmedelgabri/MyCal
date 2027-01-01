//! The window as a person uses it: with the pointer and the keys, over a bridge that keeps what the
//! window asks for. The tests give the answers.

use std::sync::Arc;

use chrono::{NaiveDate, NaiveDateTime, Timelike};
use rune::{Env, Key, KeyEvent, Mods, PointerButton, Runtime};
use serde_json::{Value, json};

use crate::api::testing::Recorder;
use crate::dates;
use crate::form::When;
use crate::grid::View;
use crate::moving::Slot;
use crate::prefs::{LOCAL_ZONE, Prefs, ThemeName, ZoneColumn};
use crate::state::{self, Inbox, State};
use crate::theme::Theme;
use crate::year;

const FRAME: f64 = 1.0 / 60.0;

struct Window {
    rt: Runtime<State>,
    asked: Recorder,
    inbox: Arc<Inbox>,
}

/// Friday 20 November 2026.
fn at(hour: u32, minute: u32) -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, 11, 20)
        .and_then(|day| day.and_hms_opt(hour, minute, 0))
        .expect("a time")
}

fn day(month: u32, day: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(2026, month, day).expect("a day")
}

fn event(title: &str, hour: u32, more: &Value) -> Value {
    let mut event = json!({
        "id": title,
        "sourceId": "google:lena/work",
        "title": title,
        "start": dates::wire(at(hour, 0)),
        "end": dates::wire(at(hour + 1, 0)),
        "allDay": false,
        "busy": true,
        "recurring": false,
        "editable": true,
    });
    for (key, value) in more.as_object().into_iter().flatten() {
        event[key] = value.clone();
    }
    event
}

/// One Google account with two calendars.
fn accounts() -> Value {
    let calendar = |id: &str, title: &str| json!({ "id": id, "title": title, "color": "#3b78e7", "writable": true, "canInvite": true, "canMove": true });
    let account = json!({
        "id": "google:lena",
        "provider": "google",
        "email": "lena@studio.example",
        "calendars": [calendar("google:lena/work", "Work"), calendar("google:lena/home", "Home")],
    });
    json!({ "accounts": [account], "errors": [] })
}

impl Window {
    /// A window that knows no calendars yet.
    fn before_the_lists() -> Self {
        let mut window = Self::just_opened();
        window.answer("listAccounts", json!({ "accounts": [] }));
        window
    }

    /// Before the calendars that were kept at the last start.
    fn just_opened() -> Self {
        let (asked, inbox) = (Recorder::default(), Arc::new(Inbox::default()));
        let stored = json!({
            "settings": { "animations": "off" },
            "view": "timeGridWeek",
        });
        let stored = stored.as_object().cloned().unwrap_or_default();
        let mut state = State::new(
            std::rc::Rc::new(asked.clone()),
            Arc::clone(&inbox),
            Prefs::from_values(stored),
            Some(at(11, 30)),
        );
        state.open();
        let mut rt = Runtime::new(state, crate::view, (1280.0, 820.0), Env::new(false, 2.0));
        rt.poll = Some(state::poll);
        rt.on_key = Some(crate::on_key);
        Self { rt, asked, inbox }
    }

    /// The week with these events, at 11:30.
    fn new(events: &Value) -> Self {
        let mut window = Self::before_the_lists();
        window.answer("listAccounts", accounts());
        window.answer("listFeeds", json!([]));
        window.answer("events", json!({ "events": events, "errors": [] }));
        window
    }

    /// Draws until nothing waits.
    fn draw(&mut self) {
        for _ in 0..4 {
            self.rt.frame(FRAME);
        }
    }

    /// Answers the first request with this name, and gives what it asked.
    fn answer(&mut self, name: &str, answer: Value) -> Vec<Value> {
        let asked = self.asked.take(name);
        let asked = asked.unwrap_or_else(|| panic!("nothing asked for {name}"));
        self.inbox.push((asked.reader)(Ok(answer)));
        self.draw();
        asked.args
    }

    fn refuse(&mut self, name: &str, message: &str) -> Vec<Value> {
        let asked = self.asked.take(name);
        let asked = asked.unwrap_or_else(|| panic!("nothing asked for {name}"));
        self.inbox.push((asked.reader)(Err(message.into())));
        self.draw();
        asked.args
    }

    fn asks_for(&self, name: &str) -> bool {
        self.asked.0.borrow().iter().any(|asked| asked.name == name)
    }

    /// The middle of what has this key, name or text. The last one stands on top.
    fn place(&self, what: &str) -> Option<(f32, f32)> {
        let elements = self.rt.elements();
        let found = elements.iter().rev().find(|one| {
            let names = [&one.key, &one.accessible_name, &one.text];
            names.into_iter().any(|name| name.as_deref() == Some(what))
        })?;
        let [x, y, width, height] = found.rect;
        Some((x + width / 2.0, y + height / 2.0))
    }

    fn texts(&self) -> Vec<String> {
        let elements = self.rt.elements();
        elements.into_iter().filter_map(|one| one.text).collect()
    }

    fn shows(&self, what: &str) -> bool {
        self.place(what).is_some()
    }

    fn click(&mut self, what: &str) {
        let place = self.place(what);
        let (x, y) =
            place.unwrap_or_else(|| panic!("the window has no {what}: {:?}", self.texts()));
        self.click_at(x, y);
    }

    fn click_at(&mut self, x: f32, y: f32) {
        self.rt.pointer_move(x, y);
        self.rt.pointer_down(x, y);
        self.rt.frame(FRAME);
        self.rt.pointer_up(x, y);
        self.draw();
    }

    fn right_click(&mut self, slot: Slot) {
        let (x, y) = self.spot(slot);
        self.rt.pointer_move(x, y);
        self.rt.button_down(x, y, PointerButton::Secondary);
        self.rt.frame(FRAME);
        self.rt.button_up(x, y, PointerButton::Secondary);
        self.draw();
    }

    /// A place in the window over this half hour, or over this day in the row of whole days.
    fn spot(&self, slot: Slot) -> (f32, f32) {
        let [left, top, width, height] = self.rt.state.calendar_place();
        let mut places = (0..(height / 4.0) as usize)
            .flat_map(|y| (0..(width / 10.0) as usize).map(move |x| (x, y)))
            .map(|(x, y)| (left + x as f32 * 10.0, top + y as f32 * 4.0));
        places
            .find(|(x, y)| self.rt.state.slot_at([*x, *y]) == Some(slot))
            .map(|(x, y)| (x + 20.0, y + 4.0))
            .unwrap_or_else(|| panic!("{slot:?} is not in view"))
    }

    /// How far down the window the line of this time is.
    fn top_of(&self, time: NaiveDateTime) -> f32 {
        let (x, y) = self.spot(Slot {
            at: time,
            all_day: false,
        });
        let over = |y: f32| {
            self.rt
                .state
                .slot_at([x, y])
                .is_some_and(|slot| slot.at < time)
        };
        (0..)
            .map(|step| y - step as f32 * 0.5)
            .find(|y| over(*y))
            .unwrap_or(y)
    }

    /// Presses on one place and moves to another, without letting go.
    fn pull(&mut self, from: (f32, f32), to: (f32, f32)) {
        self.rt.pointer_move(from.0, from.1);
        self.rt.pointer_down(from.0, from.1);
        self.rt.frame(FRAME);
        for share in [0.5, 1.0] {
            let along = |from: f32, to: f32| from + (to - from) * share;
            self.rt
                .pointer_move(along(from.0, to.0), along(from.1, to.1));
            self.rt.frame(FRAME);
        }
        self.draw();
    }

    fn drag(&mut self, from: (f32, f32), to: (f32, f32)) {
        self.pull(from, to);
        self.rt.pointer_up(to.0, to.1);
        self.draw();
    }

    /// The first day in view.
    fn first_day(&self) -> String {
        self.rt.state.grid.in_view().0.to_string()
    }

    fn start_of(&self, title: &str) -> String {
        let mut events = self.rt.state.grid.events.iter();
        let event = events.find(|event| event.title == title);
        event.map(|event| event.start.clone()).unwrap_or_default()
    }

    fn write(&mut self, text: &str) {
        for letter in text.chars() {
            self.press(Key::Text(letter.to_string()));
        }
    }

    fn press(&mut self, key: Key) {
        self.press_with(key, Mods::default());
    }

    fn press_with(&mut self, key: Key, mods: Mods) {
        self.rt.key(KeyEvent { key, mods });
        self.draw();
    }
}

const COMMAND: Mods = Mods {
    shift: false,
    cmd: true,
    alt: false,
    ctrl: false,
    logo: false,
};

#[test]
fn a_new_event_is_sent_with_what_the_form_says() {
    let mut window = Window::new(&json!([]));
    window.click("new-event");
    window.write("Lunch");
    window.click("Add a guest");
    window.write("ada@studio.example,");
    window.press_with(Key::Enter, COMMAND);
    // The guest gets an email, so the form asks.
    assert!(!window.asks_for("createEvent"));
    window.click("Send");
    let args = window.answer("createEvent", json!(null));
    assert_eq!(args[0], "google:lena/work");
    let fields = &args[1];
    assert_eq!(fields["title"], "Lunch");
    assert_eq!(fields["start"], dates::wire(at(12, 0)));
    assert_eq!(fields["end"], dates::wire(at(13, 0)));
    assert_eq!(fields["guests"], json!(["ada@studio.example"]));
    // The window reads the events again.
    assert!(window.asks_for("events"));
}

#[test]
fn escape_asks_before_changes_are_lost() {
    let mut window = Window::new(&json!([]));
    window.click("new-event");
    window.press(Key::Escape);
    assert!(window.rt.state.asks.is_empty());

    window.click("new-event");
    window.write("Lunch");
    window.press(Key::Escape);
    assert!(window.shows("Discard your changes?"));
    window.press(Key::Escape);
    assert!(!window.shows("Discard your changes?"));
    assert_eq!(window.rt.state.asks.len(), 1);
    window.press(Key::Escape);
    window.click("Discard");
    assert!(window.rt.state.asks.is_empty());
}

#[test]
fn a_block_that_shows_something_else_is_made_before_the_old_one_goes() {
    let blocks = json!([{ "sourceId": "google:lena/home", "id": "old", "mode": "busy" }]);
    let mut window = Window::new(&json!([event("Dentist", 12, &json!({ "blocks": blocks }))]));
    let dentist = window.rt.state.grid.events[0].clone();
    window.rt.update(move |s, _| s.block_event(&dentist));
    window.draw();
    window.click("block-mode-google:lena/home-Details");
    window.click("Save changes");
    assert!(!window.asks_for("removeBlock"));
    let args = window.answer("blockEvent", json!(null));
    assert_eq!(args[2..], [json!("google:lena/home"), json!("details")]);
    let args = window.answer("removeBlock", json!(null));
    assert_eq!(args[0]["id"], "old");
    assert!(window.asks_for("events"));
}

#[test]
fn an_event_that_ends_before_it_starts_is_not_sent() {
    let mut window = Window::new(&json!([]));
    window.click("new-event");
    window.write("Lunch");
    window.click("StartTime-sign");
    window.click("popup-column-0-14");
    // The keys go back into the field, and stay there when a problem shows.
    window.press(Key::Enter);
    window.press(Key::Enter);
    assert!(window.shows("The event must end after it starts."));
    assert!(!window.asks_for("createEvent"));
    window.write("12");
    window.press(Key::Enter);
    let args = window.answer("createEvent", json!(null));
    assert_eq!(args[1]["start"], dates::wire(at(12, 0)));
}

impl Window {
    /// Lets this much time go by.
    fn wait(&mut self, seconds: f32) {
        for _ in 0..(seconds / FRAME as f32).ceil() as u32 {
            self.rt.frame(FRAME);
        }
        self.draw();
    }

    fn start_day(&self) -> Option<NaiveDate> {
        self.rt.state.moment(When::StartDate)?.day()
    }

    fn start_time(&self) -> Option<(u32, u32)> {
        let time = self.rt.state.moment(When::StartTime)?.clock()?;
        Some((time.hour(), time.minute()))
    }

    /// A new event for the 20th of November, with the month or the clock of a field open.
    fn with_popup(sign: &str) -> Self {
        let mut window = Self::new(&json!([]));
        window.click("new-event");
        window.click(sign);
        assert!(window.shows("popup"));
        window
    }
}

#[test]
fn an_arrow_that_is_held_down_counts_on_until_it_is_let_go() {
    let mut window = Window::new(&json!([]));
    window.click("new-event");
    window.rt.update(|s, _| {
        crate::form::draft(s).unwrap().form.repeat = crate::editing::Repeat::Custom;
    });
    window.draw();
    let every = |window: &mut Window| {
        let draft = crate::form::draft(&mut window.rt.state).unwrap();
        draft.form.every.text.parse::<u32>().unwrap()
    };
    window.click("form-every");
    let (x, y) = window.place("form-every-up").unwrap();
    window.rt.pointer_move(x, y);
    window.rt.pointer_down(x, y);
    window.wait(0.3);
    assert_eq!(every(&mut window), 2);
    window.wait(0.6);
    let held = every(&mut window);
    assert!((4..=8).contains(&held), "{held}");
    window.rt.pointer_up(x, y);
    window.draw();
    window.wait(0.5);
    assert_eq!(every(&mut window), held);
}

#[test]
fn a_date_is_chosen_from_the_month_with_the_keys() {
    let mut window = Window::with_popup("StartDate-sign");
    window.press(Key::Down);
    window.press(Key::Left);
    assert_eq!(window.start_day(), Some(day(11, 26)));
    window.press(Key::End);
    window.press(Key::PageDown);
    window.wait(0.4);
    assert!(window.shows("Dec 2026"));
    assert_eq!(window.start_day(), Some(day(12, 30)));
    // Escape first takes back what was chosen.
    window.press(Key::Escape);
    assert_eq!(window.start_day(), Some(day(11, 20)));
    window.press(Key::Escape);
    assert!(!window.shows("popup") && window.shows("Save"));
    // The keys go to the field again.
    window.press(Key::Up);
    assert_ne!(window.start_day(), Some(day(11, 20)));
}

#[test]
fn a_click_on_a_day_chooses_it_and_closes_the_month() {
    let mut window = Window::with_popup("StartDate-sign");
    window.click("popup-2026-11-24");
    window.wait(0.2);
    assert_eq!(window.start_day(), Some(day(11, 24)));
    assert!(!window.shows("popup"));
    window.click("StartDate-sign");
    window.click("popup-clear");
    assert_eq!(window.start_day(), None);
    window.click("StartDate-sign");
    window.click("popup-today");
    window.wait(0.2);
    assert_eq!(window.start_day(), Some(day(11, 20)));
}

#[test]
fn another_year_is_chosen_from_the_list_over_the_month() {
    let mut window = Window::with_popup("StartDate-sign");
    window.click("popup-next");
    assert_eq!(window.start_day(), Some(day(12, 20)));
    window.click("popup-title");
    window.click("popup-year-2027");
    window.wait(0.4);
    window.click("popup-2027-02-01");
    assert_eq!(window.start_day(), NaiveDate::from_ymd_opt(2027, 2, 20));
    assert!(window.shows("Feb 2027"));
    window.click("popup-title");
    window.press(Key::Down);
    window.press(Key::Enter);
    assert_eq!(window.start_day(), NaiveDate::from_ymd_opt(2027, 6, 20));
    window.click("popup-title");
    window.press(Key::Escape);
    assert!(window.shows("popup-days"));
}

#[test]
fn a_press_elsewhere_closes_the_month_and_does_its_own_work() {
    let mut window = Window::with_popup("StartDate-sign");
    window.click("StartDate-sign");
    assert!(!window.shows("popup"));
    window.click("StartDate-sign");
    assert!(window.shows("popup"));
    window.click("EndTime-sign");
    assert!(!window.shows("popup-days") && window.shows("popup-column-0"));
}

#[test]
fn a_time_goes_around_the_end_of_the_clock() {
    let mut window = Window::with_popup("StartTime-sign");
    let (hour, minute) = window.start_time().expect("a time");
    for _ in hour..24 {
        window.press(Key::Down);
    }
    assert_eq!(window.start_time(), Some((0, minute)));
    window.press(Key::Up);
    window.press(Key::Right);
    window.press(Key::End);
    assert_eq!(window.start_time(), Some((23, 59)));
    window.press(Key::Down);
    window.press(Key::Enter);
    assert_eq!(window.start_time(), Some((23, 0)));
    assert!(!window.shows("popup"));
}

fn half_hour(hour: u32, minute: u32) -> Slot {
    Slot {
        at: at(hour, minute),
        all_day: false,
    }
}

const FRIDAY: fn() -> Slot = || Slot {
    at: at(0, 0),
    all_day: true,
};

fn earlier(days: i64, slot: Slot) -> Slot {
    Slot {
        at: slot.at - chrono::Duration::days(days),
        ..slot
    }
}

#[test]
fn a_drag_over_free_time_makes_an_event_there() {
    let mut window = Window::new(&json!([]));
    let (from, to) = (
        window.spot(half_hour(15, 0)),
        window.spot(half_hour(13, 30)),
    );
    window.drag(from, to);
    window.write("Paint");
    window.press_with(Key::Enter, COMMAND);
    let fields = window.answer("createEvent", json!(null)).remove(1);
    assert_eq!(
        (&fields["start"], &fields["end"]),
        (
            &json!(dates::wire(at(13, 30))),
            &json!(dates::wire(at(15, 30)))
        )
    );
}

#[test]
fn two_clicks_on_free_time_make_an_hour() {
    let mut window = Window::new(&json!([]));
    let (x, y) = window.spot(half_hour(14, 0));
    for _ in 0..2 {
        assert!(window.rt.state.asks.is_empty());
        window.rt.pointer_down(x, y);
        window.rt.frame(FRAME);
        window.rt.pointer_up(x, y);
        window.rt.frame(FRAME);
    }
    window.draw();
    window.press_with(Key::Enter, COMMAND);
    let fields = window.answer("createEvent", json!(null)).remove(1);
    assert_eq!(
        (&fields["start"], &fields["end"]),
        (
            &json!(dates::wire(at(14, 0))),
            &json!(dates::wire(at(15, 0)))
        )
    );
}

#[test]
fn a_short_event_keeps_its_long_title_inside_the_card() {
    let title = "Planning the next release with the whole team";
    let meeting = event(title, 10, &json!({ "end": dates::wire(at(10, 30)) }));
    let window = Window::new(&json!([meeting]));
    let elements = window.rt.elements();
    let card = elements
        .iter()
        .find(|el| el.label.iter().any(|name| name.starts_with(title)))
        .expect("the event card");
    let words = elements
        .iter()
        .find(|el| el.text.as_deref() == Some(title))
        .expect("the title");
    let [x, _, width, _] = card.rect;
    let [left, _, visible, _] = words.visible;
    assert!(visible > 0.0);
    assert!(left + visible <= x + width);
}

#[test]
fn a_dragged_event_moves_by_half_hours_and_stays_there() {
    let mut window = Window::new(&json!([event("Review", 10, &json!({}))]));
    let from = window.spot(half_hour(10, 30));
    let to = window.spot(earlier(2, half_hour(14, 0)));
    window.drag(from, to);
    let moved = dates::wire(at(13, 30) - chrono::Duration::days(2));
    assert_eq!(window.start_of("Review"), moved);
    // What was read before the change is not shown over it.
    window.rt.state.load_events();
    let old = json!({ "events": [event("Review", 10, &json!({}))], "errors": [] });
    window.answer("events", old);
    assert_eq!(window.start_of("Review"), moved);
    let args = window.answer("updateEvent", json!([]));
    assert_eq!(args[0]["fields"]["start"], moved.as_str());
    assert_eq!(args[0]["previous"]["start"], dates::wire(at(10, 0)));
    assert!(window.asks_for("events"));
}

#[test]
fn a_calendar_that_is_dragged_changes_its_place_and_stays_shown() {
    let mut window = Window::new(&json!([]));
    let place = |window: &Window, name| window.place(name).unwrap_or_default();
    let (work, (x, y)) = (place(&window, "Work"), place(&window, "Home"));
    assert!(work.1 < y);
    window.drag(work, (x, y + 6.0));
    assert!(place(&window, "Work").1 > place(&window, "Home").1);
    assert!(window.rt.state.prefs.hidden.is_empty());
}

#[test]
fn a_calendar_dropped_where_it_cannot_be_slides_back() {
    let mut window = Window::new(&json!([]));
    let (x, y) = window.place("Work").unwrap_or_default();
    window.pull((x, y), (x - 300.0, y + 100.0));
    let top = |window: &Window| window.rt.app_drag_preview_rect().map(|rect| rect[1]);
    let dropped = top(&window).expect("a picture under the pointer");
    window.rt.pointer_up(x - 300.0, y + 100.0);
    window.draw();
    let halfway = top(&window).expect("a picture on its way back");
    assert!(halfway < dropped && halfway > dropped - 100.0);
    window.wait(0.4);
    assert_eq!(top(&window), None);
}

#[test]
fn an_event_goes_back_when_the_question_about_it_is_closed() {
    let mut window = Window::new(&json!([event("Review", 10, &json!({ "recurring": true }))]));
    let (from, to) = (window.spot(half_hour(10, 0)), window.spot(half_hour(14, 0)));
    window.drag(from, to);
    assert_eq!(window.start_of("Review"), dates::wire(at(14, 0)));
    window.press(Key::Escape);
    assert_eq!(window.start_of("Review"), dates::wire(at(10, 0)));
    assert!(!window.asks_for("updateEvent") && !window.rt.state.held());
}

#[test]
fn the_lower_edge_moves_the_end() {
    let mut window = Window::new(&json!([event("Review", 13, &json!({}))]));
    let (x, _) = window.spot(half_hour(14, 0));
    // The card ends a point over the line of the hour.
    let edge = (x, window.top_of(at(14, 0)) - 2.0);
    let to = window.spot(half_hour(15, 0));
    window.drag(edge, to);
    let args = window.answer("updateEvent", json!([]));
    assert_eq!(args[0]["fields"]["start"], dates::wire(at(13, 0)));
    assert_eq!(args[0]["fields"]["end"], dates::wire(at(15, 30)));
}

#[test]
fn whole_days_and_hours_change_into_each_other() {
    let day = json!({ "allDay": true, "start": "2026-11-20", "end": "2026-11-22" });
    let events = json!([event("Review", 13, &json!({})), event("Trip", 0, &day)]);
    let mut window = Window::new(&events);
    let (from, to) = (
        window.spot(half_hour(13, 0)),
        window.spot(earlier(3, FRIDAY())),
    );
    window.drag(from, to);
    let fields = window.answer("updateEvent", json!([])).remove(0)["fields"].take();
    assert_eq!(
        (&fields["allDay"], &fields["start"], &fields["end"]),
        (&json!(true), &json!("2026-11-17"), &json!("2026-11-18"))
    );
    window.answer("events", json!({ "events": events, "errors": [] }));
    let (from, to) = (window.spot(FRIDAY()), window.spot(half_hour(15, 0)));
    window.drag(from, to);
    let fields = window.answer("updateEvent", json!([])).remove(0)["fields"].take();
    assert_eq!(fields["start"], dates::wire(at(15, 0)));
    assert_eq!(fields["end"], dates::wire(at(16, 0)));
}

#[test]
fn a_drop_that_changes_nothing_sends_nothing() {
    let long = json!({ "end": dates::wire(at(20, 0) + chrono::Duration::days(2)) });
    let guest = json!({ "editable": false, "guestsCanModify": true });
    let mut window = Window::new(&json!([
        event("Review", 13, &json!({})),
        event("On call", 9, &long),
        event("Demo", 16, &guest),
    ]));
    let (review, away) = (
        window.spot(half_hour(13, 0)),
        window.spot(half_hour(14, 30)),
    );
    // Out and back.
    window.pull(review, away);
    window.rt.pointer_move(review.0, review.1);
    window.rt.frame(FRAME);
    window.rt.pointer_up(review.0, review.1);
    window.draw();
    // An event over days, dropped in the hours.
    let from = window.spot(FRIDAY());
    window.drag(from, away);
    // Someone else's event.
    let from = window.spot(half_hour(16, 0));
    window.drag(from, away);
    assert!(window.shows("To move this event for everyone, open it in Google Calendar."));
    assert!(!window.asks_for("updateEvent"));
    assert!(window.rt.state.asks.is_empty() && window.rt.state.details.is_none());
    assert!(!window.rt.state.held());
}

#[test]
fn a_press_that_moves_a_little_is_a_click() {
    let mut window = Window::new(&json!([event("Review", 13, &json!({}))]));
    let (x, y) = window.spot(half_hour(13, 0));
    window.drag((x, y), (x + 3.0, y + 2.0));
    assert!(window.rt.state.details.is_some());
}

#[test]
fn the_days_scroll_under_a_drag_at_their_edge() {
    let mut window = Window::new(&json!([]));
    let [left, top, width, height] = window.rt.state.calendar_place();
    let before = window.rt.state.scrolled;
    let x = left + width / 2.0;
    window.pull((x, top + height / 2.0), (x, top + height - 10.0));
    for _ in 0..60 {
        window.rt.frame(FRAME);
    }
    let after = window.rt.state.scrolled;
    let by = after[1] - before[1];
    assert!((100.0..300.0).contains(&by), "{by}");
    assert_eq!(after[0], before[0]);
}

#[test]
fn a_time_zone_name_dropped_on_another_takes_its_place() {
    let mut window = Window::new(&json!([]));
    let zone = |zone: &str| ZoneColumn {
        zone: zone.to_owned(),
        label: String::new(),
    };
    let shown = ["Asia/Tokyo", "Europe/Paris", LOCAL_ZONE];
    let shown = shown.map(zone).to_vec();
    window
        .rt
        .update(|s, _| s.change_settings(|settings| settings.zone_columns = shown));
    window.draw();
    let [from, to] = ["zone-0", "zone-2"].map(|key| window.place(key).expect("a zone name"));
    window.drag(from, to);
    let columns = &window.rt.state.prefs.settings.zone_columns;
    let zones: Vec<_> = columns.iter().map(|column| column.zone.as_str()).collect();
    assert_eq!(zones, ["Europe/Paris", LOCAL_ZONE, "Asia/Tokyo"]);
}

#[test]
fn a_calendar_dropped_on_another_takes_its_place() {
    let mut window = Window::new(&json!([]));
    let place = |window: &Window, id: &str| window.place(&format!("show-{id}")).expect("a row");
    let (work, home) = ("google:lena/work", "google:lena/home");
    let (from, to) = (place(&window, work), place(&window, home));
    window.drag(from, (to.0, to.1 + 6.0));
    assert!(place(&window, work).1 > place(&window, home).1);
    assert_eq!(window.rt.state.prefs.order, [home, work]);
}

#[test]
fn a_person_that_was_found_gets_a_calendar_in_the_sidebar() {
    let mut window = Window::new(&json!([]));
    window.click("person");
    window.write("jo");
    assert!(!window.asks_for("searchPeople"));
    window.rt.frame(0.1);
    let people = json!([{ "email": "jo@client.example" }, { "email": "jonas@studio.example", "name": "Jonas Berg" }]);
    assert_eq!(window.answer("searchPeople", people), ["jo"]);
    window.press(Key::Down);
    window.press(Key::Enter);
    let args = window.answer("lookUpPerson", json!(null));
    assert_eq!(args, [json!("jonas@studio.example"), json!(true)]);
    assert!(window.asks_for("listAccounts"));
    assert!(!window.shows("Jonas Berg"));
}

#[test]
fn an_account_goes_with_its_blocks_only_when_the_user_says_so() {
    let remove = |answer: &str| {
        let mut window = Window::new(&json!([]));
        window.click("Remove lena@studio.example");
        window.click("Remove");
        window.answer("blocksFromAccount", json!({ "count": 2, "batch": "b" }));
        window.click(answer);
        window.answer("removeAccount", json!(null))
    };
    assert_eq!(remove("Keep them"), [json!("google:lena"), json!(null)]);
    assert_eq!(remove("Delete them"), [json!("google:lena"), json!("b")]);
}

#[test]
fn reconnect_stays_at_the_edge_when_account_actions_appear() {
    let mut window = Window::before_the_lists();
    let mut list = accounts();
    list["errors"] = json!([{ "sourceId": "google:lena", "message": "Sign in again" }]);
    window.answer("listAccounts", list);
    let target = "Reconnect lena@studio.example";
    let (x, y) = window.place(target).unwrap();
    assert!(window.shows("lena@studio.example"));
    window.rt.pointer_move(x, y);
    window.draw();
    assert_eq!(window.place(target), Some((x, y)));
    let fold = "Hide the calendars of lena@studio.example";
    assert!(window.place(fold).unwrap().0 + 22.0 <= x);
    window.click(fold);
    window.rt.pointer_move(0.0, 0.0);
    window.draw();
    assert!(window.shows("Show the calendars of lena@studio.example"));
    assert_eq!(window.place(target), Some((x, y)));
    window.click(target);
    assert!(window.asks_for("reconnectAccount"));
}

#[test]
fn an_icloud_account_that_is_signed_out_takes_a_new_password() {
    let mut window = Window::new(&json!([]));
    let height = window.rt.state.calendar_size().1;
    window.rt.update(|s, _| s.load_accounts());
    let account = json!({ "id": "icloud:lena", "provider": "icloud", "email": "lena@home.example", "needsSignIn": true });
    window.answer("listAccounts", json!({ "accounts": [account] }));
    assert!(window.rt.state.calendar_size().1 < height);
    window.click("Sign in again");
    window.click("icloud-password");
    window.write("abcd-efgh");
    window.press(Key::Enter);
    let args = ["lena@home.example", "abcd-efgh", "icloud:lena"];
    assert_eq!(window.refuse("connectICloud", "Wrong password."), args);
    assert!(window.shows("Wrong password."));
    // The password is gone from the field, so there is nothing to send again.
    window.press(Key::Enter);
    assert!(!window.asks_for("connectICloud"));
}

#[test]
fn an_import_leaves_out_what_the_calendar_has_already() {
    let known = event("Lunch", 12, &json!({}));
    let import = |again: bool| {
        let mut window = Window::new(&json!([]));
        window.rt.update(|s, _| s.choose_import(None));
        let in_file = |title: &str, hour| {
            let mut event = event(title, hour, &json!({ "guests": 0, "uid": title }));
            event["extra"] = json!("kept");
            event
        };
        let events = [in_file("Lunch", 12), in_file("Dinner", 18)];
        window.answer(
            "chooseImportFile",
            json!({ "name": "a.ics", "events": events }),
        );
        window.answer("events", json!({ "events": [known.clone()] }));
        if again {
            window.click("Import them again");
        }
        window.click(if again {
            "Import 2 events"
        } else {
            "Import 1 event"
        });
        let args = window.answer("importEvents", json!({ "imported": 1, "failed": [] }));
        assert!(window.shows("Imported 1 event."));
        args
    };
    let args = import(false);
    assert_eq!(args[0], "google:lena/work");
    assert_eq!(
        (&args[1][0]["title"], &args[1][0]["extra"]),
        (&json!("Dinner"), &json!("kept"))
    );
    assert_eq!(
        (args[1].as_array().map(Vec::len), &args[2]),
        (Some(1), &json!([]))
    );
    let args = import(true);
    assert_eq!(
        (args[1].as_array().map(Vec::len), &args[2]),
        (Some(2), &json!(["Lunch"]))
    );
}

#[test]
fn a_refresh_reads_everything_once() {
    let mut window = Window::new(&json!([]));
    window.click("sync");
    window.click("sync");
    window.answer("refresh", json!(null));
    window.answer("listAccounts", json!({ "accounts": [] }));
    window.answer("listFeeds", json!([]));
    assert!(!window.asks_for("refresh"));
    assert_eq!(window.rt.state.refreshing, 1);
    window.rt.frame(0.6);
    window.draw();
    assert_eq!(window.rt.state.refreshing, 0);
}

#[test]
fn a_link_is_read_before_it_is_added() {
    let mut window = Window::new(&json!([]));
    window.click("add-account");
    window.click("way-link");
    // Letters go to the field of the new step, and none of them is a shortcut.
    window.write("webcal://club.example/m.ics");
    window.click("Check the link");
    let link = "webcal://club.example/m.ics";
    let found = json!({ "title": "Football", "events": 34, "next": "2026-12-05" });
    assert_eq!(window.answer("previewFeed", found.clone()), [link]);
    assert!(
        window
            .texts()
            .iter()
            .any(|text| text.starts_with("34 events"))
    );
    // Another address is another calendar: it is read again.
    window.click("flow-link");
    window.press(Key::End);
    window.write("2");
    window.click("Check the link");
    window.refuse("previewFeed", "No calendar there.");
    assert!(window.shows("No calendar there."));
    window.click("flow-link");
    window.press(Key::End);
    window.press(Key::Backspace);
    window.click("Check the link");
    window.answer("previewFeed", found);
    window.click("flow-color");
    window.click("color-#d50000");
    window.click("Add calendar");
    let feed = json!({ "id": "ics:new", "title": "Football", "host": "club.example" });
    // The name is the calendar's own, so it is not sent as one the user gave.
    assert_eq!(window.answer("addFeed", feed.clone()), [link, ""]);
    let color = window.answer("setCalendarColor", json!(null));
    assert_eq!(color, ["ics:new", "#d50000"]);
    window.answer("listFeeds", json!([feed]));
    assert!(!window.shows("flow-link"));
    assert!(window.shows("Football"));
}

#[test]
fn only_the_picked_calendars_of_a_new_account_show() {
    let mut window = Window::new(&json!([]));
    window.click("add-account");
    window.click("way-icloud");
    window.click("icloud-email");
    window.write("lena@home.example");
    window.click("icloud-password");
    window.write("abcd");
    window.press(Key::Enter);
    let account = json!({ "id": "icloud:lena", "email": "lena@home.example" });
    window.answer("connectICloud", account);
    let calendar = |title: &str| json!({ "id": format!("icloud:lena/{title}"), "title": title, "color": "#1e8e5a", "writable": true });
    let account = json!({
        "id": "icloud:lena",
        "provider": "icloud",
        "email": "lena@home.example",
        "calendars": [calendar("Family"), calendar("Garden")],
    });
    window.answer("listAccounts", json!({ "accounts": [account] }));
    window.click("pick-icloud:lena/Garden");
    window.click("Show 1 calendar");
    assert!(!window.shows("flow-calendars"));
    let hidden = &window.rt.state.prefs.hidden;
    assert!(hidden.contains("icloud:lena/Garden") && !hidden.contains("icloud:lena/Family"));
}

#[test]
fn an_answer_to_a_step_that_was_left_changes_nothing() {
    let mut window = Window::new(&json!([]));
    window.click("add-account");
    window.click("way-google");
    window.answer("googleClient", json!({ "source": "built-in" }));
    assert!(window.shows("Waiting for Google…"));
    window.click("flow-back");
    window.answer(
        "addAccount",
        json!({ "id": "google:new", "email": "new@studio.example" }),
    );
    assert!(window.shows("way-google"));
    assert!(!window.asks_for("listAccounts"));
}

#[test]
fn the_first_start_welcomes_once() {
    let mut window = Window::before_the_lists();
    window.answer("listAccounts", json!({ "accounts": [] }));
    assert!(!window.shows("Good morning"));
    window.answer("listFeeds", json!([]));
    assert!(window.shows("Good morning"));
    window.click("Not now");
    window.rt.update(|s, _| s.load_accounts());
    window.answer("listAccounts", json!({ "accounts": [] }));
    assert!(!window.shows("Good morning"));
}

#[test]
fn the_sidebar_bell_mutes_only_its_calendar_without_hiding_it() {
    let mut window = Window::new(&json!([]));
    window.answer("setNotifications", Value::Null);
    window.click("Turn notifications off for Work");
    let told = window.answer("setNotifications", Value::Null);
    assert_eq!(told[0]["muted"], json!(["google:lena/work"]));
    assert!(!window.rt.state.prefs.hidden.contains("google:lena/work"));
    window.click("Turn notifications on for Work");
    let told = window.answer("setNotifications", Value::Null);
    assert_eq!(told[0]["muted"], json!([]));
}

#[test]
fn a_switch_in_settings_is_kept_and_told() {
    let mut window = Window::new(&json!([]));
    window.answer("setNotifications", Value::Null);
    window.press_with(Key::Command(','), COMMAND);
    window.click("Notifications");
    window.click("notifications");
    assert!(!window.rt.state.prefs.settings.notifications);
    let told = window.answer("setNotifications", Value::Null);
    assert_eq!(told[0]["enabled"], false);
}

#[test]
fn automatic_updates_show_as_on_only_once_they_are_kept() {
    let mut window = Window::new(&json!([]));
    window.answer("setAutomaticUpdates", json!(false));
    window.press_with(Key::Command(','), COMMAND);
    window.click("checkForUpdates");
    assert!(!window.rt.state.prefs.settings.check_for_updates);
    window.refuse("setAutomaticUpdates", "The disk is full.");
    assert!(!window.rt.state.prefs.settings.check_for_updates);
    window.click("checkForUpdates");
    window.answer("setAutomaticUpdates", json!(true));
    assert!(window.rt.state.prefs.settings.check_for_updates);
}

#[test]
fn settings_say_that_a_check_for_an_update_is_running() {
    let mut window = Window::new(&json!([]));
    window.press_with(Key::Command(','), COMMAND);
    window.click("About");
    window.click("Check now");
    assert!(window.shows("Checking for updates…"));
    window.answer("checkForUpdate", Value::Null);
    assert!(window.shows("Up to date.") && !window.shows("Checking for updates…"));
}

#[test]
fn a_recorded_key_is_taken_from_the_action_that_had_it() {
    let mut window = Window::new(&json!([]));
    window.press_with(Key::Command(','), COMMAND);
    window.click("Shortcuts");
    window.click("shortcut-Today");
    window.press(Key::Escape);
    assert!(window.shows("shortcut-Today"), "Escape closed Settings");
    window.click("shortcut-Today");
    window.press(Key::Text("w".into()));
    window.press(Key::Escape);
    assert!(!window.shows("shortcut-Today"));

    window.press(Key::Text("j".into()));
    assert_eq!(window.first_day(), "2026-11-22");
    window.press(Key::Text("w".into()));
    assert_eq!(window.first_day(), "2026-11-15");
}

#[test]
fn secondary_calendar_follows_the_picked_day_and_changes_language() {
    let mut window = Window::new(&json!([]));
    window.press_with(Key::Command(','), COMMAND);
    window.click("Calendar");
    assert!(!window.shows("Hijri date language"));
    window.click("secondaryCalendar");
    window.click("Hijri (Umm al-Qura)");
    window.click("العربية");
    window.press(Key::Escape);
    window.click("month-2026-11-17");
    assert_eq!(window.first_day(), "2026-11-15");
    let year = window.place("١٤٤٨ هـ").expect("secondary year");
    let date = window.place("٧ جمادى الآخرة").expect("selected date");
    let first = window.place("month-2026-11-01").expect("first day");
    assert!(year.1 < date.1 && date.1 < first.1);
    assert!(window.shows("جمادى الآخرة ١٤٤٨ هـ"));
    window.write("m");
    assert!(window.shows("١ جمادى الآخرة"));
    assert!(window.shows("جمادى الأولى – جمادى الآخرة ١٤٤٨ هـ"));
    window.write("w");
    window.click("month-2026-11-17");
    window.click("next-month");
    assert_eq!(window.first_day(), "2026-12-13");
    window.press(Key::Text("d".into()));
    assert!(
        window
            .texts()
            .iter()
            .any(|label| label.contains("١٤٤٨ هـ") && label.contains("رجب"))
    );
}

#[test]
fn another_first_day_of_the_week_moves_the_days_in_view() {
    let mut window = Window::new(&json!([]));
    window.press_with(Key::Command(','), COMMAND);
    window.click("Calendar");
    window.click("Sunday");
    assert_eq!(window.first_day(), "2026-11-14");
    window.click("Saturday");
    assert_eq!(window.first_day(), "2026-11-13");
    window.click("Show weekends");
    assert_eq!(window.first_day(), "2026-11-16");
    window.press(Key::Escape);
    window.click("Next");
    assert_eq!(window.first_day(), "2026-11-23");
    window.press_with(Key::Command(','), COMMAND);
    window.click("Calendar");
    window.click("Show weekends");
    assert_eq!(window.first_day(), "2026-11-20");
}

#[test]
fn the_command_menu_goes_to_a_typed_date() {
    let mut window = Window::new(&json!([]));
    window.press_with(Key::Command('k'), COMMAND);
    window.write("2027-03-02");
    window.press(Key::Enter);
    assert!(!window.shows("command"));
    assert_eq!(window.first_day(), "2027-02-28");
}

#[test]
fn the_command_menu_lists_the_values_of_a_setting() {
    let mut window = Window::new(&json!([]));
    window.press_with(Key::Command('k'), COMMAND);
    window.write("time format");
    window.press(Key::Enter);
    assert!(window.shows("1:00 PM"));
    window.press(Key::Backspace);
    assert!(!window.shows("1:00 PM"));
    window.press(Key::Enter);
    window.press(Key::Down);
    window.press(Key::Enter);
    assert!(!window.rt.state.prefs.settings.use_24_hour);
    assert!(!window.shows("command"));
}

#[test]
fn the_command_menu_shows_the_calendar_of_a_typed_address() {
    let mut window = Window::new(&json!([]));
    window.press_with(Key::Command('k'), COMMAND);
    window.write("zzzz");
    window.answer("searchEvents", json!([]));
    while window.asks_for("searchEvents") {
        window.answer("searchEvents", json!([]));
    }
    window.press_with(Key::Command('a'), COMMAND);
    window.write("ada@studio.example");
    window.press(Key::Enter);
    let asked = window.answer("lookUpPerson", Value::Null);
    assert_eq!(asked[0], "ada@studio.example");
}

#[test]
fn a_saved_google_project_goes_on_to_the_sign_in() {
    let mut window = Window::new(&json!([]));
    window.press_with(Key::Command(','), COMMAND);
    window.answer("googleClient", json!({ "source": "none", "clientId": "" }));
    window.click("Accounts");
    window.click("google-project");
    window.answer("googleClient", json!({ "source": "none", "clientId": "" }));
    window.click("google-id");
    window.write("id");
    window.click("google-secret");
    window.write("secret");
    window.press(Key::Enter);
    let saved = window.answer("saveGoogleClient", Value::Null);
    assert_eq!(saved[0], json!({ "id": "id", "secret": "secret" }));

    assert!(!window.shows("google-project"));
    while window.asks_for("googleClient") {
        window.answer(
            "googleClient",
            json!({ "source": "saved", "clientId": "id" }),
        );
    }
    assert!(window.asks_for("addAccount"));
}

#[test]
fn the_kept_calendars_show_until_the_accounts_answer() {
    let mut window = Window::just_opened();
    assert_eq!(window.answer("listAccounts", accounts()), [json!(true)]);
    assert!(window.shows("Work"));
    assert_eq!(
        window.answer("listAccounts", json!({ "accounts": [] })),
        [] as [Value; 0]
    );
    assert!(!window.shows("Work"));
}

#[test]
fn a_list_that_fails_is_asked_for_again_three_times() {
    let mut window = Window::before_the_lists();
    for wait in [1.0, 2.0, 4.0] {
        window.refuse("listFeeds", "No answer");
        assert!(!window.asks_for("listFeeds"));
        window.rt.frame(wait + 0.1);
        window.draw();
    }
    assert!(!window.shows("No answer"));
    window.refuse("listFeeds", "No answer");
    assert!(window.shows("No answer"));
    window.rt.frame(10.0);
    window.draw();
    assert!(!window.asks_for("listFeeds"));
}

#[test]
fn only_the_last_answer_of_a_list_counts() {
    let mut window = Window::before_the_lists();
    window.rt.update(|s, _| s.load_accounts());
    window.answer("listAccounts", accounts());
    assert!(!window.shows("Work"));
    window.answer("listAccounts", accounts());
    assert!(window.shows("Work"));
}

#[test]
fn what_the_backend_tells_is_shown() {
    let mut window = Window::new(&json!([]));
    let tell = |window: &mut Window, channel: &'static str, value: Value| {
        window.rt.update(move |s, tx| s.heard(channel, value, tx));
        window.draw();
    };
    tell(&mut window, "events:changed", Value::Null);
    let lunch = event("Lunch", 12, &json!({}));
    window.answer("events", json!({ "events": [lunch], "errors": [] }));
    assert!(window.shows("Lunch"));
    tell(&mut window, "notice", json!("Lunch was moved."));
    assert!(window.shows("Lunch was moved."));
}

impl Window {
    /// What a screen reader knows of the last element with this name.
    fn told(&self, name: &str) -> rune::a11y::Node {
        let tree = self.rt.accessibility_tree();
        let named = |node: &rune::a11y::Node| node.label() == Some(name);
        let found = tree.nodes.into_iter().rev().find(|(_, node)| named(node));
        found.unwrap_or_else(|| panic!("nothing is named {name}")).1
    }
}

#[test]
fn a_screen_reader_hears_that_the_connection_changed_only_when_it_does() {
    let mut window = Window::new(&json!([]));
    let said = ["offline", "offline", "ok"].map(|state| {
        let status = json!({ "state": state, "message": "" });
        window
            .rt
            .update(move |s, tx| s.heard("sync:status-changed", status, tx));
        let said = window.rt.take_announcements().into_iter();
        said.map(|(words, _)| words).collect::<Vec<_>>()
    });
    assert_eq!(
        said,
        [vec!["Offline".into()], vec![], vec!["Connected".to_owned()]]
    );
}

#[test]
fn a_screen_reader_knows_the_list_under_a_field() {
    let mut window = Window::new(&json!([]));
    window.click("person");
    assert_eq!(
        window.told("Person's mail address").is_expanded(),
        Some(false)
    );
    window.write("jo");
    window.rt.frame(0.1);
    window.answer("searchPeople", json!([{ "email": "jo@client.example" }]));
    assert_eq!(
        window.told("Person's mail address").is_expanded(),
        Some(true)
    );
    assert!(window.shows("Suggested people"));
}

#[test]
fn a_link_opens_its_event() {
    let mut window = Window::new(&json!([]));
    let open = |window: &mut Window, id: &str, found: Value| {
        window.rt.update(|s, _| s.show_asked_event());
        window.draw();
        window.answer("takeEventToShow", Value::Null);
        let start = "2026-12-04T09%3A00%3A00.000Z";
        let link = format!("mycal-alpha://event?source=google%3Alena%2Fwork&id={id}&start={start}");
        window.answer("takeOpenedLink", json!(link));
        window.answer("events", json!({ "events": found, "errors": [] }));
    };
    // The one that was asked for when the window opened.
    window.answer("takeEventToShow", Value::Null);
    window.answer("takeOpenedLink", Value::Null);
    let day = |hour| dates::wire(at(hour, 0) + chrono::Duration::days(14));
    let review = event("Review", 9, &json!({ "start": day(9), "end": day(10) }));
    open(&mut window, "Review", json!([review]));
    window.answer("events", json!({ "events": [review], "errors": [] }));
    assert!(window.shows("Delete"));
    window.press(Key::Escape);
    open(&mut window, "gone", json!([]));
    assert!(window.shows("MyCal could not find the event of this link."));
}

#[test]
fn a_closed_window_opens_as_a_new_one() {
    let lunch = event("Lunch", 12, &json!({}));
    let mut window = Window::new(&json!([lunch]));
    let first_day = window.first_day();
    window.press_with(Key::Command(','), COMMAND);
    window.rt.state.substitutions.smart_quotes = true;
    window.rt.update(|s, tx| {
        s.go_to(s.now.date() + chrono::Duration::days(70), tx);
        s.close();
    });
    assert!(!window.asks_for("listFeeds"));
    window.rt.update(|s, _| s.open());
    window.draw();
    window.answer("listAccounts", accounts());
    window.answer("listFeeds", json!([]));
    assert_eq!(window.first_day(), first_day);
    assert!(!window.shows("Settings") && window.shows("Work"));
    // This belongs to the app's menu, not to the window.
    assert!(window.rt.state.substitutions.smart_quotes);
}

#[test]
fn the_dock_shows_the_icon_of_the_theme() {
    let mut window = Window::new(&json!([]));
    // The app starts with the one of Classic.
    assert!(!window.asks_for("setDockIcon"));
    let pick = |window: &mut Window, theme| {
        let change = |settings: &mut crate::prefs::Settings| settings.theme = theme;
        window.rt.update(|s, _| s.change_settings(change));
        window.draw();
        window.answer("setDockIcon", Value::Null)
    };
    let dial = pick(&mut window, crate::prefs::ThemeName::Dial);
    assert!(
        dial[0]
            .as_str()
            .is_some_and(|url| url.starts_with("data:image/png;base64,iVBOR"))
    );
    assert_ne!(pick(&mut window, crate::prefs::ThemeName::Classic), dial);
}

#[test]
fn the_hours_stay_where_they_are_when_the_sidebar_goes_and_the_window_grows() {
    let mut window = Window::new(&json!([event("Lunch", 12, &json!({}))]));
    let hours = window.rt.state.scrolled[1];
    assert!(hours > 0.0);
    window.click("sidebar-toggle");
    assert!(!window.shows("Calendars"));
    assert_eq!(window.rt.state.scrolled[1], hours);
    window.click("sidebar-toggle");
    assert!(window.shows("Calendars"));
    assert_eq!(window.rt.state.scrolled[1], hours);
    window.rt.set_viewport((1400.0, 900.0), 2.0);
    window.draw();
    assert_eq!(window.rt.state.window, (1400.0, 900.0));
    assert_eq!(window.rt.state.scrolled[1], hours);
}

/// A window in which things take the time they need to move.
fn lively(events: &Value) -> Window {
    let mut window = Window::new(events);
    let settings = &mut window.rt.state.prefs.settings;
    settings.animations = crate::prefs::Animations::On;
    assert!(window.rt.state.pace() > 0.0);
    window
}

#[test]
fn a_sidebar_that_turns_back_halfway_takes_half_the_time() {
    let pace = (1.0, rune::Easing::Linear);
    let mut side = crate::glide::Glide::default();
    side.step(100.0, pace, 0.0);
    side.step(100.0, pace, 0.4);
    assert!(side.step(0.0, pace, 0.4));
    side.step(0.0, pace, 0.6);
    assert!((side.now - 20.0).abs() < 0.01, "{}", side.now);
    assert!(!side.step(0.0, pace, 0.81));
}

#[test]
fn two_steps_right_after_each_other_go_two_weeks_on() {
    let mut window = lively(&json!([]));
    let first = window.rt.state.grid.in_view().0;
    window.rt.update(|s, tx| s.go_by(1, tx));
    window.rt.frame(FRAME);
    window.rt.frame(FRAME);
    assert!(window.rt.state.slide.now > 0.0);
    window.rt.update(|s, tx| s.go_by(1, tx));
    window.rt.frame(1.0);
    window.draw();
    assert_eq!(window.rt.state.slide.now, 0.0);
    let shown = window.rt.state.grid.in_view().0;
    assert_eq!(shown, first + chrono::Duration::days(14));
}

#[test]
fn the_row_of_whole_days_waits_until_the_days_rest() {
    let whole_day = |title: &str| {
        let day = json!({ "allDay": true, "start": "2026-11-24", "end": "2026-11-25" });
        event(title, 0, &day)
    };
    let days = ["One", "Two", "Three", "Four"].map(whole_day);
    let mut window = lively(&json!(days));
    let low = window.rt.state.row.now;
    let first = window.rt.state.grid.in_view().0;
    let to = crate::week::Measures::of(&window.rt.state).day * 3.0;
    let (x, y) = window.spot(half_hour(14, 0));
    window.rt.pointer_move(x, y);
    window.rt.wheel_xy(x, y, -to, 0.0);
    window.rt.frame(FRAME);
    window.rt.frame(FRAME);
    assert!(window.rt.state.grid.in_view().0 > first);
    assert_eq!(window.rt.state.row.now, low);
    window.rt.frame(0.2);
    window.rt.frame(1.0);
    assert!(window.rt.state.row.now > low);
}

#[test]
fn up_next_shows_only_in_the_half_hour_before_an_event() {
    let mut window = Window::new(&json!([event("Lunch", 12, &json!({}))]));
    for (now, shown) in [(at(11, 29), false), (at(11, 30), true), (at(12, 0), false)] {
        window.rt.update(move |s, _| {
            s.now = now;
            s.redraw();
        });
        window.draw();
        assert_eq!(window.shows("Up next"), shown, "at {now}");
    }
}

#[test]
fn what_is_next_today_shows_beside_other_months() {
    let lunch = event("Lunch", 12, &json!({}));
    let mut window = Window::new(&json!([lunch]));
    let far = |s: &mut State, tx: &mut rune::Tx| {
        s.go_to(s.now.date() + chrono::Duration::days(70), tx);
    };
    window.rt.update(far);
    window.draw();
    window.answer("events", json!({ "events": [], "errors": [] }));
    assert!(!window.shows("Lunch"));
    let asked = window.answer("events", json!({ "events": [lunch], "errors": [] }));
    assert_eq!(
        asked,
        [
            dates::wire(at(0, 0)),
            dates::wire(at(0, 0) + chrono::Duration::days(1))
        ]
    );
    assert!(window.shows("Up next") && window.shows("Lunch"));
    window.click("up-next");
    assert_eq!(window.first_day(), "2026-11-15");
}

impl Window {
    /// The days of the year in view that have a dot.
    fn dotted(&self) -> Vec<String> {
        let theme = Theme::new(ThemeName::Classic, false);
        let mut days: Vec<_> = year::dots(&self.rt.state, &theme).into_keys().collect();
        days.sort();
        days.iter().map(ToString::to_string).collect()
    }
}

#[test]
fn every_day_in_year_opens_from_its_secondary_number() {
    let mut window = Window::new(&json!([]));
    window.rt.update(|s, _| {
        s.change_settings(|settings| {
            settings.secondary_calendar = crate::secondary::Calendar::UmmAlQura;
            settings.hijri_language = crate::secondary::Language::Arabic;
        })
    });
    window.write("y");
    assert!(window.shows("١٤٤٧ هـ – ١٤٤٨ هـ"));
    assert!(window.shows("جمادى الأولى – جمادى الآخرة"));
    let days = window
        .rt
        .elements()
        .into_iter()
        .filter(|e| {
            e.key
                .as_deref()
                .is_some_and(|key| key.starts_with("open-day-"))
        })
        .collect::<Vec<_>>();
    assert_eq!(days.len(), 365);
    assert!(days.iter().all(|e| e.rect[3] >= 36.0));
    let (x, y) = window.place("open-day-2026-11-11").unwrap();
    let next = window.place("open-day-2026-11-18").unwrap();
    assert!(next.1 - y >= 46.0);
    let y = y + 11.0;
    assert!(window.rt.elements().iter().any(|e| {
        let [left, top, width, height] = e.rect;
        e.text.as_deref() == Some("١")
            && (left..left + width).contains(&x)
            && (top..top + height).contains(&y)
    }));
    window.click_at(x, y);
    assert_eq!(window.rt.state.grid.view, View::Day);
    assert_eq!(window.first_day(), "2026-11-11");
}

#[test]
fn a_step_to_another_year_has_its_dots_at_once() {
    let mut window = Window::new(&json!([]));
    window.write("y");
    window.answer("events", json!({ "events": [], "errors": [] }));
    window.wait(0.2);
    let next = json!({
        "start": dates::wire(at(10, 0) + chrono::Duration::days(365)),
        "end": dates::wire(at(11, 0) + chrono::Duration::days(365)),
    });
    let place = json!({
        "start": dates::wire(at(10, 0) + chrono::Duration::days(366)),
        "end": dates::wire(at(11, 0) + chrono::Duration::days(366)),
        "workingLocation": "home",
    });
    let events = json!([event("Review", 10, &next), event("Home", 10, &place)]);
    let asked = window.answer("events", json!({ "events": events, "errors": [] }));
    let new_year = |year| NaiveDate::from_ymd_opt(year, 1, 1).expect("a day");
    let start = |year| dates::wire(dates::midnight(new_year(year)));
    assert_eq!(asked, [start(2027), start(2028)]);
    // The year before comes next.
    assert_eq!(
        window.answer("events", json!({ "events": [], "errors": [] }))[0],
        start(2025)
    );

    window.rt.update(|state, tx| state.go_by(1, tx));
    window.draw();
    assert_eq!(window.dotted(), ["2027-11-20"]);

    // The year is still asked for, and then shows what it has now.
    window.wait(0.2);
    while window.dotted() == ["2027-11-20"] {
        window.answer("events", json!({ "events": [], "errors": [] }));
    }
    assert!(window.dotted().is_empty());
}

#[test]
fn the_arrows_move_through_the_days_of_a_year_and_through_choices() {
    let mut window = Window::new(&json!([]));
    window.write("y");
    let year = window.rt.state.grid.in_view().0;
    window
        .rt
        .update(|_, tx| tx.focus("open-day-2026-11-30", true));
    window.draw();
    window.press(Key::Right);
    window.press(Key::Down);
    assert_eq!(window.rt.state.grid.in_view().0, year);
    window.press(Key::Enter);
    assert_eq!(window.rt.state.grid.view, View::Day);
    assert_eq!(window.rt.state.grid.in_view().0, day(12, 8));

    window
        .rt
        .update(|_, tx| tx.focus("sidebar-mode-Calendars", true));
    window.draw();
    window.press(Key::Right);
    assert!(window.shows("No events today") || window.shows("Loading today’s events…"));
}

#[test]
fn scrolling_has_no_end() {
    for (key, by) in [("w", (-1400.0, 0.0)), ("m", (0.0, -1400.0))] {
        let mut window = Window::new(&json!([]));
        window.write(key);
        let start = window.rt.state.grid.in_view().0;
        let [left, top, width, height] = window.rt.state.calendar_place();
        let (x, y) = (left + width / 2.0, top + height / 2.0);
        window.rt.pointer_move(x, y);
        for _ in 0..60 {
            window.rt.wheel_xy(x, y, by.0, by.1);
            window.rt.frame(FRAME);
            window.rt.frame(FRAME);
            window.rt.frame(0.2);
        }
        let gone = (window.rt.state.grid.in_view().0 - start).num_days();
        assert!(gone > if key == "w" { 400 } else { 4000 }, "{key}: {gone}");
    }
}

#[test]
fn the_arrows_open_the_list_of_views_and_enter_picks_one() {
    let mut window = Window::new(&json!([]));
    window.rt.update(|_, tx| tx.focus("View", true));
    window.draw();
    window.press(Key::Up);
    // The last one is the year.
    window.press(Key::Up);
    window.press(Key::Enter);
    assert_eq!(window.rt.state.grid.view, View::Month);
    assert!(window.rt.state.menu.is_none());
    window.click("Next");
    assert_eq!(window.rt.state.grid.focus(), day(12, 1));
    window.click("Today");
    assert_eq!(window.rt.state.grid.focus(), day(11, 1));
}

#[test]
fn a_right_click_deletes_an_event_and_undo_brings_it_back() {
    let mut window = Window::new(&json!([event("Lunch", 12, &json!({}))]));
    window.right_click(half_hour(12, 0));
    window.click("Delete");
    // The menu asked, and the dialog has a button with the same name.
    window.click("Delete");
    assert!(!window.shows("Lunch"));
    window.click("Undo");
    window.answer(
        "events",
        json!({ "events": [event("Lunch", 12, &json!({}))], "errors": [] }),
    );
    assert!(window.shows("Lunch"));
    assert!(!window.asks_for("deleteEvent"));

    window.right_click(half_hour(12, 0));
    window.click("Delete");
    window.click("Delete");
    window.click("new-event");
    window.write("Dinner");
    window.press_with(Key::Enter, COMMAND);
    window.rt.frame(6.0);
    window.draw();
    let args = window.answer("deleteEvent", json!(null));
    assert_eq!(args[1], "Lunch");
}

#[test]
fn a_full_day_of_the_month_lists_all_its_events() {
    let titles: Vec<_> = (1..=9).map(|at| format!("Meeting {at}")).collect();
    let events = titles.iter().map(|title| event(title, 12, &json!({})));
    let mut window = Window::new(&events.collect());
    window.write("m");
    window.answer("events", json!({ "events": titles.iter().map(|title| event(title, 12, &json!({}))).collect::<Vec<_>>(), "errors": [] }));
    assert!(!window.shows("Meeting 9"));
    window.click("more-2026-11-20");
    window.click("Meeting 9");
    // Its details open, with the way to change it.
    assert!(window.shows("details-edit"));
    window.press(Key::Escape);
    assert!(!window.shows("details-edit"));
}

#[test]
fn who_leaves_the_location_means_what_is_in_it() {
    let mut window = Window::new(&json!([]));
    window.click("new-event");
    window.click("form-location");
    window.write("Station");
    while window.asks_for("searchRooms") {
        window.answer("searchRooms", json!([]));
    }
    let place = json!([{ "name": "Central Station", "address": null }]);
    while window.asks_for("searchPlaces") {
        window.answer("searchPlaces", place.clone());
    }
    assert!(window.shows("Central Station"));
    window.click("form-title");
    window.click("form-location");
    assert!(!window.shows("Central Station"));
}
