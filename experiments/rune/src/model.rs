//! The data the backend answers with, as `src/shared/types.ts` names it.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::editing::Rule;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Google,
    #[serde(rename = "icloud")]
    ICloud,
}

impl Provider {
    pub const fn label(self) -> &'static str {
        match self {
            Self::Google => "Google",
            Self::ICloud => "iCloud",
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Person {
    pub saved: bool,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Calendar {
    pub id: String,
    pub title: String,
    pub color: Option<String>,
    #[serde(default)]
    pub writable: bool,
    #[serde(default)]
    pub can_invite: bool,
    #[serde(default)]
    pub can_move: bool,
    pub can_add_meet: Option<bool>,
    #[serde(default)]
    pub primary: bool,
    pub person: Option<Person>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub provider: Provider,
    pub email: String,
    #[serde(default)]
    pub calendars: Vec<Calendar>,
    #[serde(default)]
    pub needs_sign_in: bool,
}

/// An account just signed in to.
#[derive(Clone, Debug, Deserialize)]
pub struct Connected {
    pub id: String,
    pub email: String,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SourceError {
    pub source_id: String,
    pub message: String,
    pub write_issue: Option<i64>,
    pub read_warning: Option<bool>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct Accounts {
    pub accounts: Vec<Account>,
    #[serde(default)]
    pub errors: Vec<SourceError>,
}

/// A calendar read from a link.
#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Feed {
    pub id: String,
    pub title: String,
    pub color: Option<String>,
    pub host: String,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct FeedPreview {
    pub title: String,
    pub events: u32,
    pub next: Option<String>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Reply {
    Pending,
    Accepted,
    Maybe,
    Declined,
}

impl Reply {
    pub const fn wire(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Accepted => "accepted",
            Self::Maybe => "maybe",
            Self::Declined => "declined",
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Guest {
    pub email: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub response: Reply,
    #[serde(default)]
    #[serde(rename = "self")]
    pub me: bool,
    #[serde(default)]
    pub organizer: bool,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Room {
    pub email: String,
    pub name: String,
    #[serde(default = "Room::booked", skip_serializing)]
    pub response: Reply,
}

impl Room {
    const fn booked() -> Reply {
        Reply::Pending
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct RoomSuggestion {
    pub email: String,
    pub name: String,
    pub free: Option<bool>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Location {
    Home,
    Office,
    Other,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    OutOfOffice,
    FocusTime,
}

impl Kind {
    pub const fn label(self) -> &'static str {
        match self {
            Self::OutOfOffice => "Out of office",
            Self::FocusTime => "Focus time",
        }
    }
}

/// Which event: its calendar and its ID there.
#[derive(Clone, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventKey {
    pub source_id: String,
    pub id: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BlockRef {
    pub source_id: String,
    pub id: String,
    pub mode: String,
    pub stopped: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub id: String,
    pub uid: Option<String>,
    pub source_id: String,
    pub title: String,
    pub start: String,
    pub end: String,
    pub all_day: bool,
    pub busy: bool,
    pub response: Option<Reply>,
    #[serde(default)]
    pub guests: Vec<Guest>,
    #[serde(default)]
    pub rooms: Vec<Room>,
    #[serde(default)]
    pub recurring: bool,
    pub reminders: Option<Vec<i64>>,
    #[serde(default)]
    pub pending: bool,
    #[serde(default)]
    pub editable: bool,
    pub deletable: Option<bool>,
    #[serde(default)]
    pub block_organizer: bool,
    pub delete_scope: Option<String>,
    pub revision: Option<String>,
    pub replyable: Option<bool>,
    #[serde(default)]
    pub scheduling: bool,
    pub movable: Option<bool>,
    #[serde(default)]
    pub guests_can_modify: bool,
    pub location: Option<String>,
    pub description: Option<String>,
    pub url: Option<String>,
    pub video_url: Option<String>,
    pub color: Option<String>,
    pub kind: Option<Kind>,
    pub working_location: Option<Location>,
    pub tag: Option<Value>,
    pub block_of: Option<EventKey>,
    pub block_stopped: Option<String>,
    #[serde(default)]
    pub blocks: Vec<BlockRef>,
}

impl Event {
    pub fn key(&self) -> EventKey {
        EventKey {
            source_id: self.source_id.clone(),
            id: self.id.clone(),
        }
    }

    /// The event and its revision, as a change names it.
    pub fn intent(&self) -> Value {
        let mut intent = serde_json::json!({ "sourceId": self.source_id, "id": self.id });
        if let Some(revision) = &self.revision {
            intent["revision"] = revision.as_str().into();
        }
        intent
    }

    /// One occurrence of one copy of the event.
    pub fn occurrence(&self) -> String {
        format!("{}|{}|{}", self.source_id, self.id, self.start)
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct Events {
    pub events: Vec<Event>,
    #[serde(default)]
    pub errors: Vec<SourceError>,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SyncState {
    #[default]
    Ok,
    Offline,
    Error,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    pub state: SyncState,
    pub last_success: Option<i64>,
    #[serde(default)]
    pub message: String,
    pub blocks: Option<usize>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Contact {
    pub email: String,
    pub name: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Place {
    pub name: String,
    pub address: Option<String>,
}

impl Place {
    /// As the location field writes it.
    pub fn text(&self) -> String {
        match &self.address {
            Some(address) => format!("{}, {address}", self.name),
            None => self.name.clone(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Update {
    pub version: String,
    pub url: String,
}

/// Block deletes that wait for the user, or the blocks made from an account's events.
#[derive(Clone, Debug, Deserialize)]
pub struct AskedBlocks {
    pub count: usize,
    pub batch: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleClient {
    pub source: String,
    #[serde(default)]
    pub client_id: String,
}

/// How an event of a file repeats.
#[derive(Clone, Debug, Deserialize)]
pub struct Series {
    /// The rule as MyCal's forms know it, or none for one they cannot show.
    pub rule: Option<Rule>,
    /// How many times it happens, and the start of its last time. Neither for a series with no end.
    pub count: Option<u32>,
    pub last: Option<String>,
    /// The starts of the times the file leaves out, or moved to another time, and how many it moved.
    pub skipped: Vec<String>,
    pub moved: u32,
}

/// What the import shows of an event in a file.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEvent {
    pub uid: String,
    pub title: String,
    pub start: String,
    pub end: String,
    pub all_day: bool,
    pub location: Option<String>,
    pub description: Option<String>,
    pub guests: u32,
    pub organizer: Option<String>,
    pub series: Option<Series>,
}

/// An event from a file. MyCal hands it back as it came, so all of it is kept.
#[derive(Clone, Debug, Deserialize)]
#[serde(try_from = "Value")]
pub struct Imported {
    pub raw: Value,
    pub shown: FileEvent,
}

impl TryFrom<Value> for Imported {
    type Error = serde_json::Error;

    fn try_from(raw: Value) -> Result<Self, Self::Error> {
        let shown = FileEvent::deserialize(&raw)?;
        Ok(Self { raw, shown })
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct ImportFile {
    pub name: String,
    pub events: Vec<Imported>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct ImportFailure {
    pub title: String,
    pub message: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct ImportResult {
    pub imported: usize,
    #[serde(default)]
    pub failed: Vec<ImportFailure>,
}

pub fn is_feed(source: &str) -> bool {
    source.starts_with("ics:")
}
pub fn is_icloud(source: &str) -> bool {
    source.starts_with("icloud:")
}
pub fn is_google(source: &str) -> bool {
    source.starts_with("google:")
}
/// Calendars on this Mac go away on 1 January 2027, so this app never shows them.
pub fn is_mac(source: &str) -> bool {
    source.starts_with("mac:")
}

/// The account a calendar belongs to: its source ID up to the slash.
pub fn account_of(source: &str) -> &str {
    source.split_once('/').map_or("", |(account, _)| account)
}

/// Whether an event can go from one calendar to the other: only inside one account.
pub fn can_move_between(from: &str, to: &str) -> bool {
    from != to
        && !is_feed(from)
        && !is_feed(to)
        && !account_of(from).is_empty()
        && account_of(from) == account_of(to)
}

pub fn can_reply(event: &Event) -> bool {
    event.response.is_some()
        && !is_mac(&event.source_id)
        && if is_icloud(&event.source_id) {
            event.replyable == Some(true)
        } else {
            event.replyable != Some(false)
        }
}

/// Whether the only other guest said no: there is no one left to meet.
pub fn only_guest_declined(event: &Event) -> bool {
    let mut others = event.guests.iter().filter(|guest| !guest.me);
    matches!((others.next(), others.next()), (Some(one), None) if one.response == Reply::Declined)
}
