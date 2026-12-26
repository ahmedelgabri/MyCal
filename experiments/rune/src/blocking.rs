//! The dialog that blocks the time of an event on other calendars, and the changes it makes there.
//! As `BlockForm` in `src/renderer/kit/forms/SmallForms.tsx` and `src/renderer/block-changes.ts`.

use std::sync::{Arc, Mutex};

use rune::{Cursor, El, ScrollSpec, Tx, col, el, icon, row, text};
use serde::Serialize;
use serde_json::{Value, json};

use crate::ask::Ask;
use crate::dates;
use crate::editing::Fields;
use crate::form::calendar_entry;
use crate::icons;
use crate::kit::{self, Look, Sheet, cut_text, words};
use crate::model::Event;
use crate::sources::Choice;
use crate::state::State;
use crate::theme::Theme;

const WIDTH: f32 = 448.0;
const GAP: f32 = 9.0;
const CHECK: f32 = 14.0;

/// What a block shows.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Busy,
    Details,
}

impl Mode {
    pub fn of(name: &str) -> Self {
        if name == "details" {
            Self::Details
        } else {
            Self::Busy
        }
    }
}

type Modes = Vec<(String, Mode)>;

fn mode_on(modes: &Modes, id: &str) -> Option<Mode> {
    modes.iter().find(|(on, _)| on == id).map(|(_, mode)| *mode)
}

/// What the dialog changes on one calendar. Without `from` it adds a block, without `to` it removes one.
#[derive(Clone, Debug, PartialEq)]
struct Change {
    id: String,
    from: Option<Mode>,
    to: Option<Mode>,
}

impl Change {
    const fn failed(&self) -> &'static str {
        match (self.from, self.to) {
            (None, _) => "Could not block on",
            (_, None) => "Could not remove the block on",
            _ => "Could not change the block on",
        }
    }
}

pub struct Blocking {
    event: Event,
    calendars: Vec<Choice>,
    /// The calendars that hold a block of it already, and what each block shows.
    blocked: Modes,
    picked: Modes,
}

impl Blocking {
    fn changes(&self) -> Vec<Change> {
        let added = |id: &String| mode_on(&self.blocked, id).is_none();
        let ids = self.blocked.iter().map(|(id, _)| id);
        ids.chain(self.picked.iter().map(|(id, _)| id).filter(|id| added(id)))
            .map(|id| Change {
                id: id.clone(),
                from: mode_on(&self.blocked, id),
                to: mode_on(&self.picked, id),
            })
            .filter(|change| change.from != change.to)
            .collect()
    }

    pub fn dirty(&self) -> bool {
        !self.changes().is_empty()
    }

    fn pick(&mut self, id: &str, mode: Option<Mode>) {
        self.picked.retain(|(on, _)| on != id);
        self.picked.extend(mode.map(|mode| (id.to_owned(), mode)));
    }

    /// Checked again, a block keeps what it showed.
    fn toggle(&mut self, id: &str) {
        let had = mode_on(&self.blocked, id).unwrap_or(Mode::Busy);
        let on = mode_on(&self.picked, id).is_some();
        self.pick(id, (!on).then_some(had));
    }
}

/// The words on the button: what it will do.
fn action(changes: &[Change]) -> String {
    let count = |many: usize, what: &str| {
        let more = if many == 1 { "" } else { "s" };
        format!("{many} {what}{more}")
    };
    if changes.is_empty() {
        "Block time".into()
    } else if changes.iter().all(|change| change.from.is_none()) {
        format!("Block on {}", count(changes.len(), "calendar"))
    } else if changes.iter().all(|change| change.to.is_none()) {
        format!("Remove {}", count(changes.len(), "block"))
    } else {
        "Save changes".into()
    }
}

fn blocking(s: &mut State) -> Option<&mut Blocking> {
    match s.asks.last_mut() {
        Some(Ask::Block(blocking)) => Some(blocking),
        _ => None,
    }
}

