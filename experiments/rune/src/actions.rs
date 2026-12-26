//! What the user can do with an event: `src/renderer/event-actions.ts`. An action asks its questions
//! first. Closing one of them ends the action, and nothing is sent.

use chrono::{Duration, NaiveDateTime};
use rune::Tx;
use serde_json::{Value, json};

use crate::ask::{Answer, Ask};
use crate::dates;
use crate::editing::{Fields, Scope};
use crate::kit::Look;
use crate::model::{Event, EventKey, Location, Reply, can_move_between, is_icloud, is_mac};
use crate::sources::Choice;
use crate::state::State;

/// How long a delete waits for "Undo" before it goes to the account.
const UNDO_MS: u64 = 5000;

/// A delete that the user can still take back.
pub struct Waiting {
    event: Event,
    scope: Scope,
    notify: bool,
}

impl Waiting {
    /// Whether this event is gone for the user.
    pub fn hides(&self, event: &Event) -> bool {
        let gone = &self.event;
        if event.source_id != gone.source_id {
            return false;
        }
        // The days of a series share its UID; one day of it is that ID at that time.
        if self.scope == Scope::All && gone.uid.is_some() {
            return event.uid == gone.uid;
        }
        event.id == gone.id && event.start == gone.start
    }
}

#[derive(Clone, Copy)]
enum Mail {
    Change,
    Invite,
    Delete,
}

impl Mail {
    const fn question(self, icloud: bool) -> &'static str {
        match (self, icloud) {
            (Self::Change, false) => "Email the guests about this change?",
            (Self::Invite, false) => "Email an invitation to the guests?",
            (Self::Delete, false) => "Email the guests that the event is cancelled?",
            (Self::Change, true) => "Change this iCloud meeting?",
            (Self::Invite, true) => "Invite guests to this iCloud meeting?",
            (Self::Delete, true) => "Cancel this iCloud meeting?",
        }
    }
}

impl State {
    /// Sends a change, then shows the warnings it answers and loads the events again.
    pub fn send(&mut self, name: &'static str, args: impl Into<Vec<Value>>) {
        self.send_then(name, args, |_, _| {});
    }

    fn send_then(
        &mut self,
        name: &'static str,
        args: impl Into<Vec<Value>>,
        then: impl FnOnce(&mut Self, &mut Tx) + Send + 'static,
    ) {
        self.sending += 1;
        self.dropped = None;
        self.ask(name, args, |s, answer: Result<Value, String>, tx| {
            s.sending -= 1;
            s.behind = false;
            match answer {
                Ok(answer) => {
                    // Updates and deletes answer warnings about blocks that could not follow.
                    let warnings: Vec<&str> = answer
                        .as_array()
                        .map(|all| all.iter().filter_map(Value::as_str).collect())
                        .unwrap_or_default();
                    if !warnings.is_empty() {
                        s.toast(warnings.join("\n"), tx);
                    }
                    then(s, tx);
                }
                Err(message) => s.toast(message, tx),
            }
            // After a failure too: the event stands where the account has it.
            s.load_events();
        });
    }

    /// For a recurring event, asks whether the change is for this one or for all of them.
    fn with_scope(
        &mut self,
        event: &Event,
        title: &'static str,
        then: impl Fn(&mut Self, Scope, &mut Tx) + Clone + 'static,
        tx: &mut Tx,
    ) {
        if !event.recurring {
            then(self, Scope::This, tx);
            return;
        }
        let all = then.clone();
        self.ask_question(
            title,
            "",
            vec![
                Answer::new("All events", Look::Plain, move |s, tx| {
                    all(s, Scope::All, tx);
                }),
                Answer::new("This event", Look::Primary, move |s, tx| {
                    then(s, Scope::This, tx);
                }),
            ],
        );
    }

    /// iCloud sends its own mail. Only Google offers a silent change.
    fn ask_mail(
        &mut self,
        kind: Mail,
        source: &str,
        then: impl Fn(&mut Self, bool, &mut Tx) + Clone + 'static,
    ) {
        let icloud = is_icloud(source);
        let quiet = then.clone();
        let yes = Answer::new(
            if icloud { "Continue" } else { "Send" },
            Look::Primary,
            move |s, tx| then(s, true, tx),
        );
        let (about, answers) = if icloud {
            (
                "iCloud may notify the guests. MyCal cannot make this change silently.",
                vec![yes],
            )
        } else {
            let no = Answer::new("Don’t send", Look::Plain, move |s, tx| {
                quiet(s, false, tx)
            });
            ("Google sends the mail.", vec![no, yes])
        };
        self.ask_question(kind.question(icloud), about, answers);
    }

