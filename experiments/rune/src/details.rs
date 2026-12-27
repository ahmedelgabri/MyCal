//! The card beside an event: what the event says, and what can be done with it. As
//! `src/renderer/kit/EventDetails.tsx`.

use chrono::{NaiveDate, Timelike};
use rune::tok::TextStyle;
use rune::{
    Color, El, Icon, PointerButton, PointerEvent, ScrollSpec, Transition, Tx, col, el, icon, row,
    text,
};

use crate::editing::{can_delete, is_changed_block};
use crate::grid::View;
use crate::kit::{
    Look, Origin, appearing, avatar, badge, button, copy_code, cut_text, flow, icon_button,
    info_line, led_button, linked, linked_line, paragraph, pressable, raised, segmented, words,
};
use crate::meeting::{self, Meeting, Part};
use crate::menu::{Item, Row, menu_button};
use crate::model::{Event, Guest, Reply, Room, can_reply, is_google, is_icloud};
use crate::state::State;
use crate::theme::{Theme, css, parse, pixel};
use crate::{dates, icons, layout, week};

const WIDTH: f32 = 320.0;
/// The room inside the card, and that of what stands to the right of the icons.
const ROOM: f32 = WIDTH - 2.0 * 16.0;
const INNER: f32 = ROOM - LEAD;
const LEAD: f32 = 20.0;
/// How far the card is from its event, and from the edges of the window.
const GAP: f32 = 6.0;
const EDGE: f32 = 5.0;
/// How long to wait for the card of an event on a day that was not drawn before.
const WAIT_MS: u64 = 3000;

pub struct Details {
    event: Event,
    /// Where the event is drawn.
    at: [f32; 4],
    /// How high the card is, once it is laid out. Only then it has a place.
    height: Option<f32>,
    /// The first button shows that it has the focus.
    ring: bool,
    /// The guests are listed.
    listed: bool,
}

impl State {
    pub fn close_details(&mut self, _: &mut Tx) {
        self.details = None;
        self.wanted = None;
    }

    /// Opens the details of an event that is drawn at this place.
    pub fn open_details(&mut self, event: Event, at: [f32; 4], ring: bool) {
        self.wanted = None;
        self.details = Some(Details {
            event,
            at,
            height: None,
            ring,
            listed: false,
        });
    }

    /// Whether the details of this event are open.
    pub fn is_open(&self, event: &Event) -> bool {
        self.details
            .as_ref()
            .is_some_and(|open| open.event.occurrence() == event.occurrence())
    }

    /// Whether the event with its details open is drawn in the hours of this day.
    pub fn has_open(&self, day: NaiveDate) -> bool {
        self.grid
            .entries
            .iter()
            .filter(|entry| entry.days.is_none())
            .filter(|entry| layout::on_day(entry.start, entry.end, day).is_some())
            .flat_map(|entry| entry.under.iter().chain([&entry.event]))
            .any(|at| self.is_open(&self.grid.events[*at]))
    }

    /// Whether the details of this event open as soon as it is drawn.
    pub fn is_wanted(&self, event: &Event) -> bool {
        self.wanted
            .as_ref()
            .is_some_and(|wanted| *wanted == event.occurrence())
    }

    /// The events that are drawn in another way for their details: the open one and the wanted one.
    pub fn marked(&self) -> (Option<String>, Option<String>) {
        let open = self.details.as_ref().map(|open| open.event.occurrence());
        (open, self.wanted.clone())
    }

    /// Goes to an event and opens its details beside it. An event that is not drawn, such as one of a
    /// hidden calendar, has them at the top of the calendar.
    pub fn open_event(&mut self, occurrence: &str, tx: &mut Tx) {
        if let Some(event) = self.event(occurrence).cloned() {
            self.show_event(event, tx);
        }
    }