/// The changes that are not answered yet, and what went wrong with the others.
type Left = Arc<Mutex<(usize, Vec<String>)>>;

impl State {
    /// Asks where to block the time of an event.
    pub fn block_event(&mut self, event: &Event, tx: &mut Tx) {
        self.close_details(tx);
        let calendars = self.block_targets(event).into_iter().cloned().collect();
        let blocks = event.blocks.iter();
        let blocked: Modes = blocks
            .map(|block| (block.source_id.clone(), Mode::of(&block.mode)))
            .collect();
        self.asks.push(Ask::Block(Box::new(Blocking {
            event: event.clone(),
            calendars,
            picked: blocked.clone(),
            blocked,
        })));
    }

    fn save_blocks(&mut self, tx: &mut Tx) {
        let Some(blocking) = blocking(self) else {
            return;
        };
        let changes = blocking.changes();
        let event = blocking.event.clone();
        let left = Left::new(Mutex::new((changes.len(), vec![])));
        self.asks.pop();
        // Each calendar on its own: one that fails does not stop the others.
        for change in changes {
            self.change_block(&event, change, &left, tx);
        }
    }

    /// Makes the change on one calendar. A new mode is a new block: it is made before the old one goes, so
    /// the time stays blocked if it fails.
    fn change_block(&mut self, event: &Event, change: Change, left: &Left, tx: &mut Tx) {
        let left = Arc::clone(left);
        let Some(mode) = change.to else {
            self.remove_old_block(event, change, left, tx);
            return;
        };
        let own = event.clone();
        let args = [
            json!(event.key()),
            json!(Fields::of(event)),
            change.id.as_str().into(),
            json!(mode),
        ];
        self.ask(
            "blockEvent",
            args,
            move |s, answer: Result<Value, String>, tx| match answer {
                Ok(_) => s.remove_old_block(&own, change, left, tx),
                Err(message) => s.block_changed(&change, Some(message), &left, tx),
            },
        );
    }

    fn remove_old_block(&mut self, event: &Event, change: Change, left: Left, tx: &mut Tx) {
        let old = event.blocks.iter().find(|old| old.source_id == change.id);
        let Some(old) = old else {
            self.block_changed(&change, None, &left, tx);
            return;
        };
        let mut of = json!(event.key());
        if let Some(uid) = &event.uid {
            of["uid"] = uid.as_str().into();
        }
        let args = [
            json!({ "sourceId": old.source_id, "id": old.id }),
            event.start.as_str().into(),
            of,
        ];
        self.ask(
            "removeBlock",
            args,
            move |s, answer: Result<Value, String>, tx| {
                s.block_changed(&change, answer.err(), &left, tx);
            },
        );
    }

    fn block_changed(&mut self, change: &Change, failed: Option<String>, left: &Left, tx: &mut Tx) {
        let Ok(mut left) = left.lock() else {
            return;
        };
        if let Some(message) = failed {
            let name = self.sources.find(&change.id);
            let name = name.map_or(change.id.as_str(), |choice| choice.title.as_str());
            left.1
                .push(format!("{} {name}: {message}", change.failed()));
        }
        left.0 -= 1;
        if left.0 == 0 {
            if !left.1.is_empty() {
                self.toast(left.1.join("\n"), tx);
            }
            self.load_events();
        }
    }
}

/// What the block on the other calendar shows.
fn preview(t: &Theme, event: &Event, mode: Mode, time: &str, width: f32) -> El {
    let style = t.lined(12.0, 400.0, 16.0);
    let inside = width - 20.0;
    let line = |content: &str| kit::flow(content, style, t.text_2, inside, |words, _| words);
    let title = if mode == Mode::Details {
        &event.title
    } else {
        "Busy"
    };
    let bold = t.lined(12.0, 600.0, 16.0);
    let mut lines = vec![
        kit::flow(title, bold, t.text, inside, |words, _| words),
        line(time),
    ];
    if mode == Mode::Details {
        let more = [&event.location, &event.description];
        let more = more
            .into_iter()
            .flatten()
            .filter(|text| !text.trim().is_empty());
        lines.extend(more.map(|text| line(text)));
    }
    col()
        .role("group")
        .ml(24.0)
        .mb(4.0)
        .w(width)
        .px(10.0)
        .py(8.0)
        .gap(2.0)
        .radius(t.r_s)
        .fill(t.field)
        .children(lines)
}