    /// The fields with the user's answer to "email the guests?", asked when the event has guests before or
    /// after the change.
    pub fn with_mail(
        &mut self,
        source: &str,
        fields: Fields,
        previous: Option<&Event>,
        then: impl Fn(&mut Self, Fields, &mut Tx) + Clone + 'static,
        tx: &mut Tx,
    ) {
        let had = previous.is_some_and(|event| event.scheduling || Fields::of(event).has_guests());
        if is_mac(source) || !(had || fields.has_guests()) {
            then(self, fields, tx);
            return;
        }
        let kind = if previous.is_some() {
            Mail::Change
        } else {
            Mail::Invite
        };
        let icloud = is_icloud(source);
        self.ask_mail(kind, source, move |s, send, tx| {
            let mut fields = fields.clone();
            if icloud || !send {
                fields.notify_guests = Some(send);
            }
            then(s, fields, tx);
        });
    }

    fn update(&self, event: &Event, fields: &Fields, scope: Scope) -> Value {
        json!({
            "sourceId": event.source_id,
            "id": event.id,
            "revision": event.revision,
            "previous": Fields::of(event),
            "fields": fields,
            "scope": scope,
        })
    }

    /// Moves or resizes an event, after a drag.
    pub fn change_event(&mut self, event: Event, fields: Fields, tx: &mut Tx) {
        let about = event.clone();
        self.with_scope(
            &about,
            "Change recurring event",
            move |s, scope, tx| {
                let changed = event.clone();
                s.with_mail(
                    &event.source_id,
                    fields.clone(),
                    Some(&event),
                    move |s, fields, _| {
                        let update = s.update(&changed, &fields, scope);
                        s.send("updateEvent", [update]);
                    },
                    tx,
                );
            },
            tx,
        );
    }

    /// Saves what the form says about an event, and moves it when it says another calendar.
    pub fn save_event(
        &mut self,
        event: Event,
        target: String,
        fields: Fields,
        whole: bool,
        tx: &mut Tx,
    ) {
        let about = event.clone();
        let save = move |s: &mut Self, scope: Scope, tx: &mut Tx| {
            let (changed, target) = (event.clone(), target.clone());
            let then = move |s: &mut Self, fields: Fields, _: &mut Tx| {
                let update = s.update(&changed, &fields, scope);
                if target == changed.source_id {
                    s.send("updateEvent", [update]);
                    return;
                }
                let (key, start) = (json!(changed.key()), fields.start);
                let target = target.clone();
                s.send_then("updateEvent", [update], move |s, _| {
                    s.send("moveEvent", [key, start.into(), target.into()]);
                });
            };
            s.with_mail(&event.source_id, fields.clone(), Some(&event), then, tx);
        };
        // Another way to repeat is a change to the whole series.
        if whole {
            save(self, Scope::All, tx);
        } else {
            self.with_scope(&about, "Change recurring event", save, tx);
        }
    }

    pub fn delete_event(&mut self, event: Event, tx: &mut Tx) {
        self.close_details(tx);
        let after = {
            let event = event.clone();
            move |s: &mut Self, scope: Scope, tx: &mut Tx| {
                // Only the organizer mails the guests; deleting an invitation takes it off the user's
                // calendar only.
                let mails = !is_mac(&event.source_id)
                    && (event.scheduling
                        || ((event.editable || event.block_organizer)
                            && Fields::of(&event).has_guests()));
                if !mails {
                    s.delete_later(event.clone(), scope, false, tx);
                    return;
                }
                let gone = event.clone();
                s.ask_mail(Mail::Delete, &event.source_id, move |s, notify, tx| {
                    s.delete_later(gone.clone(), scope, notify, tx);
                });
            }
        };
        if event.recurring && event.delete_scope.is_none() {
            self.asks.push(Ask::Delete {
                title: event.title,
                scope: Scope::This,
                act: std::rc::Rc::new(after),
            });
            return;
        }
        let all = event.delete_scope.as_deref() == Some("all");
        let (question, scope) = if all {
            (
                format!("Delete the whole series “{}”?", event.title),
                Scope::All,
            )
        } else {
            (format!("Delete “{}”?", event.title), Scope::This)
        };
        self.confirm(question, "Delete", "", move |s, tx| after(s, scope, tx));
    }

    /// Takes the event from the screen, and sends its delete after a moment unless the user takes it back.
    fn delete_later(&mut self, event: Event, scope: Scope, notify: bool, tx: &mut Tx) {
        // Only the last delete can be undone.
        self.delete_now();
        let message = format!("Deleted “{}”", event.title);
        self.waiting = Some(Waiting {
            event,
            scope,
            notify,
        });
        self.hide_deleted();
        self.toast_with(
            message,
            Some((
                "Undo",
                std::rc::Rc::new(|s: &mut Self, _: &mut Tx| {
                    if s.waiting.take().is_some() {
                        s.load_events();
                    }
                }),
            )),
            UNDO_MS,
            tx,
        );
        self.after(UNDO_MS, "delete", |s, _| s.delete_now(), tx);
    }

    /// Sends the delete that waits, such as when MyCal quits.
    pub fn delete_now(&mut self) {
        if let Some(Waiting {
            event,
            scope,
            notify,
        }) = self.waiting.take()
        {
            self.send(
                "deleteEvent",
                [
                    event.source_id.into(),
                    event.id.into(),
                    event.start.into(),
                    json!(scope),
                    notify.into(),
                    json!(event.revision),
                    json!(event.uid),
                ],
            );
        }
    }

