//! The menus of events, empty time, calendars, time zones and views: `src/renderer/menu-items.ts`.

use chrono::NaiveDateTime;

use crate::editing::{can_delete, is_changed_block};
use crate::grid::View;
use crate::icons;
use crate::keys::{self, Action};
use crate::meeting;
use crate::menu::{Item, Row};
use crate::model::{Event, Location, Reply, can_reply, is_feed, is_icloud};
use crate::prefs::LOCAL_ZONE;
use crate::state::State;

/// A calendar with the name of its account, as a menu says it.
fn full_name(choice: &crate::sources::Choice) -> String {
    if choice.account.is_empty() {
        choice.title.clone()
    } else {
        format!("{} · {}", choice.title, choice.account)
    }
}

/// The list without this one if it has it, and with it if not.
fn toggle(ids: &mut Vec<String>, id: &str) {
    if ids.iter().any(|one| one == id) {
        ids.retain(|one| one != id);
    } else {
        ids.push(id.to_owned());
    }
}

impl State {
    pub fn view_menu(&self) -> Vec<Row> {
        let days = self.prefs.settings.day_count;
        View::ALL
            .map(|view| {
                Item::new(view.label(days), move |s, tx| s.show_view(view, tx))
                    .checked(view == self.grid.view)
                    .into()
            })
            .into()
    }

    pub fn event_menu(&self, event: &Event) -> Vec<Row> {
        if is_icloud(&event.source_id) && event.pending {
            return vec![];
        }
        let own = event.clone();
        let on = move |act: fn(&mut Self, &Event, &mut rune::Tx)| {
            let event = own.clone();
            move |s: &mut Self, tx: &mut rune::Tx| act(s, &event, tx)
        };
        let mut rows: Vec<Row> = vec![];
        if let Some(meeting) = meeting::of(event) {
            let label = format!("Join {}", meeting.app.unwrap_or("meeting"));
            let join = Item::new(label, move |s: &mut Self, tx| {
                s.open_url(&meeting.url, tx);
            });
            rows.extend([join.sign(&icons::CAMERA).into(), Row::Line]);
        }
        if event.editable {
            let edit = Item::new("Edit…", on(|s, event, tx| s.edit_event(event.clone(), tx)));
            rows.push(edit.sign(&icons::PENCIL).into());
        }
        let writable = self
            .sources
            .writable()
            .any(|choice| choice.id == event.source_id);
        if writable && event.block_of.is_none() {
            let copy = Item::new("Duplicate", on(Self::duplicate));
            rows.push(copy.sign(&icons::REPEAT).into());
        }
        let targets: Vec<Row> = self
            .destinations(event)
            .into_iter()
            .filter(|choice| choice.id != event.source_id)
            .map(|choice| {
                let (event, id) = (event.clone(), choice.id.clone());
                Item::new(full_name(choice), move |s: &mut Self, tx| {
                    s.move_event(&event, &id, tx);
                })
                .into()
            })
            .collect();
        if event.editable && !targets.is_empty() {
            let list = Item::list("Change calendar", targets);
            rows.push(list.sign(&icons::CALENDAR).into());
        }
        rows.push(Row::Line);
        let changed = is_changed_block(event);
        // A block changed elsewhere is deleted as an event, below.
        if event.block_of.is_some() && !changed {
            rows.push(Item::new("Remove block", on(Self::remove_block)).into());
        }
        if event.block_of.is_none() && !self.block_targets(event).is_empty() {
            let block = Item::new("Block on…", on(|s, event, tx| s.block_event(event, tx)));
            rows.push(block.sign(&icons::CALENDAR).into());
        }
        if can_reply(event) {
            rows.extend([Row::Line, Row::Heading("Going?")]);
            let replies = [
                (Reply::Accepted, "Yes"),
                (Reply::Maybe, "Maybe"),
                (Reply::Declined, "No"),
            ];
            rows.extend(replies.map(|(reply, label)| {
                let own = event.clone();
                Item::new(label, move |s: &mut Self, tx| {
                    s.respond(own.clone(), reply, false, tx);
                })
                .checked(event.response == Some(reply))
                .into()
            }));
        }
        if can_delete(event) && (event.block_of.is_none() || changed) {
            let shortcuts = &self.prefs.settings.shortcuts;
            let key = keys::display(&keys::key_of(Action::DeleteEvent, shortcuts));
            let delete = Item::new(
                "Delete",
                on(|s, event, tx| s.delete_event(event.clone(), tx)),
            );
            rows.extend([Row::Line, delete.sign(&icons::BIN).danger(key).into()]);
        }
        rows
    }