    /// `open_event` for an event of any day.
    pub fn show_event(&mut self, event: Event, tx: &mut Tx) {
        let Some(start) = dates::local(&event.start) else {
            return;
        };
        self.close_details(tx);
        self.go_to(start.date(), tx);
        if self.grid.view.has_hours() && !event.all_day {
            // An hour over the event, so that it is not at the edge.
            let hour = match start.hour() {
                0 => 0.0,
                hour => (hour - 1) as f32 + start.minute() as f32 / 60.0,
            };
            tx.scroll_to_y(week::KEY, hour * week::Measures::of(self).hour + 1.0);
            tx.instant();
        }
        if self.grid.view == View::Year || self.prefs.hidden.contains(&event.source_id) {
            self.open_over_calendar(event);
            return;
        }
        let occurrence = event.occurrence();
        self.wanted = Some(occurrence.clone());
        self.after(
            WAIT_MS,
            "wanted",
            move |s, _| {
                if s.wanted.as_ref() == Some(&occurrence) {
                    let now = s.event(&occurrence).unwrap_or(&event).clone();
                    s.open_over_calendar(now);
                }
            },
            tx,
        );
    }

    fn open_over_calendar(&mut self, event: Event) {
        let [x, y, width, _] = self.calendar_place();
        self.open_details(event, [x + width / 2.0, y, 0.0, 0.0], false);
    }

    /// The event that the details wait for is drawn here.
    pub fn found(&mut self, at: [f32; 4], tx: &mut Tx) {
        let [left, _, width, _] = self.calendar_place();
        let middle = at[0] + at[2] / 2.0;
        if at[3] <= 0.0 || middle <= left || middle >= left + width {
            tx.live_only();
            return;
        }
        let wanted = self.wanted.take();
        if let Some(event) = wanted.and_then(|wanted| self.event(&wanted).cloned()) {
            self.open_details(event, at, false);
        }
    }

    /// Opens a page outside MyCal. The address can come from other people.
    pub fn open_url(&mut self, url: &str, tx: &mut Tx) {
        let safe = ["http:", "https:", "mailto:"].iter().any(|scheme| {
            url.get(..scheme.len())
                .is_some_and(|start| start.eq_ignore_ascii_case(scheme))
        });
        if safe && let Err(error) = tx.open_url(url) {
            self.fail(error.to_string(), tx);
        }
    }

    /// Deletes the event whose details are open, for the shortcut.
    pub fn delete_open(&mut self, tx: &mut Tx) -> bool {
        let open = self.details.as_ref().map(|open| open.event.clone());
        match open.filter(can_delete) {
            Some(event) => {
                self.delete_event(event, tx);
                true
            }
            None => false,
        }
    }
}

/// Right of the event, level with its top or with its bottom; or left of it, where the window has more
/// room. It never leaves the window.
fn placed([x, y, w, h]: [f32; 4], height: f32, window: (f32, f32)) -> (f32, f32) {
    let (right, left) = (x + w + GAP, x - GAP - WIDTH);
    let (top, bottom) = (y, y + h - height);
    let over = |top: f32| (EDGE - top).max(top + height - (window.1 - EDGE)).max(0.0);
    let across = |left: f32| left >= EDGE && left + WIDTH <= window.0 - EDGE;
    let places = [(right, top), (right, bottom), (left, top), (left, bottom)];
    let (x, y) = places
        .into_iter()
        .find(|(x, y)| across(*x) && over(*y) == 0.0)
        .or_else(|| places.into_iter().find(|(x, _)| across(*x)))
        .unwrap_or((right, top));
    let into = |at: f32, long: f32, room: f32| at.min(room - EDGE - long).max(EDGE);
    (
        pixel(into(x, WIDTH, window.0)),
        pixel(into(y, height, window.1)),
    )
}

/// What the user can do with an event with a button.
struct Can {
    edit: bool,
    delete: bool,
    block: bool,
    unblock: bool,
}

