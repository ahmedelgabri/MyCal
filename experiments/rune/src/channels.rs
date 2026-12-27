//! What the backend tells the window without being asked, and the events that other apps, a notification or
//! a file ask it to show. As the listeners in `src/renderer/main.tsx`.

use serde_json::Value;
use url::Url;

use rune::{LiveRegion, NetworkStatus, Tx};

use crate::dates;
use crate::model::{Event, Events, ImportFile, SyncState, SyncStatus, Update};
use crate::state::State;

/// Where a link to one event points: its calendar, the event, and its start, for a series.
#[derive(Clone, Debug, PartialEq)]
struct EventLink {
    source: String,
    id: String,
    start: String,
}

/// What a link points to. It comes from outside MyCal.
fn read_link(link: &str) -> Option<EventLink> {
    let url = Url::parse(link).ok()?;
    if url.scheme() != mycal::COMMAND || url.host_str() != Some("event") {
        return None;
    }
    let part = |name: &str| {
        let found = url.query_pairs().find(|(key, _)| key == name);
        found.map(|(_, value)| value.into_owned())
    };
    let link = EventLink {
        source: part("source").filter(|source| !source.is_empty())?,
        id: part("id").filter(|id| !id.is_empty())?,
        start: part("start")?,
    };
    dates::local(&link.start).map(|_| link)
}

impl State {
    /// Something changed, or was chosen outside the window. A closed window asks for all of it when it opens.
    pub fn heard(&mut self, channel: &str, value: Value, tx: &mut Tx) {
        if !self.started {
            return;
        }
        match channel {
            "accounts:changed" => self.load_accounts(),
            "feeds:changed" => self.load_feeds(),
            "events:changed" => self.load_events(),
            "blocks:held-changed" => {
                if let Ok(held) = serde_json::from_value(value) {
                    self.ask_about_held_blocks(held);
                }
            }
            "sync:status-changed" => {
                if let Ok(status) = serde_json::from_value(value) {
                    self.set_sync(status, tx);
                }
            }
            "updates:downloaded" => self.load_update(),
            "notifications:show-event" => self.show_asked_event(),
            "import:file-opened" => self.take_import_file(),
            "notice" => self.toast(value.as_str().unwrap_or_default(), tx),
            _ => {}
        }
    }

    pub fn load_update(&self) {
        self.ask(
            "readyUpdate",
            [],
            |s, update: Result<Option<Update>, String>, _| s.update = update.ok().flatten(),
        );
    }

    /// Shows the file that MyCal was opened with.
    pub fn take_import_file(&self) {
        self.ask(
            "takeImportFile",
            [],
            |s, file: Result<Option<ImportFile>, String>, tx| match file {
                Ok(Some(file)) => s.import_file(file, None, tx),
                Ok(None) => {}
                Err(message) => s.fail(message, tx),
            },
        );
    }

    /// Shows the event of a notification that was clicked, or of a link opened in another app.
    pub fn show_asked_event(&self) {
        self.ask(
            "takeEventToShow",
            [],
            |s, event: Result<Option<Event>, String>, tx| {
                match event {
                    Ok(Some(event)) => s.show_event(event, tx),
                    Ok(None) => {}
                    Err(message) => return s.fail(message, tx),
                }
                s.ask(
                    "takeOpenedLink",
                    [],
                    |s, link: Result<Option<String>, String>, tx| match link {
                        Ok(Some(link)) => s.show_linked_event(&link, tx),
                        Ok(None) => {}
                        Err(message) => s.fail(message, tx),
                    },
                );
            },
        );
    }

    fn show_linked_event(&mut self, link: &str, tx: &mut Tx) {
        let day = read_link(link).and_then(|link| Some((dates::local(&link.start)?.date(), link)));
        let Some((day, link)) = day else {
            self.toast("This link does not point to an event in MyCal.", tx);
            return;
        };
        let span = [day, dates::add(day, 1)].map(|day| dates::wire(dates::midnight(day)).into());
        self.ask(
            "events",
            span,
            move |s, found: Result<Events, String>, tx| {
                let events = match found {
                    Ok(found) => found.events,
                    Err(message) => return s.fail(message, tx),
                };
                let same = |event: &&Event| event.source_id == link.source && event.id == link.id;
                let exact = events.iter().find(|e| same(e) && e.start == link.start);
                if let Some(event) = exact.or_else(|| events.iter().find(same)) {
                    s.show_event(event.clone(), tx);
                } else {
                    s.go_to(day, tx);
                    s.toast("MyCal could not find the event of this link.", tx);
                }
            },
        );
    }

    fn set_sync(&mut self, status: SyncStatus, tx: &mut Tx) {
        if status.state != self.sync.state {
            tx.announce(status.state.label(), LiveRegion::Polite);
        }
        self.sync = status;
    }

    /// This Mac lost its connection, or has one again. The backend finds out only with its next request.
    pub fn network_changed(&mut self, network: NetworkStatus, tx: &mut Tx) {
        if !network.online {
            let status = SyncStatus {
                state: SyncState::Offline,
                message: "This Mac has no connection".into(),
                ..self.sync.clone()
            };
            self.set_sync(status, tx);
        } else if self.sync.state == SyncState::Offline && self.started {
            self.load_accounts();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_whole_link_to_an_event_is_followed() {
        let good =
            "mycal-alpha://event?source=google%3Aa%2Fb&id=e1&start=2026-11-20T09%3A00%3A00.000Z";
        let link = read_link(good).unwrap();
        assert_eq!((&*link.source, &*link.id), ("google:a/b", "e1"));
        for bad in [
            "mycal://event?source=a&id=b&start=2026-11-20",
            "mycal-alpha://other?source=a&id=b&start=2026-11-20",
            "mycal-alpha://event?source=a&id=&start=2026-11-20",
            "mycal-alpha://event?source=a&id=b&start=soon",
            "mycal-alpha://event",
        ] {
            assert_eq!(read_link(bad), None, "{bad}");
        }
    }
}