    /// A working location is changed from a short menu, not read in a card.
    pub fn place_menu(event: &Event) -> Vec<Row> {
        let (home, office, other, none) =
            (event.clone(), event.clone(), event.clone(), event.clone());
        vec![
            Item::new("Home", move |s: &mut Self, _| s.work_at_home(&home))
                .enabled(event.working_location != Some(Location::Home))
                .into(),
            Item::new("Office…", move |s: &mut Self, _| {
                s.ask_place(office.clone(), Location::Office);
            })
            .into(),
            Item::new("Other location…", move |s: &mut Self, _| {
                s.ask_place(other.clone(), Location::Other);
            })
            .into(),
            Row::Line,
            Item::new("Remove for this day", move |s: &mut Self, _| {
                s.work_nowhere(&none);
            })
            .into(),
        ]
    }

    /// The menu of time without an event: a slot, or a whole day.
    pub fn empty_menu(start: NaiveDateTime, all_day: bool) -> Vec<Row> {
        let new = Item::new("New event…", move |s: &mut Self, tx| {
            s.create(start, None, all_day, tx);
        });
        vec![new.sign(&icons::PLUS).into()]
    }

    /// The menu of a calendar in the sidebar, which stands at this place.
    pub fn calendar_menu(&self, id: &str, row: [f32; 4]) -> Vec<Row> {
        let settings = &self.prefs.settings;
        let has = |list: &[String]| list.iter().any(|one| one == id);
        let on = |act: fn(&mut Self, &str)| {
            let id = id.to_owned();
            move |s: &mut Self, _: &mut rune::Tx| act(s, &id)
        };
        let shown = !self.prefs.hidden.contains(id);
        let mut rows: Vec<Row> = vec![
            Item::new("Show only this calendar", on(Self::show_only)).into(),
            Item::new(
                if shown { "Hide" } else { "Show" },
                on(Self::toggle_calendar),
            )
            .into(),
            Row::Line,
        ];
        if is_feed(id) {
            rows.push(Item::new("Rename…", on(Self::rename_feed)).into());
        }
        let own = id.to_owned();
        rows.push(
            Item::new("Change color…", move |s: &mut Self, _| {
                s.pick_color(&own, row);
            })
            .into(),
        );
        let muted = has(&settings.muted_calendars);
        let label = if muted {
            "Turn notifications on"
        } else {
            "Turn notifications off"
        };
        let mute = on(|s, id| s.change_settings(|all| toggle(&mut all.muted_calendars, id)));
        rows.push(Item::new(label, mute).into());
        let label = if has(&settings.menu_bar_hidden) {
            "Show in menu bar"
        } else {
            "Hide from menu bar"
        };
        let bar = on(|s, id| s.change_settings(|all| toggle(&mut all.menu_bar_hidden, id)));
        rows.push(Item::new(label, bar).into());
        if self.sources.find(id).is_some_and(|choice| choice.writable) {
            let first = self.prefs.default_calendar.as_deref() == Some(id);
            let label = if first {
                "Default for new events"
            } else {
                "Make default for new events"
            };
            let default = on(|s, id| {
                s.prefs.default_calendar = Some(id.to_owned());
                s.prefs.save();
            });
            rows.push(Item::new(label, default).enabled(!first).into());
        }
        rows
    }

    pub fn zone_menu(&self, index: usize) -> Vec<Row> {
        let Some(column) = self.prefs.settings.zone_columns.get(index) else {
            return vec![];
        };
        let label = column.label.clone();
        let zone = if column.zone == LOCAL_ZONE {
            crate::dates::local_zone().map_or_else(|| "UTC".into(), |zone| zone.name().to_owned())
        } else {
            column.zone.clone()
        };
        let title = format!("Name for {}", zone.replace('_', " "));
        vec![
            Item::new("Rename…", move |s: &mut Self, _| {
                s.ask_text(title.as_str(), "Name", &label, false, move |s, name, _| {
                    s.change_settings(|settings| {
                        if let Some(column) = settings.zone_columns.get_mut(index) {
                            column.label = name;
                        }
                    });
                });
            })
            .into(),
            Item::new("Remove", move |s: &mut Self, _| {
                s.change_settings(|settings| {
                    settings.zone_columns.remove(index);
                });
            })
            // The zone of this Mac always stays.
            .enabled(column.zone != LOCAL_ZONE)
            .into(),
        ]
    }
}