impl Can {
    fn of(s: &State, event: &Event) -> Self {
        // An event that the account does not have yet cannot be changed again. A block that was changed
        // elsewhere is no longer MyCal's to remove: it goes as any event does.
        let (known, block) = (!event.pending, event.block_of.is_some());
        let changed = is_changed_block(event);
        Self {
            edit: known && !block && event.editable,
            delete: known && (!block || changed) && can_delete(event),
            block: known && s.can_block(event),
            unblock: known && block && !changed,
        }
    }
}

/// The actions without a button of their own.
fn more_menu(event: &Event) -> Vec<Row> {
    let mut rows: Vec<Row> = vec![];
    if can_reply(event) && !is_icloud(&event.source_id) {
        let own = event.clone();
        rows.push(
            Item::new("No, with a note…", move |s: &mut State, tx| {
                s.respond(own.clone(), Reply::Declined, true, tx);
            })
            .into(),
        );
    }
    let url = event.url.as_deref().unwrap_or_default().trim().to_owned();
    if url.to_lowercase().starts_with("http") && is_google(&event.source_id) {
        rows.push(
            Item::new("Open in Google Calendar", move |s: &mut State, tx| {
                s.open_url(&url, tx);
            })
            .into(),
        );
    }
    rows
}

/// A line of text of the event, this far under the one before.
fn said(t: &Theme, content: &str, style: TextStyle, color: Color, over: f32) -> El {
    flow(t, content, style, color, INNER, |line, _| line)
        .ml(LEAD)
        .mt(over)
}

/// The buttons of the head, with their keys.
fn tools(s: &State, t: &Theme, event: &Event, can: &Can) -> Vec<(&'static str, El)> {
    let mut tools = vec![];
    if can.edit {
        let own = event.clone();
        let edit = icon_button(t, "details-edit", &icons::PENCIL, "Edit", move |s, tx| {
            s.edit_event(own.clone(), tx);
        });
        tools.push(("details-edit", edit));
    }
    if can.delete {
        let own = event.clone();
        let delete = icon_button(t, "details-delete", &icons::BIN, "Delete", move |s, tx| {
            s.delete_event(own.clone(), tx);
        });
        tools.push(("details-delete", delete));
    }
    if !more_menu(event).is_empty() {
        let own = event.clone();
        let shape = |open| icon_button(t, "details-more", &icons::DOTS, "More", open);
        let more = menu_button(s, "details-more", move |_| more_menu(&own), shape);
        let more = if s.on_menu_button("details-more") {
            more.fill(t.hover)
        } else {
            more
        };
        tools.push(("details-more", more));
    }
    tools
}

fn head(t: &Theme, title: &str, color: Color, tools: Vec<El>) -> El {
    let count = tools.len() as f32;
    let width = t.control * count;
    let style = TextStyle {
        line_height: 17.0 * 1.25,
        ..t.display(17.0)
    };
    let room = ROOM - LEAD - 10.0 + 8.0 - width;
    let title = flow(t, title, style, t.text, room, |line, _| line)
        .role("heading")
        .label(title)
        .ml(LEAD);
    let dot = el()
        .absolute(0.0, 5.0)
        .size(10.0, 10.0)
        .radius(t.check_radius)
        .fill(color);
    let least = if tools.is_empty() {
        0.0
    } else {
        t.control - 4.0
    };
    col()
        .w(ROOM)
        .min_h(least)
        .items_start()
        .child(title)
        .child(dot)
        .child(row().absolute(ROOM + 8.0 - width, -4.0).children(tools))
}