/// One calendar: its check, and what its block shows or what saving does to it.
fn line(t: &Theme, blocking: &Blocking, choice: &Choice, time: &str, width: f32) -> El {
    let had = mode_on(&blocking.blocked, &choice.id);
    let mode = mode_on(&blocking.picked, &choice.id);
    let entry = calendar_entry(t, choice);
    let color = entry.color.unwrap_or(t.accent);
    let check = el()
        .size(CHECK, CHECK)
        .radius(t.check_radius.min(CHECK / 2.0));
    let check = if mode.is_some() {
        check
            .fill(color)
            .center()
            .child(icon(&icons::PICKED_COLOR, 10.0).color(rune::Color::WHITE))
    } else {
        check.box_shadow(kit::ring_inside(1.5, color))
    };
    let id = choice.id.clone();
    let end = match (mode, had) {
        (Some(mode), _) => {
            let (key, id) = (format!("block-mode-{id}"), id.clone());
            let name = format!("What the block on {} shows", choice.title);
            let modes = [(Mode::Busy, "Busy"), (Mode::Details, "Details")];
            let change = move |s: &mut State, mode, _: &mut Tx| {
                if let Some(blocking) = self::blocking(s) {
                    blocking.pick(&id, Some(mode));
                }
            };
            let end = kit::segmented(t, &key, &name, &modes, Some(mode), true, change);
            Some((end, 106.0))
        }
        (None, Some(_)) => {
            let words = text("Removes the block").font(t.lined(12.0, 400.0, 16.0));
            Some((words.color(t.bad), 104.0))
        }
        _ => None,
    };
    let inside = width - 12.0;
    let taken = end.as_ref().map_or(0.0, |(_, taken)| taken + GAP);
    let already = had.map(|_| {
        text(" blocked already")
            .font(t.lined(12.0, 400.0, 16.0))
            .color(t.text_2)
    });
    let room = inside - taken - CHECK - GAP - if had.is_some() { 96.0 } else { 0.0 };
    let style = t.font(t.control_text, 400.0);
    let name = cut_text(&choice.title, style, t.text, room, |words, _| words);
    let key = format!("block-{id}");
    let label = kit::pressable(t, key.clone(), choice.title.as_str(), move |s, _| {
        if let Some(blocking) = self::blocking(s) {
            blocking.toggle(&id);
        }
    })
    .role("checkbox")
    .checked(mode.is_some())
    .no_focus_ring()
    .cursor(Cursor::Pointer)
    .grow(1.0)
    .h(if mode.is_some() { 24.0 } else { 26.0 })
    .gap(GAP)
    .items_center()
    .child(check)
    .child(row().items_baseline().child(name).children(already));
    let first = row()
        .w(inside)
        .items_center()
        .child(label)
        .children(end.map(|(end, _)| end));
    col()
        .w(width)
        .px(6.0)
        .py(3.0)
        .gap(4.0)
        .radius(t.r_s)
        .hover(t.hover)
        .focus_ring_for(key, 2.0, -2.0, t.ring)
        .child(first)
        .children(mode.map(|mode| preview(t, &blocking.event, mode, time, inside - 24.0)))
}