    /// The event's own calendar and those it can move to. Recurring events and blocks stay where they are.
    pub fn destinations(&self, event: &Event) -> Vec<&Choice> {
        let icloud = is_icloud(&event.source_id);
        if event.recurring || event.block_of.is_some() || (icloud && event.movable != Some(true)) {
            return vec![];
        }
        self.sources
            .writable()
            .filter(|choice| {
                choice.id == event.source_id
                    || (can_move_between(&event.source_id, &choice.id)
                        && (!icloud || choice.can_move))
            })
            .collect()
    }

    /// Where the time of an event can be blocked: every calendar that MyCal can write to, but its own.
    pub fn block_targets(&self, event: &Event) -> Vec<&Choice> {
        self.sources
            .writable()
            .filter(|choice| choice.id != event.source_id)
            .collect()
    }

    pub fn move_event(&mut self, event: &Event, target: &str, tx: &mut Tx) {
        self.close_details(tx);
        self.send(
            "moveEvent",
            [event.intent(), event.start.as_str().into(), target.into()],
        );
    }

    /// Changes one day's working location; none takes it from that day.
    fn set_place(&mut self, event: &Event, change: Value) {
        self.send("setWorkingLocation", [json!(event.key()), change]);
    }

    pub fn work_at_home(&mut self, event: &Event) {
        self.set_place(event, json!({ "kind": "home" }));
    }

    pub fn work_nowhere(&mut self, event: &Event) {
        self.set_place(event, Value::Null);
    }

    pub fn ask_place(&mut self, event: Event, kind: Location) {
        let (title, now) = (
            if kind == Location::Office {
                "Which office?"
            } else {
                "Where are you working?"
            },
            if event.working_location == Some(kind) {
                event.title.clone()
            } else {
                String::new()
            },
        );
        self.ask_text(title, "Location name", &now, false, move |s, label, _| {
            s.set_place(&event, json!({ "kind": kind, "label": label }));
        });
    }

    pub fn respond(&mut self, event: Event, reply: Reply, with_note: bool, tx: &mut Tx) {
        let about = event.clone();
        self.with_scope(
            &about,
            "Reply to recurring event",
            move |s, scope, tx| {
                let send = {
                    let event = event.clone();
                    move |s: &mut Self, note: Value, tx: &mut Tx| {
                        s.close_details(tx);
                        s.send(
                            "respond",
                            [event.intent(), reply.wire().into(), json!(scope), note],
                        );
                    }
                };
                if with_note {
                    s.ask_text(
                        "Reply with a note",
                        "Note to the organizer",
                        "",
                        true,
                        move |s, note, tx| send(s, note.into(), tx),
                    );
                } else {
                    send(s, Value::Null, tx);
                }
            },
            tx,
        );
    }

    pub fn duplicate(&mut self, event: &Event, tx: &mut Tx) {
        self.close_details(tx);
        let mut fields = Fields::of(event);
        if is_icloud(&event.source_id) {
            fields.guests = None;
        }
        self.create_event(event.source_id.clone(), fields, tx);
    }

    pub fn create_event(&mut self, source: String, fields: Fields, tx: &mut Tx) {
        let on = source.clone();
        self.with_mail(
            &on,
            fields,
            None,
            move |s, fields, _| {
                s.send("createEvent", [source.as_str().into(), json!(fields)]);
            },
            tx,
        );
    }

    pub fn remove_block(&mut self, event: &Event, tx: &mut Tx) {
        self.close_details(tx);
        let of = event.block_of.as_ref().map(|EventKey { source_id, id }| {
            let mut of = json!({ "sourceId": source_id, "id": id });
            if let Some(hash) = event.tag.as_ref().and_then(|tag| tag.get("uidh")) {
                of["uidh"] = hash.clone();
            }
            of
        });
        self.send(
            "removeBlock",
            [json!(event.key()), event.start.as_str().into(), json!(of)],
        );
    }

    /// The hour after this one, as the button "Event" offers it.
    pub fn new_event(&mut self, tx: &mut Tx) {
        let hour = self
            .now
            .date()
            .and_hms_opt(chrono::Timelike::hour(&self.now), 0, 0);
        if let Some(hour) = hour {
            self.create(hour + Duration::hours(1), None, false, tx);
        }
    }

    /// Opens the form for a new event: an hour long, or a day, unless it says until when.
    pub fn create(
        &mut self,
        start: NaiveDateTime,
        end: Option<NaiveDateTime>,
        all_day: bool,
        tx: &mut Tx,
    ) {
        let long = if all_day {
            dates::midnight(dates::add(start.date(), 1))
        } else {
            start + Duration::hours(1)
        };
        let fields = Fields {
            busy: true,
            ..Fields::default()
        }
        .at(start, end.unwrap_or(long), all_day);
        self.open_new(fields, tx);
    }
}