fn badges(t: &Theme, event: &Event) -> Option<El> {
    let answer = event.response.map(|response| match response {
        Reply::Pending => "Not answered",
        Reply::Accepted => "Going",
        Reply::Maybe => "Maybe",
        Reply::Declined => "Declined",
    });
    let labels: Vec<&str> = [
        event.kind.map(crate::model::Kind::label),
        answer,
        event.pending.then_some("Not saved yet"),
        (!event.busy).then_some("Free"),
        (!event.editable).then_some("Read-only"),
    ]
    .into_iter()
    .flatten()
    .collect();
    (!labels.is_empty()).then(|| {
        row()
            .flex_wrap()
            .w(INNER)
            .ml(LEAD)
            .mt(8.0)
            .gap(4.0)
            .children(labels.into_iter().map(|label| badge(t, label)))
    })
}

/// The button that joins the meeting, and the one about blocks.
fn actions(t: &Theme, event: &Event, meeting: Option<&Meeting>, can: &Can) -> Option<El> {
    let join = meeting.map(|meeting| {
        let label = format!("Join {}", meeting.app.unwrap_or("meeting"));
        let url = meeting.url.clone();
        let join = move |s: &mut State, tx: &mut Tx| s.open_url(&url, tx);
        led_button(
            t,
            "details-join",
            &icons::CAMERA,
            &label,
            Look::Primary,
            false,
            join,
        )
        .role("link")
    });
    let own = event.clone();
    let block = if can.unblock {
        let remove = move |s: &mut State, tx: &mut Tx| s.remove_block(&own, tx);
        Some(button(
            t,
            "details-block",
            "Remove block",
            Look::Plain,
            remove,
        ))
    } else if can.block {
        let open = move |s: &mut State, tx: &mut Tx| s.block_event(&own, tx);
        Some(button(t, "details-block", "Block on…", Look::Plain, open))
    } else {
        None
    };
    (join.is_some() || block.is_some()).then(|| {
        row()
            .flex_wrap()
            .w(INNER)
            .ml(LEAD)
            .mt(12.0)
            .gap(8.0)
            .children(join)
            .children(block)
    })
}

/// The meeting's ID and passcode, for typing into a meeting room.
fn access(s: &State, t: &Theme, meeting: &Meeting) -> Option<El> {
    let passcode = meeting.passcode.as_deref();
    let rows: Vec<(&str, &str)> = meeting
        .id
        .iter()
        .map(|(label, id)| (*label, id.as_str()))
        .chain(passcode.map(|code| ("Passcode", code)))
        .collect();
    let style = t.lined(12.0, 400.0, 16.0);
    let wide = |label: &str| rune::text::measure(label, &[], style, None).0;
    let names = rows.iter().map(|(label, _)| wide(label));
    let names = names.fold(0.0, f32::max);
    (!rows.is_empty()).then(|| {
        col()
            .ml(LEAD)
            .mt(8.0)
            .gap(4.0)
            .children(rows.into_iter().map(|(label, value)| {
                let name = text(label.to_owned())
                    .font(style)
                    .color(t.text_2)
                    .selectable(true)
                    .selection_style(t.selection);
                row()
                    .items_center()
                    .gap(8.0)
                    .child(el().w(names).child(name))
                    .child(copy_code(t, s, label, value))
            }))
    })
}

/// Whether the location only names the event's rooms, as Google writes it. A room is no place on a map.
fn names_rooms(place: &str, rooms: &[Room]) -> bool {
    let names = rooms.iter().map(|room| room.name.trim());
    let rest = names
        .filter(|name| !name.is_empty())
        .fold(place.to_owned(), |rest, name| rest.replace(name, ""));
    rest != place
        && rest
            .chars()
            .all(|c| c.is_whitespace() || matches!(c, ',' | ';'))
}

fn where_it_is(t: &Theme, place: &str, rooms: &[Room]) -> El {
    let mut parts = meeting::linked(place);
    if parts.iter().all(|part| part.url.is_none()) && !names_rooms(place, rooms) {
        let query: String = url::form_urlencoded::byte_serialize(place.as_bytes()).collect();
        let map = format!(
            "https://www.google.com/maps/search/?api=1&query={}",
            query.replace('+', "%20")
        );
        parts = vec![Part::link(place, map)];
    }
    linked_line(t, &parts, t.text, INNER).help(place)
}