/// The calendars of one account under its name, with where they are from at the right.
fn group_name(t: &Theme, name: &str, detail: &str, width: f32) -> El {
    row()
        .w(width)
        .h(16.0)
        .mt(8.0)
        .mb(2.0)
        .px(6.0)
        .items_baseline()
        .child(
            text(name.to_owned())
                .font(t.lined(12.0, 600.0, 16.0))
                .color(t.text),
        )
        .child(el().grow(1.0))
        .child(
            text(detail.to_owned())
                .font(t.lined(11.0, 400.0, 14.6667))
                .color(t.text_2),
        )
}

pub fn view(s: &State, t: &Theme, blocking: &Blocking, key: &str) -> El {
    let event = &blocking.event;
    let use_24_hour = s.prefs.settings.use_24_hour;
    let time = match (dates::local(&event.start), dates::local(&event.end)) {
        (Some(start), Some(end)) => dates::event_time(start, end, event.all_day, use_24_hour),
        _ => String::new(),
    };
    let title = format!("Block “{}”", event.title);
    let sheet = Sheet {
        about: &time,
        keeps: true,
        ..Sheet::new(key, &title, WIDTH)
    };
    let width = WIDTH.min(s.window.0 - 32.0) - 32.0;
    let heading = words(t, "Destination calendars", t.control_text, 500.0, t.text);
    let mut lines = vec![heading.mb(6.0).role("heading")];
    let mut group = None;
    let calendars: Vec<&Choice> = blocking.calendars.iter().collect();
    for choice in crate::sources::by_account(calendars) {
        // A calendar named without its account, such as another person's, stands under where it is from.
        let (name, detail) = if choice.account.is_empty() {
            (choice.from, "")
        } else {
            (choice.account.as_str(), choice.from)
        };
        if group != Some(name) {
            lines.push(group_name(t, name, detail, width));
            group = Some(name);
        }
        lines.push(line(t, blocking, choice, &time, width));
    }
    let list = col()
        .key("block-list")
        .w(width)
        .max_h((s.window.1 * 0.42).min(380.0))
        .gap(1.0)
        .scroll(ScrollSpec::default())
        .children(lines);
    let note = kit::noted(
        t,
        &[
            ("Busy", true),
            (" shows only the time. ", false),
            ("Details", true),
            (
                " copies the title, place and notes. Blocks follow changes to the original event.",
                false,
            ),
        ],
        width,
    );
    let changes = blocking.changes();
    let save = kit::button(
        t,
        "block-save",
        &action(&changes),
        Look::Primary,
        State::save_blocks,
    );
    let save = if changes.is_empty() {
        save.disabled(true).layer_opacity(0.5)
    } else {
        save
    };
    let buttons = kit::actions([crate::ask::cancel(t, key), save]);
    kit::dialog(t, s, sheet, [list, note, buttons], State::leave)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dialog(blocked: &[(&str, Mode)]) -> Blocking {
        let blocked: Modes = blocked
            .iter()
            .map(|(id, mode)| ((*id).to_owned(), *mode))
            .collect();
        Blocking {
            event: Event::default(),
            calendars: vec![],
            picked: blocked.clone(),
            blocked,
        }
    }

    #[test]
    fn the_button_says_what_saving_does() {
        let mut dialog = dialog(&[("home", Mode::Details)]);
        assert_eq!(action(&dialog.changes()), "Block time");
        dialog.toggle("work");
        assert_eq!(action(&dialog.changes()), "Block on 1 calendar");
        dialog.toggle("home");
        assert_eq!(action(&dialog.changes()), "Save changes");
        dialog.toggle("work");
        assert_eq!(action(&dialog.changes()), "Remove 1 block");
    }

    #[test]
    fn a_block_checked_again_shows_what_it_showed() {
        let mut dialog = dialog(&[("home", Mode::Details)]);
        dialog.toggle("home");
        dialog.toggle("home");
        assert!(!dialog.dirty());
        dialog.pick("home", Some(Mode::Busy));
        let change = Change {
            id: "home".into(),
            from: Some(Mode::Details),
            to: Some(Mode::Busy),
        };
        assert_eq!(dialog.changes(), [change]);
    }
}
