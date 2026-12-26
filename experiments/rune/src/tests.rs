//! The window as a person uses it: with the pointer and the keys, over a bridge that keeps what the
//! window asks for. The tests give the answers.

use std::sync::Arc;

use chrono::{NaiveDate, NaiveDateTime};
use rune::{Env, Key, KeyEvent, Mods, Runtime};
use serde_json::{Value, json};

use crate::api::testing::Recorder;
use crate::dates;
use crate::prefs::Prefs;
use crate::state::{self, Inbox, State};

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

impl Window {
    /// The week with these events, at 11:30.
    fn new(events: &Value) -> Self {
        let (asked, inbox) = (Recorder::default(), Arc::new(Inbox::default()));
        let stored = json!({
            "settings": { "animations": "off" },
            "view": "timeGridWeek",
        });
        let stored = stored.as_object().cloned().unwrap_or_default();
        let mut state = State::new(
            Box::new(asked.clone()),
            Arc::clone(&inbox),
            Prefs::from_values(stored),
            Some(at(11, 30)),
        );
        state.start();
        let mut rt = Runtime::new(state, crate::view, (1280.0, 820.0), Env::new(false, 2.0));
        rt.poll = Some(state::poll);
        rt.on_key = Some(crate::on_key);
        let mut window = Self { rt, asked, inbox };
        let calendar = |id: &str, title: &str| json!({ "id": id, "title": title, "color": "#3b78e7", "writable": true, "canInvite": true, "canMove": true });
        let accounts = json!([{
            "id": "google:lena",
            "provider": "google",
            "email": "lena@studio.example",
            "calendars": [calendar("google:lena/work", "Work"), calendar("google:lena/home", "Home")],
        }]);
        window.answer(
            "listAccounts",
            json!({ "accounts": accounts, "errors": [] }),
        );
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
        self.rt.pointer_move(x, y);
        self.rt.pointer_down(x, y);
        self.rt.frame(FRAME);
        self.rt.pointer_up(x, y);
        self.draw();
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
    window.rt.update(move |s, tx| s.block_event(&dentist, tx));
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
    window.click("clock-hours-14");
    // The keys go back into the field, and stay there when a problem shows.
    window.press(Key::Escape);
    window.press(Key::Enter);
    assert!(window.shows("The event must end after it starts."));
    assert!(!window.asks_for("createEvent"));
    window.write("12");
    window.press(Key::Enter);
    let args = window.answer("createEvent", json!(null));
    assert_eq!(args[1]["start"], dates::wire(at(12, 0)));
}