/// The rooms booked for the event, each with whether the room said yes.
fn rooms(t: &Theme, rooms: &[Room]) -> El {
    let style = t.font(t.control_text, 400.0);
    let wide = |words: &str| rune::text::measure(words, &[], style, None).0;
    let line = |room: &Room| {
        let (state, color) = match room.response {
            Reply::Accepted => ("Booked", t.text_3),
            Reply::Declined => ("Declined", t.bad),
            Reply::Maybe => ("Not sure yet", t.text_3),
            Reply::Pending => ("Waiting", t.text_3),
        };
        // Both give way, each by its share.
        let (name, answer) = (wide(&room.name), wide(state));
        let share = ((INNER - 8.0) / (name + answer)).min(1.0);
        let answer = words(t, state, t.control_text, 400.0, color);
        let answer = if share < 1.0 {
            answer.w(css(wide(state) * share)).wrap_anywhere()
        } else {
            answer
        };
        row()
            .items_start()
            .gap(8.0)
            .child(cut_text(
                &room.name,
                style,
                t.text,
                css(name * share) + if share < 1.0 { 0.0 } else { 1.0 },
                |words, _| words,
            ))
            .child(answer)
    };
    col()
        .role("list")
        .label("Rooms")
        .gap(2.0)
        .children(rooms.iter().map(line))
}

