//! Answers from a file, for the pictures that `compare/compare.ts` lays next to MyCal's own. Its file
//! also says the time and what the window has kept from before.

use std::collections::HashMap;
use std::sync::Arc;

use chrono::{DateTime, Local, NaiveDateTime};
use serde::Deserialize;
use serde_json::Value;

use crate::api::{Bridge, Reader};
use crate::prefs::Prefs;
use crate::state::Inbox;

const FILE: &str = "MYCAL_ALPHA_FIXTURES";

#[derive(Deserialize)]
struct Shots {
    shots: Vec<Shot>,
    answers: HashMap<String, HashMap<String, Value>>,
    now: i64,
}

#[derive(Deserialize)]
struct Shot {
    name: String,
    data: String,
    stored: serde_json::Map<String, Value>,
    /// Answers that only this picture has.
    #[serde(default)]
    answers: HashMap<String, Value>,
}

pub struct Fixture {
    answers: HashMap<String, Value>,
    inbox: Arc<Inbox>,
}

impl Bridge for Fixture {
    fn ask(&self, name: &'static str, _: Vec<Value>, reader: Reader) {
        let answer = self.answers.get(name).cloned().unwrap_or_default();
        // Some requests take long, or fail.
        if answer.get("$waits").is_some() {
            return;
        }
        let failed = answer.get("$error").and_then(Value::as_str);
        let answer = failed.map_or(Ok(answer.clone()), |message| Err(message.to_owned()));
        self.inbox.push(reader(answer));
    }
}

/// Whether the window is drawn for a picture.
pub fn wanted() -> bool {
    std::env::var_os(FILE).is_some()
}

/// The window of one picture: `MYCAL_ALPHA_SHOT` in the file `MYCAL_ALPHA_FIXTURES`.
pub fn from_env(inbox: &Arc<Inbox>) -> Option<(Fixture, Prefs, NaiveDateTime)> {
    let (file, wanted) = (
        std::env::var_os(FILE)?,
        std::env::var("MYCAL_ALPHA_SHOT").ok()?,
    );
    let text = std::fs::read_to_string(file).expect("the file with the pictures");
    let Shots {
        shots,
        mut answers,
        now,
    } = serde_json::from_str(&text).expect("the pictures as compare.ts writes them");
    let shot = shots
        .into_iter()
        .find(|shot| shot.name == wanted)
        .expect("a picture with this name");
    let mut answers = answers
        .remove(&shot.data)
        .expect("the answers of this picture");
    answers.extend(shot.answers);
    let now = DateTime::from_timestamp_millis(now)
        .expect("a time")
        .with_timezone(&Local)
        .naive_local();
    Some((
        Fixture {
            answers,
            inbox: Arc::clone(inbox),
        },
        Prefs::from_values(shot.stored),
        now,
    ))
}