/// The answers in the order the list shows them: who comes first, who does not last.
fn answers(t: &Theme) -> [(Reply, &'static str, Color); 4] {
    [
        (Reply::Accepted, "Yes", t.good),
        (Reply::Maybe, "Maybe", t.maybe),
        (Reply::Pending, "No answer", t.text_3),
        (Reply::Declined, "No", t.bad),
    ]
}

/// A guest's answer as a small round mark. Its shape says it too, for someone who does not tell the
/// colors apart.
fn mark(t: &Theme, response: Reply, color: Color) -> El {
    let sign = |sign: &'static Icon| icon(sign, 10.0).color(Color::WHITE);
    let letter = |letter: &str| {
        text(letter.to_owned())
            .font(t.lined(9.0, 700.0, 9.0))
            .color(Color::WHITE)
    };
    el().size(14.0, 14.0)
        .radius(7.0)
        .center()
        .a11y_hidden()
        .fill(color)
        .child(match response {
            Reply::Accepted => sign(&icons::SAID_YES),
            Reply::Declined => sign(&icons::SAID_NO),
            Reply::Maybe => letter("?"),
            Reply::Pending => letter("…"),
        })
}

fn guest(t: &Theme, guest: &Guest, color: Color) -> El {
    let email = guest.email.as_str();
    let face = el()
        .size(26.0, 26.0)
        .child(avatar(t, guest.name.as_deref(), email, 26.0))
        .child(
            mark(t, guest.response, color)
                .outline(1.5, 0.0, t.surface)
                .absolute(18.0, 16.0),
        );
    let labels = [
        guest.me.then_some("You"),
        guest.organizer.then_some("Organizer"),
    ];
    let labels: Vec<&str> = labels.into_iter().flatten().collect();
    let small = t.lined(11.0, 400.0, 15.4);
    let taken: f32 = labels
        .iter()
        .map(|label| rune::text::measure(label, &[], small, None).0 + 12.0 + 8.0)
        .sum();
    let room = INNER - 26.0 - 8.0 - taken;
    let ink = if guest.response == Reply::Declined {
        t.text_2
    } else {
        t.text
    };
    let line = |content: &str, size: f32, color| {
        cut_text(content, t.font(size, 400.0), color, room, |words, _| words)
    };
    let mut lines = col().w(room).items_start().child(line(
        guest.name.as_deref().unwrap_or(email),
        t.control_text,
        ink,
    ));
    if guest.name.is_some() && !email.is_empty() {
        lines = lines.child(line(email, t.control_text * 0.8, t.text_2));
    }
    row()
        .items_center()
        .gap(8.0)
        .child(face)
        .child(lines)
        .children(labels.into_iter().map(|label| badge(t, label)))
}

/// Who is invited and what each said. Closed, it is one line with how many gave each answer. Open, the
/// guests stand under their answer.
fn guests(t: &Theme, guests: &[Guest], listed: bool) -> El {
    let groups = answers(t).map(|(response, label, color)| {
        let mut all: Vec<&Guest> = guests
            .iter()
            .filter(|guest| guest.response == response)
            .collect();
        all.sort_by_key(|guest| !guest.organizer);
        (response, label, color, all)
    });
    let groups = groups.iter().filter(|(.., all)| !all.is_empty());
    let count = match guests.len() {
        1 => "1 guest".into(),
        count => format!("{count} guests"),
    };
    let numbers = t.numeric(t.font(t.control_text, 400.0));
    let counts = groups.clone().map(|(response, label, color, all)| {
        row()
            .items_center()
            .gap(4.0)
            .help(*label)
            .child(mark(t, *response, *color))
            .child(text(all.len().to_string()).font(numbers).color(t.text))
    });
    let line = pressable(t, "details-guests", count.as_str(), |s: &mut State, _| {
        if let Some(details) = &mut s.details {
            details.listed = !details.listed;
        }
    })
    .expanded(listed)
    .radius(t.r_s)
    .items_center()
    .gap(10.0)
    .child(words(t, count, t.control_text, 400.0, t.text))
    .children(counts);
    let all = col().items_start().child(line);
    if !listed {
        return all;
    }
    let small = t.lined(12.0, 400.0, 16.0);
    let lists = groups.map(|(_, label, color, all)| {
        let heading = row()
            .child(text(format!("{label} ")).font(small).color(t.text_2))
            .child(text(all.len().to_string()).font(small).color(t.text_3));
        col().gap(4.0).child(heading).child(
            col()
                .role("list")
                .label(*label)
                .gap(6.0)
                .children(all.iter().map(|one| guest(t, one, *color))),
        )
    });
    all.child(
        col()
            .role("group")
            .label("Guests")
            .mt(8.0)
            .gap(10.0)
            .children(lists),
    )
}

/// The names of these calendars, each once.
fn calendars<'a>(s: &State, ids: impl Iterator<Item = &'a str>) -> String {
    let mut names: Vec<(&str, &str)> = vec![];
    for id in ids {
        if names.iter().all(|(known, _)| *known != id) {
            names.push((id, s.sources.title_of(id)));
        }
    }
    let names: Vec<&str> = names.into_iter().map(|(_, name)| name).collect();
    names.join(", ")
}

/// Where, who, what, and what MyCal did with the event, each with its icon.
fn facts(s: &State, t: &Theme, event: &Event, listed: bool) -> Option<El> {
    let filled = |text: &Option<String>| text.clone().filter(|text| !text.is_empty());
    let note = |content: String| {
        let style = t.font(t.control_text, 400.0);
        let content = flow(t, &content, style, t.text_2, INNER, |line, _| line);
        info_line(t, &icons::LINES, content)
    };
    let mut lines = vec![];
    if let Some(place) = filled(&event.location) {
        let place = where_it_is(t, &place, &event.rooms);
        lines.push(info_line(t, &icons::PIN, place));
    }
    if !event.rooms.is_empty() {
        lines.push(info_line(t, &icons::OFFICE, rooms(t, &event.rooms)));
    }
    if !event.guests.is_empty() {
        let guests = guests(t, &event.guests, listed);
        lines.push(info_line(t, &icons::PEOPLE, guests));
    }
    if let Some(description) = filled(&event.description) {
        let parts = if is_icloud(&event.source_id) {
            meeting::linked(&description)
        } else {
            meeting::html(&description)
        };
        let content = linked(t, &parts, t.text_2, INNER);
        let content = col()
            .key("details-notes")
            .max_h(160.0)
            .scroll(ScrollSpec::default())
            .child(content);
        lines.push(info_line(t, &icons::LINES, content));
    }
    if let Some(of) = &event.block_of {
        let follows = match event.block_stopped.as_deref() {
            None => "It moves with that event.",
            Some("changed") => {
                "MyCal does not update it now: it has guests or was changed in another app."
            }
            Some(_) => "MyCal could not update it, and tries again.",
        };
        let calendar = s.sources.title_of(&of.source_id);
        lines.push(note(format!(
            "Blocks time for an event on {calendar}. {follows}"
        )));
    } else if !event.blocks.is_empty() {
        let on = |stopped: bool| {
            let blocks = event.blocks.iter();
            let blocks = blocks.filter(move |block| !stopped || block.stopped.is_some());
            calendars(s, blocks.map(|block| block.source_id.as_str()))
        };
        let stopped = match on(true) {
            none if none.is_empty() => none,
            names => format!(". MyCal does not update the block on {names} now."),
        };
        lines.push(note(format!("Blocked on {}{stopped}", on(false))));
    }
    if event.guests_can_modify {
        lines.push(note(
            "Guests can change this event, but only in Google Calendar.".into(),
        ));
    }
    (!lines.is_empty()).then(|| ruled(t, col().gap(8.0).children(lines)))
}

/// A part of the card under a line.
fn ruled(t: &Theme, content: El) -> El {
    let line = el().absolute(0.0, 0.0).size(ROOM, 1.0).fill(t.line);
    content.w(ROOM).mt(12.0).pt(11.0).child(line)
}

/// The answer to an invitation.
fn invitation(t: &Theme, event: &Event, account: &str) -> Option<El> {
    let response = event.response?;
    let icloud = is_icloud(&event.source_id);
    if !can_reply(event) {
        return icloud.then(|| {
            let style = t.lined(12.0, 400.0, 16.0);
            let note = "Answer this invitation in Apple Calendar.";
            said(t, note, style, t.text_2, 8.0)
        });
    }
    let question = if icloud {
        let me = event
            .guests
            .iter()
            .find(|guest| guest.me && !guest.email.is_empty());
        format!(
            "Reply as {}",
            me.map_or(account, |guest| guest.email.as_str())
        )
    } else {
        "Going?".into()
    };
    let own = event.clone();
    let options = [
        (Reply::Accepted, "Yes"),
        (Reply::Maybe, "Maybe"),
        (Reply::Declined, "No"),
    ];
    let answer = segmented(
        t,
        "details-reply",
        "Going?",
        &options,
        Some(response),
        false,
        move |s: &mut State, reply, tx: &mut Tx| s.respond(own.clone(), reply, false, tx),
    );
    let question = paragraph(t, question, t.text_2)
        .wrap_anywhere()
        .selectable(true)
        .selection_style(t.selection);
    Some(ruled(
        t,
        row()
            .items_center()
            .gap(8.0)
            .child(col().min_w(0.0).shrink().grow(1.0).child(question))
            .child(answer),
    ))
}

pub fn view(s: &State, t: &Theme) -> Option<El> {
    let details = s.details.as_ref()?;
    let event = &details.event;
    let can = Can::of(s, event);
    let meeting = meeting::of(event);
    let source = s.sources.find(&event.source_id);
    let (calendar, account) = source.map_or(("", ""), |source| {
        (source.title.as_str(), source.account.as_str())
    });
    let color = t.drawable(parse(s.sources.color_of(&event.source_id)));
    let (keys, tools): (Vec<_>, Vec<_>) = tools(s, t, event, &can).into_iter().unzip();
    let time = dates::local(&event.start)
        .zip(dates::local(&event.end))
        .map(|(start, end)| {
            dates::event_time(start, end, event.all_day, s.prefs.settings.use_24_hour)
        })
        .unwrap_or_default();
    let calendar = if account.is_empty() || account == calendar {
        calendar.to_owned()
    } else {
        format!("{calendar}, {account}")
    };
    let first = if let Some(first) = keys.first() {
        first
    } else if meeting.is_some() {
        "details-join"
    } else if can.block || can.unblock {
        "details-block"
    } else {
        "details"
    };
    let ring = details.ring && first != "details";
    let content = col()
        .w(ROOM)
        .items_start()
        .child(head(t, &event.title, color, tools))
        .child(said(t, &time, t.font(t.control_text, 400.0), t.text, 6.0))
        .child(said(
            t,
            &calendar,
            t.lined(12.0, 400.0, 16.0),
            t.text_2,
            2.0,
        ))
        .children(badges(t, event))
        .children(actions(t, event, meeting.as_ref(), &can))
        .children(meeting.as_ref().and_then(|meeting| access(s, t, meeting)))
        .children(facts(s, t, event, details.listed))
        .children(invitation(t, event, account));
    // Its height is known once it is laid out, and with it the place that it comes from.
    let card = col()
        .key(if details.height.is_some() {
            "details"
        } else {
            "details-size"
        })
        .role("dialog")
        .label(event.title.clone())
        .w(WIDTH)
        .max_h(s.window.1 - 16.0)
        .px(16.0)
        .pt(14.0)
        .pb(12.0)
        .radius(t.r_l)
        .fill(t.surface)
        .focusable(true)
        .no_focus_ring()
        .selection_group(true)
        .scroll(ScrollSpec::default())
        .child(content)
        .on_layout_tx(move |s: &mut State, [.., height], tx| {
            if let Some(details) = &mut s.details
                && details.height != Some(height)
            {
                if details.height.is_none() {
                    tx.focus_when_shown(first, ring);
                }
                details.height = Some(height);
                tx.animated();
            }
        })
        // The press goes on to what it hits: here it only closes the card.
        .on_any_press(
            |s: &mut State, _: PointerButton, at: PointerEvent, tx: &mut Tx| {
                let inside = (0.0..at.w).contains(&at.x) && (0.0..at.h).contains(&at.y);
                if !inside && s.menu.is_none() && s.asks.is_empty() {
                    s.close_details(tx);
                }
            },
        );
    let card = raised(t, card);
    Some(match details.height {
        Some(height) => {
            let (x, y) = placed(details.at, height, s.window);
            let origin = Origin::at(details.at, [x, y, WIDTH, height], true, GAP);
            appearing(t, card.absolute(x, y), origin)
        }
        None => card
            .absolute(0.0, 0.0)
            .opacity(0.0)
            .transition(Transition::none()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_card_stands_beside_its_event_inside_the_window() {
        let window = (1000.0, 600.0);
        let at = |x, y| placed([x, y, 100.0, 40.0], 300.0, window);
        assert_eq!(at(200.0, 100.0), (306.0, 100.0));
        assert_eq!(at(200.0, 500.0), (306.0, 240.0));
        assert_eq!(at(700.0, 100.0), (374.0, 100.0));
        assert_eq!(at(700.0, 500.0), (374.0, 240.0));
        // Higher than the room over and under it.
        assert_eq!(
            placed([200.0, 300.0, 100.0, 40.0], 500.0, window),
            (306.0, 95.0)
        );
    }

    #[test]
    fn a_room_is_no_place_on_a_map() {
        let room = |name: &str| Room {
            email: String::new(),
            name: name.into(),
            response: Reply::Accepted,
        };
        let rooms = [room("Atlas"), room("Borneo, second floor")];
        assert!(names_rooms("Atlas, Borneo, second floor", &rooms));
        assert!(!names_rooms("Atlas, Amsterdam", &rooms));
        assert!(!names_rooms("Amsterdam", &[]));
    }
}
