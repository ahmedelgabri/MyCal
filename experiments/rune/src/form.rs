//! The form of an event, new or existing, and for a new one on a calendar that allows it also out of
//! office, focus time and a working location. As `src/renderer/kit/forms/EventForm.tsx`.

use std::rc::Rc;

use chrono_tz::Tz;
use rune::{Cursor, El, Icon, Key, KeyEvent, TextEdit, Tx, col, el, icon, row, text};
use serde::Deserialize;
use serde_json::json;

use crate::ask::Ask;
use crate::editing::{
    Decline, Ends, Fields, Form, FormKind, On, Repeat, Repeats, RoomRef, Unit, Wrong, is_address,
    repeat_change, with_guests,
};
use crate::icons;
use crate::kit::{
    self, Look, Sheet, avatar, bare_field, button, cut_text, dialog, flow, framed, pressable,
    segmented, small_button, switch, watched, words,
};
use crate::language;
use crate::list::{Entry, Select, select};
use crate::model::{Contact, Event, Location, Place, is_google, is_icloud};
use crate::moment::Moment;
use crate::number;
use crate::search::{self, Hit, line_height, small};
use crate::sources::{Choice, by_account};
use crate::state::State;
use crate::theme::{Theme, css, parse};
use crate::when;

const WIDTH: f32 = 478.0;
const SIDE: f32 = 22.0;
/// The icon before a line and the room after it.
const LEAD: f32 = 32.0;
/// The name before a line that hangs under another line, and the room after it.
const NAMED: f32 = 58.0;

const LOCATION: &str = "form-location";
const FOUND: &str = "form-found";
pub const DESCRIPTION: &str = "form-description";
const GUEST: &str = "form-guest";

#[derive(Clone, Debug, Deserialize, PartialEq)]
struct Room {
    #[serde(flatten)]
    room: RoomRef,
    free: Option<bool>,
}

/// One suggestion under a field.
#[derive(Clone, Debug, PartialEq)]
enum Found {
    Person(Contact),
    /// The address as it is typed, under the people that match it.
    Address(String),
    Place(Place),
    Room(Room),
    /// The text as the location, so that Enter never books the first room by itself.
    Text(String),
}

/// What the fields for a guest and for a place look for.
#[derive(Default)]
struct Search {
    /// The text it was asked for: an answer for an older text is dropped.
    text: String,
    people: Vec<Contact>,
    places: Vec<Place>,
    rooms: Vec<Room>,
    active: usize,
    /// Where the field stands.
    at: [f32; 4],
}

impl Search {
    /// Drops what was found for a place, and the answers that are still on the way.
    fn end(&mut self) {
        self.text.clear();
        self.places.clear();
        self.rooms.clear();
    }
}

/// The date and time fields.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum When {
    StartDate,
    StartTime,
    EndDate,
    EndTime,
    Until,
    /// In Settings.
    WorkStart,
    WorkEnd,
}

impl When {
    pub const fn name(self) -> &'static str {
        match self {
            Self::StartDate => "Start date",
            Self::StartTime => "Start time",
            Self::EndDate => "End date",
            Self::EndTime => "End time",
            Self::Until => "Repeat until",
            Self::WorkStart => "Working hours start",
            Self::WorkEnd => "Working hours end",
        }
    }

    /// Where the form has it. The working hours are in no form.
    const fn of(self, form: &mut Form) -> Option<&mut Moment> {
        Some(match self {
            Self::StartDate => &mut form.start_date,
            Self::StartTime => &mut form.start_time,
            Self::EndDate => &mut form.end_date,
            Self::EndTime => &mut form.end_time,
            Self::Until => &mut form.until,
            Self::WorkStart | Self::WorkEnd => return None,
        })
    }

    const fn read(self, form: &Form) -> Option<&Moment> {
        Some(match self {
            Self::StartDate => &form.start_date,
            Self::StartTime => &form.start_time,
            Self::EndDate => &form.end_date,
            Self::EndTime => &form.end_time,
            Self::Until => &form.until,
            Self::WorkStart | Self::WorkEnd => return None,
        })
    }
}

type Save = Rc<dyn Fn(&mut State, String, Fields, &mut Tx)>;

/// The form that is open.
pub struct Draft {
    title: &'static str,
    pub form: Form,
    opened: Form,
    source: String,
    first: String,
    /// Calendars to pick from: any that can be written to for a new event, or those an event can move to.
    calendars: Vec<Choice>,
    /// Whether guests can be invited on the event's own calendar.
    can_invite: bool,
    creating: bool,
    /// What the user chose for a video call; it follows the guests until then.
    meet: Option<bool>,
    wrong: Wrong,
    search: Search,
    /// The location before the user typed to find a room, which must not replace it.
    location: String,
    save: Save,
    /// The description had the caret. Chromium checks its spelling only from then on.
    pub described: bool,
}

impl Draft {
    /// The Mac is in another time zone now.
    pub fn leave_zone(&mut self, from: Tz, use_24_hour: bool) {
        for form in [&mut self.form, &mut self.opened] {
            form.leave_zone(from, use_24_hour);
        }
    }

    /// Whether the user changed something in the form.
    pub fn dirty(&self) -> bool {
        self.meet.is_some() || self.source != self.first || self.form.at_rest() != self.opened
    }

    fn calendar(&self) -> Option<&Choice> {
        self.calendars
            .iter()
            .find(|choice| choice.id == self.source)
    }

    /// Google's special types exist only for new events on an account's main calendar.
    fn has_types(&self) -> bool {
        self.creating && self.calendar().is_some_and(|choice| choice.primary)
    }

    fn kind(&self) -> FormKind {
        if self.has_types() {
            self.form.kind
        } else {
            FormKind::Event
        }
    }

    fn can_book(&self) -> bool {
        is_google(&self.source)
    }

    fn invites(&self) -> bool {
        !is_icloud(&self.source)
            || self
                .calendar()
                .map_or(self.can_invite, |choice| choice.can_invite)
    }

    /// Whether the event gets a video call; `None` where it cannot have one.
    fn meets(&self, by_itself: bool) -> Option<bool> {
        let refused = self
            .calendar()
            .is_some_and(|choice| choice.can_add_meet == Some(false));
        if !self.creating || self.kind() != FormKind::Event || !self.can_book() || refused {
            return None;
        }
        let invited = !self.form.guests.is_empty() || is_address(self.form.guest_draft.text.trim());
        Some(self.meet.unwrap_or(by_itself && invited))
    }

    /// What the form says, or everything that is wrong in it.
    fn read(&self, by_itself: bool) -> Result<Fields, Wrong> {
        let mut form = self.form.clone();
        form.kind = self.kind();
        if !self.invites() {
            form.guests.clear();
            form.guest_draft = TextEdit::new("");
        }
        if !self.can_book() {
            form.rooms.clear();
        }
        let meeting = !form.guests.is_empty() || !form.guest_draft.text.trim().is_empty();
        let repeats = form.kind == FormKind::Event && form.repeat != Repeat::None;
        let read = form.read();
        if is_icloud(&self.source) && repeats && meeting {
            let mut wrong = read.err().unwrap_or_default();
            wrong.repeat = Some("iCloud meetings with guests cannot repeat in MyCal.".into());
            return Err(wrong);
        }
        let mut fields = read?;
        if self.meets(by_itself) == Some(true) {
            fields.create_google_meet = Some(true);
        }
        Ok(fields)
    }

    fn typed(&self, field: &str) -> &str {
        let form = &self.form;
        let edit = if field == GUEST {
            &form.guest_draft
        } else {
            &form.location
        };
        edit.text.trim()
    }

    /// The chosen result of the search from this field. There is none while nothing was typed or found.
    fn chosen(&self, field: &str) -> Option<usize> {
        let last = self.found(field).len().checked_sub(1)?;
        (!self.typed(field).is_empty()).then(|| self.search.active.min(last))
    }

    /// What stands under the field for a guest or for a place.
    fn found(&self, field: &str) -> Vec<Found> {
        let form = &self.form;
        if field == GUEST {
            let typed = form.guest_draft.text.trim();
            let people = self.search.people.iter();
            // Someone already invited is not suggested again.
            let people = people.filter(|contact| !form.guests.contains(&contact.email));
            let mut found: Vec<_> = people.cloned().map(Found::Person).collect();
            if !found.is_empty() && typed.contains('@') {
                found.push(Found::Address(typed.into()));
            }
            return found;
        }
        let typed = &form.location.text;
        let places = self.search.places.iter();
        let places = places.filter(|place| place.text() != typed.trim());
        let rooms = self.search.rooms.iter();
        let rooms = rooms.filter(|found| !form.rooms.contains(&found.room));
        let mut found: Vec<_> = places.cloned().map(Found::Place).collect();
        if self.can_book() {
            found.extend(rooms.cloned().map(Found::Room));
        }
        if matches!(found.first(), Some(Found::Room(_))) {
            found.insert(0, Found::Text(typed.clone()));
        }
        found
    }
}

impl State {
    /// What a date or time field of the open form, or of Settings, says.
    pub fn moment(&self, field: When) -> Option<&Moment> {
        match self.asks.last() {
            Some(Ask::Event(draft)) => field.read(&draft.form),
            Some(Ask::Settings(opened)) => opened.hour(field),
            _ => None,
        }
    }

    pub fn set_moment(&mut self, field: When, moment: Moment) {
        let Some(draft) = draft(self) else {
            self.set_hour(field, moment);
            return;
        };
        if let Some(place) = field.of(&mut draft.form) {
            *place = moment;
            if field == When::StartDate {
                draft.form.start_changed();
            }
        }
    }
}

pub fn draft(s: &mut State) -> Option<&mut Draft> {
    match s.asks.last_mut() {
        Some(Ask::Event(draft)) => Some(draft),
        _ => None,
    }
}

/// Changes the open form.
fn on(change: impl Fn(&mut Draft) + 'static) -> impl Fn(&mut State, &mut Tx) {
    move |s, _| {
        if let Some(draft) = draft(s) {
            change(draft);
        }
    }
}

impl State {
    /// Opens the form for a new event.
    pub fn open_new(&mut self, fields: Fields, tx: &mut Tx) {
        let calendars: Vec<_> = self.sources.writable().cloned().collect();
        let kept = self.prefs.default_calendar.as_ref();
        let kept = kept.filter(|id| calendars.iter().any(|choice| choice.id == **id));
        let Some(source) = kept.or_else(|| calendars.first().map(|choice| &choice.id)) else {
            self.toast("Connect a calendar you can write to first.", tx);
            return;
        };
        let save = |s: &mut Self, source: String, fields: Fields, tx: &mut Tx| {
            s.prefs.default_calendar = Some(source.clone());
            s.prefs.save();
            let (fields, _) = repeat_change(fields, &Repeats::Never);
            s.create_event(source, fields, tx);
        };
        let source = source.clone();
        let form = Form::new(&fields, &Repeats::Never, self.prefs.settings.use_24_hour);
        self.open_form("New event", form, source, calendars, (false, true), save);
    }

    fn open_form(
        &mut self,
        title: &'static str,
        form: Form,
        source: String,
        calendars: Vec<Choice>,
        (can_invite, creating): (bool, bool),
        save: impl Fn(&mut Self, String, Fields, &mut Tx) + 'static,
    ) {
        self.asks.push(Ask::Event(Box::new(Draft {
            title,
            opened: form.at_rest(),
            location: form.location.text.clone(),
            form,
            first: source.clone(),
            source,
            calendars,
            can_invite,
            creating,
            meet: None,
            wrong: Wrong::default(),
            search: Search::default(),
            save: Rc::new(save),
            described: false,
        })));
    }

    /// Opens the form for an event that is there already. For one of a series, how it repeats is asked first.
    pub fn edit_event(&mut self, event: Event, tx: &mut Tx) {
        self.close_details(tx);
        if !event.recurring {
            self.edit_with(event, &Repeats::Never);
            return;
        }
        let args = [json!(event.key()), event.start.as_str().into()];
        self.ask("repeatOf", args, move |s, rule, _| {
            // A rule that cannot be read stays as it is.
            let repeats = rule.map_or(Repeats::Other, |rule| Repeats::read(&rule));
            s.edit_with(event, &repeats);
        });
    }

    fn edit_with(&mut self, event: Event, repeats: &Repeats) {
        let calendars: Vec<_> = self.destinations(&event).into_iter().cloned().collect();
        let choose = calendars.len() > 1 && !is_icloud(&event.source_id);
        let own = self.sources.find(&event.source_id);
        let can_invite = if event.scheduling {
            event.editable
        } else {
            own.is_some_and(|choice| choice.can_invite)
        };
        let fields = Fields::of(&event);
        let form = Form::new(&fields, repeats, self.prefs.settings.use_24_hour);
        let (source, repeats) = (event.source_id.clone(), repeats.clone());
        let calendars = if choose { calendars } else { vec![] };
        self.open_form(
            "Edit event",
            form,
            source,
            calendars,
            (can_invite, false),
            move |s, target, fields, tx| {
                let (fields, whole) = repeat_change(fields, &repeats);
                s.save_event(event.clone(), target, fields, whole, tx);
            },
        );
    }

    /// Saves the form when nothing is wrong in it.
    pub fn save_form(&mut self, tx: &mut Tx) {
        let by_itself = self.prefs.settings.auto_google_meet;
        let Some(draft) = draft(self) else {
            return;
        };
        match draft.read(by_itself) {
            Err(wrong) => draft.wrong = wrong,
            Ok(fields) => {
                let (save, source) = (Rc::clone(&draft.save), draft.source.clone());
                self.asks.pop();
                save(self, source, fields, tx);
            }
        }
    }

    /// The text of the field for a guest changed.
    fn guest_typed(&mut self) {
        let Some(draft) = draft(self) else {
            return;
        };
        let typed = draft.form.guest_draft.text.clone();
        // Spaces in the names of people are still part of the search.
        if typed.contains(',') || (typed.contains('@') && typed.contains(char::is_whitespace)) {
            self.add_guest(&typed);
            return;
        }
        draft.wrong.guests = None;
        draft.search.active = 0;
        draft.search.text.clone_from(&typed);
        if typed.trim().is_empty() {
            draft.search.people.clear();
            return;
        }
        self.ask(
            "searchContacts",
            [typed.as_str().into()],
            move |s, people: Result<Vec<Contact>, String>, _| {
                if let Some(draft) = self::draft(s).filter(|draft| draft.search.text == typed) {
                    draft.search.people = people.unwrap_or_default();
                }
            },
        );
    }

    fn add_guest(&mut self, typed: &str) {
        let Some(draft) = draft(self) else {
            return;
        };
        match with_guests(&draft.form.guests, typed) {
            Ok(guests) => {
                draft.form.guests = guests;
                draft.form.guest_draft.replace_text("");
                draft.wrong.guests = None;
                draft.search.people.clear();
            }
            Err(message) => {
                draft.form.guest_draft = TextEdit::new(typed.trim());
                draft.wrong.guests = Some(message);
            }
        }
    }

    /// The text of the location changed: looks for rooms first where one can be booked, then for places.
    fn location_typed(&mut self) {
        let maps = self.prefs.settings.suggest_map_places;
        let Some(draft) = draft(self) else {
            return;
        };
        let typed = draft.form.location.text.clone();
        if typed.trim().is_empty() {
            draft.search.end();
            return;
        }
        draft.search.active = 0;
        draft.search.text.clone_from(&typed);
        let mut form = draft.form.clone();
        form.kind = draft.kind();
        let span = draft.can_book().then(|| form.span().ok()).flatten();
        let source = draft.source.clone();
        let Some((start, end)) = span else {
            self.look_for_places(typed, vec![], maps);
            return;
        };
        let args = [&source, &typed, &start, &end].map(|text| text.as_str().into());
        self.ask(
            "searchRooms",
            args,
            move |s, rooms: Result<Vec<Room>, String>, _| {
                if self::draft(s).is_some_and(|draft| draft.search.text == typed) {
                    s.look_for_places(typed, rooms.unwrap_or_default(), maps);
                }
            },
        );
    }

    fn look_for_places(&self, typed: String, rooms: Vec<Room>, maps: bool) {
        // A known room is not for a search on a map: its name stays on this Mac.
        let args = [typed.as_str().into(), (maps && rooms.is_empty()).into()];
        self.ask(
            "searchPlaces",
            args,
            move |s, places: Result<Vec<Place>, String>, _| {
                if let Some(draft) = self::draft(s).filter(|draft| draft.search.text == typed) {
                    draft.search.places = places.unwrap_or_default();
                    draft.search.rooms = rooms;
                }
            },
        );
    }

    fn pick_found(&mut self, field: &str, at: usize) {
        let Some(draft) = draft(self) else {
            return;
        };
        let Some(found) = draft.found(field).into_iter().nth(at) else {
            return;
        };
        match found {
            Found::Person(Contact { email: address, .. }) | Found::Address(address) => {
                self.add_guest(&address);
                return;
            }
            Found::Room(room) => draft.form.rooms.push(room.room),
            Found::Place(place) => draft.location = place.text(),
            Found::Text(text) => draft.location = text,
        }
        draft.form.location = TextEdit::new(draft.location.as_str());
        draft.search.end();
    }

    /// A key in the field for a guest or a place. True when it is not for the text.
    fn search_key(&mut self, field: &'static str, event: &KeyEvent) -> bool {
        let Some(draft) = draft(self) else {
            return false;
        };
        let found = draft.found(field).len();
        if let Some(active) = search::moved(draft.search.active, found, event) {
            draft.search.active = active;
            return true;
        }
        let guests = field == GUEST;
        let typed = draft.form.guest_draft.text.clone();
        let active = draft.search.active.min(found.saturating_sub(1));
        match event.key {
            Key::Backspace if guests && typed.is_empty() => draft.form.guests.pop().is_some(),
            // In a list of addresses Tab takes the address, and only leaves an empty field.
            Key::Tab if !guests || event.mods.shift || typed.trim().is_empty() => false,
            Key::Enter | Key::Tab if found > 0 => {
                self.pick_found(field, active);
                true
            }
            Key::Enter | Key::Tab if guests && !typed.trim().is_empty() => {
                self.add_guest(&typed);
                true
            }
            _ => false,
        }
    }
}

/// One line of the form with what it is about as a picture, which stays at the first control of a taller
/// line.
fn lined(t: &Theme, name: &str, sign: Option<&'static Icon>, width: f32, content: El) -> El {
    let mut lead = row().size(SIDE, t.control).items_center().help(name);
    if let Some(sign) = sign {
        lead = lead.child(icon(sign, 16.0).color(t.text_3));
    }
    let content = row()
        .w(width)
        .min_h(t.control)
        .items_center()
        .child(content);
    row()
        .items_start()
        .child(lead)
        .child(el().size(LEAD - SIDE, 1.0))
        .child(content)
}

/// What is wrong in a line, under its controls. The line has the same place in the window without it:
/// the field that has the keys must keep them when a problem shows.
fn with_problem(t: &Theme, line: El, wrong: Option<&str>, width: f32) -> El {
    let problem = wrong.map(|wrong| {
        let room = el().key("problem").pl(LEAD).pt(4.0);
        room.child(kit::problem(t, wrong, width))
    });
    col().child(line.key("line")).children(problem)
}

/// A line that hangs under another line, with its name before it.
fn named(t: &Theme, name: &str, content: El) -> El {
    row()
        .items_center()
        .child(
            el().w(NAMED)
                .child(words(t, name, t.control_text, 400.0, t.text_2)),
        )
        .child(content)
}

/// A date or a time of the form.
fn moment(s: &State, t: &Theme, draft: &Draft, field: When, width: f32) -> El {
    let ends = matches!(field, When::EndDate | When::EndTime);
    let wrong = ends && draft.wrong.times.is_some();
    let shown = field.read(&draft.form);
    el().children(shown.map(|shown| when::field(s, t, field, shown, width, wrong)))
}

/// The calendar and the type of the event, over its title.
fn heading(s: &State, t: &Theme, draft: &Draft, width: f32) -> El {
    let calendars = by_account(draft.calendars.iter().collect());
    let ids: Vec<String> = calendars.iter().map(|choice| choice.id.clone()).collect();
    let at = ids.iter().position(|id| *id == draft.source);
    let entries = calendars.iter().map(|choice| calendar_entry(t, choice));
    let types = FormKind::ALL.map(|(_, label)| Entry::new(label));
    let kind = FormKind::ALL
        .iter()
        .position(|(kind, _)| *kind == draft.kind());
    let list = |key, name, entries, at, ink, room| Select {
        key,
        name,
        entries,
        at,
        compact: true,
        open: s.lists(key),
        ink,
        room,
        fills: false,
    };
    let type_width = if draft.has_types() {
        let shown = kind.map_or("", |at| FormKind::ALL[at].1);
        css(crate::menu::wide(t, shown, t.control_text, 400.0)) + 38.0 + 8.0
    } else {
        0.0
    };
    let calendar = list(
        "form-calendar",
        "Calendar",
        entries.collect(),
        at,
        t.text,
        width - type_width,
    );
    let calendar = select(t, calendar, move |s, at, _| {
        if let Some(draft) = self::draft(s) {
            draft.source.clone_from(&ids[at]);
        }
    });
    let mut line = row().w(width).mb(4.0).child(calendar);
    if draft.has_types() {
        let list = list("form-type", "Type", types.into(), kind, t.text_2, 200.0);
        line = line
            .child(el().grow(1.0))
            .child(select(t, list, |s, at, _| {
                if let Some(draft) = self::draft(s) {
                    draft.form.kind = FormKind::ALL[at].0;
                }
            }));
    }
    line
}

/// A calendar as lists show it: under its account, with its color.
pub fn calendar_entry(t: &Theme, choice: &Choice) -> Entry {
    let named = !choice.account.is_empty();
    Entry {
        label: choice.title.clone(),
        color: Some(t.drawable(parse(&choice.color))),
        hint: choice.account.clone(),
        group: named.then(|| (choice.account.clone(), choice.from.into())),
    }
}

/// When the event is: its start, its end, and whether it takes whole days.
fn times(s: &State, t: &Theme, draft: &Draft, width: f32) -> El {
    let form = &draft.form;
    let declines = draft.kind().declines();
    let whole = form.all_day && !declines;
    let label = css(crate::menu::wide(t, "All day", t.control_text, 400.0)) + 34.0;
    let room = if declines { width } else { width - 8.0 - label };
    let fields = if whole {
        let mut days = col().w(room).gap(4.0);
        days = days.child(moment(s, t, draft, When::StartDate, room));
        let last = form.end_date.day().filter(|_| form.more_days > 0);
        if let Some(last) = last {
            let last = format!("Through {}", language::day(last, language::DATE));
            let line = text(last).font(t.lined(12.0, 400.0, 16.0)).color(t.text_2);
            days = days.child(line);
        }
        days
    } else {
        let first = css((room - 8.0) * 1.3 / 2.3);
        let second = room - 8.0 - first;
        let line = |date, time| {
            row()
                .gap(8.0)
                .child(moment(s, t, draft, date, first))
                .child(moment(s, t, draft, time, second))
        };
        col()
            .gap(8.0)
            .child(line(When::StartDate, When::StartTime))
            .child(line(When::EndDate, When::EndTime))
    };
    let mut line = row().w(width).gap(8.0).items_end().child(fields);
    if !declines {
        let (all_day, switch) =
            switched(t, "form-all-day", "All day", form.all_day, |draft, on| {
                draft.form.take_whole_days(on);
            });
        let label = words(t, "All day", t.control_text, 400.0, t.text_2);
        line = line.child(all_day.gap(6.0).child(switch).child(label));
    }
    let line = lined(t, "Time", Some(&icons::CLOCK), width, line);
    with_problem(t, line, draft.wrong.times.as_deref(), width)
}

/// A line that can be pressed all over to turn its switch, and that switch.
fn switched(
    t: &Theme,
    key: &'static str,
    name: &'static str,
    on: bool,
    change: impl Fn(&mut Draft, bool) + Clone + 'static,
) -> (El, El) {
    let same = change.clone();
    let turn = move |s: &mut State, on: bool, _: &mut Tx| {
        if let Some(draft) = draft(s) {
            change(draft, on);
        }
    };
    let line = row()
        .key(format!("{key}-line"))
        .h(t.control)
        .items_center()
        .cursor(Cursor::Default)
        .on_press(self::on(move |draft| same(draft, !on)));
    (line, switch(t, key, name, on, turn))
}

const REPEATS: [(Repeat, &str); 6] = [
    (Repeat::None, "Does not repeat"),
    (Repeat::Plain(Unit::Day), "Every day"),
    (Repeat::Plain(Unit::Week), "Every week"),
    (Repeat::Plain(Unit::Month), "Every month"),
    (Repeat::Plain(Unit::Year), "Every year"),
    (Repeat::Custom, "Custom…"),
];
/// Only for a series whose rule the form has no fields for; left as it is, the rule stays.
const OTHER_REPEAT: (Repeat, &str) = (Repeat::Other, "Custom, set elsewhere");
const ENDS: [(Ends, &str); 3] = [
    (Ends::Never, "Never"),
    (Ends::Date, "On a date"),
    (Ends::Count, "After a number of times"),
];

/// A list to pick one of a few values from.
fn pick<V: Copy + PartialEq + 'static, L: AsRef<str>>(
    t: &Theme,
    (key, name): (&str, &str),
    options: &[(V, L)],
    value: V,
    (room, fills): (f32, bool),
    change: impl Fn(&mut Draft, V) + 'static,
) -> El {
    let values: Vec<V> = options.iter().map(|(value, _)| *value).collect();
    let list = Select {
        key,
        name,
        entries: options
            .iter()
            .map(|(_, label)| Entry::new(label.as_ref()))
            .collect(),
        at: values.iter().position(|one| *one == value),
        compact: false,
        open: false,
        ink: t.text,
        room,
        fills,
    };
    select(t, list, move |s, at, _| {
        if let Some(draft) = draft(s) {
            change(draft, values[at]);
        }
    })
}

/// A plain text field of the form.
pub fn typed(
    s: &State,
    t: &Theme,
    (key, name, hint): (&str, &str, &str),
    draft: &Draft,
    edit: fn(&mut Form) -> &mut TextEdit,
    shown: fn(&Form) -> &TextEdit,
) -> El {
    kit::field(t, s, key, name, shown(&draft.form), hint)
        .on_edit_opt(move |s: &mut State| self::draft(s).map(|draft| edit(&mut draft.form)))
        .on_submit(State::save_form)
}

/// How the event repeats. The plain choices need no more; "Custom…" shows the interval, the days and the
/// end.
fn repeats(s: &State, t: &Theme, draft: &Draft, width: f32) -> Vec<El> {
    let form = &draft.form;
    let mut options = REPEATS.to_vec();
    if form.repeat == Repeat::Other {
        options.push(OTHER_REPEAT);
    }
    let list = pick(
        t,
        ("form-repeat", "Repeat"),
        &options,
        form.repeat,
        (width, true),
        |draft, repeat| draft.form.repeat = repeat,
    );
    let line = lined(t, "Repeat", Some(&icons::REPEAT), width, list);
    let mut lines = vec![with_problem(t, line, draft.wrong.repeat.as_deref(), width)];
    if form.repeat != Repeat::Custom {
        return lines;
    }
    let width = width + LEAD - NAMED;
    let every = number::field(
        s,
        t,
        ("form-every", "Repeat every"),
        draft,
        |form| &mut form.every,
        |form| &form.every,
    );
    let unit = pick(
        t,
        ("form-unit", "Repeat unit"),
        &Unit::ALL,
        form.unit,
        (width - 88.0, true),
        |draft, unit| draft.form.unit = unit,
    );
    let every = row().gap(8.0).child(every.w(80.0)).child(unit);
    lines.push(named(t, "Every", every));
    if form.unit == Unit::Month {
        let (options, chosen) = form.monthly();
        let list = pick::<On, String>(
            t,
            ("form-on", "Repeat on"),
            &options,
            chosen,
            (width, true),
            |draft, on| draft.form.on = on,
        );
        lines.push(named(t, "On", list));
    }
    if form.unit == Unit::Week {
        lines.push(named(t, "On", weekdays(t, form).w(width)));
    }
    let date = form.ends == Ends::Date;
    let room = if form.ends == Ends::Count {
        width - 88.0
    } else {
        width
    };
    let list = pick(
        t,
        ("form-ends", "Repeat ends"),
        &ENDS,
        form.ends,
        (room, !date),
        |draft, ends| draft.form.ends = ends,
    );
    let mut ends = row().gap(8.0).child(list);
    if date {
        let list = css(crate::menu::wide(t, ENDS[1].1, t.control_text, 400.0)) + 38.0;
        ends = ends.child(moment(s, t, draft, When::Until, width - 8.0 - list));
    }
    if form.ends == Ends::Count {
        let count = number::field(
            s,
            t,
            ("form-count", "Number of times"),
            draft,
            |form| &mut form.count,
            |form| &form.count,
        );
        ends = ends.child(count.w(80.0));
    }
    lines.push(named(t, "Ends", ends));
    if let Ok(Some(Some(rule))) = form.rule() {
        let style = t.font(t.control_text, 400.0);
        let sentence = flow(
            t,
            &rule.sentence(),
            style,
            t.text,
            width + NAMED,
            |line, _| line,
        );
        lines.push(sentence);
    }
    lines
}

/// Monday first.
fn weekdays(t: &Theme, form: &Form) -> El {
    let days = [1, 2, 3, 4, 5, 6, 0].map(|day| {
        let on = form.weekdays.contains(&day);
        let look = if on { Look::Primary } else { Look::Plain };
        let (key, name) = (format!("form-day-{day}"), language::weekday(day));
        let short = language::weekday_as(day, language::SHORT_WEEKDAY);
        let toggle = self::on(move |draft| {
            let days = &mut draft.form.weekdays;
            if let Ok(at) = days.binary_search(&day) {
                days.remove(at);
            } else {
                days.push(day);
                days.sort_unstable();
            }
        });
        small_button(t, key, &short, look, toggle)
            .label(name)
            .help(name)
            .checked(on)
    });
    row()
        .role("group")
        .label("Repeat on")
        .gap(4.0)
        .flex_wrap()
        .children(days)
}

/// Something that was added to a field, and a button that takes it out. `lead` stands before it.
fn chip(
    t: &Theme,
    key: &str,
    name: &str,
    lead: Option<El>,
    room: f32,
    remove: impl Fn(&mut Draft) + 'static,
) -> El {
    let led = lead.is_some();
    let around = if led { 4.0 + 20.0 + 4.0 } else { 10.0 } + 4.0 + 16.0 + 4.0;
    let style = t.font(t.control_text, 400.0);
    let label = cut_text(name, style, t.text, room - around, |words, _| words);
    let cross = pressable(
        t,
        format!("{key}-remove"),
        format!("Remove {name}"),
        on(remove),
    )
    .size(16.0, 16.0)
    .center()
    .radius(8.0)
    .hover_fill(t.selected)
    .child(icon(&icons::CROSS, 10.0).color(t.text_2));
    let chip = row()
        .key(key.to_owned())
        .h(t.control_small)
        .items_center()
        .gap(4.0)
        .pr(4.0);
    let chip = if led {
        chip.pl(4.0)
            .radius((t.r_m - 4.0).max(2.0))
            .fill(crate::theme::mix(t.input, t.text, 0.16))
            .box_shadow(kit::ring_inside(1.0, t.ring.alpha(t.ring.a * 0.75)))
    } else {
        chip.pl(10.0).radius(t.control_small / 2.0).fill(t.field)
    };
    chip.children(lead).child(label).child(cross)
}

/// A field with a list under it, and with what was added before its text.
fn searched(
    s: &State,
    t: &Theme,
    draft: &Draft,
    key: &'static str,
    width: f32,
    chips: Vec<El>,
) -> El {
    let guests = key == GUEST;
    let (name, hint) = match (guests, draft.can_book()) {
        (true, _) => ("Add a guest", "Add a guest"),
        (_, true) => ("Location", "Add location or room"),
        _ => ("Location", "Add location"),
    };
    let edit = if guests {
        &draft.form.guest_draft
    } else {
        &draft.form.location
    };
    let input = bare_field(t, key, name, edit, hint, t.control_text)
        .on_edit_opt(move |s: &mut State| {
            let form = &mut self::draft(s)?.form;
            Some(if guests {
                &mut form.guest_draft
            } else {
                &mut form.location
            })
        })
        .on_input_change(move |s: &mut State, _: &mut Tx| {
            if guests {
                s.guest_typed();
            } else {
                s.location_typed();
            }
        })
        .on_input_key(move |s: &mut State, event: &KeyEvent, _: &mut Tx| s.search_key(key, event))
        .on_submit(State::save_form);
    let input = watched(input, key);
    let place = move |s: &mut State, at: [f32; 4], tx: &mut Tx| {
        if let Some(draft) = self::draft(s).filter(|draft| draft.search.at != at) {
            draft.search.at = at;
        } else {
            tx.live_only();
        }
    };
    let focused = s.has_caret(key);
    let active = focused.then(|| draft.chosen(key)).flatten();
    let input = search::looks_in(input, FOUND, active);
    let frame = if guests || !chips.is_empty() {
        let gap = if guests { 0.0 } else { 4.0 };
        row()
            .flex_wrap()
            .items_center()
            .min_h(t.control)
            .gap(gap)
            .px(2.0)
            .py(2.0)
            .children(chips)
            .child(
                input
                    .h(t.control_small)
                    .px(6.0)
                    .min_w(96.0)
                    .grow(1.0)
                    .flex_basis(0.0),
            )
    } else {
        row()
            .h(t.control)
            .child(input.h(t.control).w(width).px(8.0))
    };
    let frame = framed(t, frame.w(width), focused, false);
    if focused {
        frame.on_layout_tx(place)
    } else {
        frame
    }
}

fn location(s: &State, t: &Theme, draft: &Draft, width: f32) -> El {
    let rooms = if draft.can_book() {
        draft.form.rooms.as_slice()
    } else {
        &[]
    };
    let chips = rooms.iter().enumerate().map(|(at, room)| {
        let key = format!("form-room-{at}");
        chip(t, &key, &room.name, None, width - 4.0, move |draft| {
            draft.form.rooms.remove(at);
        })
    });
    let field = searched(s, t, draft, LOCATION, width, chips.collect());
    // Whoever leaves the field means what is in it.
    let field = field.on_focus_within_change(|s: &mut State, inside, _: &mut Tx| {
        if let Some(draft) = self::draft(s).filter(|_| !inside) {
            draft.location.clone_from(&draft.form.location.text);
            draft.search.end();
        }
    });
    lined(t, "Location", Some(&icons::PIN), width, field)
}

/// Pick a person by name, or enter an address.
fn guests(s: &State, t: &Theme, draft: &Draft, width: f32) -> El {
    let chips = draft.form.guests.iter().enumerate().map(|(at, guest)| {
        let key = format!("form-guest-{at}");
        let lead = avatar(t, None, guest, 20.0);
        let chip = chip(t, &key, guest, Some(lead), width - 8.0, move |draft| {
            draft.form.guests.remove(at);
        });
        el().px(2.0).py(2.0).child(chip)
    });
    let field = searched(s, t, draft, GUEST, width, chips.collect());
    let line = lined(t, "Guests", Some(&icons::PEOPLE), width, field);
    with_problem(t, line, draft.wrong.guests.as_deref(), width)
}

fn meet(t: &Theme, on: bool, width: f32) -> El {
    let (line, switch) = switched(t, "form-meet", "Google Meet", on, |draft, on| {
        draft.meet = Some(on);
    });
    let said = on.then(|| words(t, "Link created on save", t.control_text, 400.0, t.text_2));
    let control = t.control_text;
    let line = line
        .w(width)
        .gap(8.0)
        .child(words(t, "Google Meet", control, 400.0, t.text))
        .children(said)
        .child(el().grow(1.0))
        .child(switch);
    lined(t, "Video call", Some(&icons::CAMERA), width, line)
}

/// The fields only Google's special types of events have.
fn special(s: &State, t: &Theme, draft: &Draft, width: f32) -> Vec<El> {
    let form = &draft.form;
    let kind = draft.kind();
    let mut lines = vec![];
    if kind.declines() {
        let list = pick(
            t,
            ("form-decline", "Decline"),
            &Decline::ALL,
            form.decline,
            (width, true),
            |draft, decline| draft.form.decline = decline,
        );
        lines.push(lined(t, "Decline", Some(&icons::AWAY), width, list));
        if form.decline != Decline::None {
            let message = typed(
                s,
                t,
                ("form-message", "Message", "Sent with declined invitations"),
                draft,
                |form| &mut form.decline_message,
                |form| &form.decline_message,
            );
            lines.push(lined(t, "Message", None, width, message));
        }
    }
    if kind == FormKind::FocusTime {
        let (quiet, switch) = switched(
            t,
            "form-quiet",
            "Do not disturb in chat",
            form.do_not_disturb,
            |draft, on| draft.form.do_not_disturb = on,
        );
        let label = words(t, "Do not disturb", t.control_text, 400.0, t.text);
        let quiet = quiet.gap(8.0).child(switch).child(label);
        lines.push(lined(t, "Chat", Some(&icons::FOCUS), width, quiet));
    }
    if kind == FormKind::WorkingLocation {
        let options = [
            (Location::Home, "Home"),
            (Location::Office, "Office"),
            (Location::Other, "Other"),
        ];
        let place = segmented(
            t,
            "form-place",
            "Place",
            &options,
            Some(form.place),
            false,
            |s: &mut State, place, _| {
                if let Some(draft) = self::draft(s) {
                    draft.form.place = place;
                }
            },
        );
        let mut line = row().w(width).gap(8.0).child(place);
        if form.place != Location::Home {
            let name = typed(
                s,
                t,
                ("form-place-name", "Place name", "Name"),
                draft,
                |form| &mut form.place_name,
                |form| &form.place_name,
            );
            line = line.child(el().grow(1.0).flex_basis(0.0).child(name));
        }
        lines.push(lined(t, "Place", Some(&icons::OFFICE), width, line));
    }
    lines
}

/// Whether the time is free, and a description.
fn shown_as(s: &State, t: &Theme, draft: &Draft, width: f32) -> Vec<El> {
    let mut lines = vec![];
    if draft.kind() == FormKind::Event {
        let shown = segmented(
            t,
            "form-busy",
            "Show as",
            &[(true, "Busy"), (false, "Free")],
            Some(draft.form.busy),
            false,
            |s: &mut State, busy, _| {
                if let Some(draft) = self::draft(s) {
                    draft.form.busy = busy;
                }
            },
        );
        lines.push(lined(t, "Show as", Some(&icons::PERSON), width, shown));
    }
    if draft.kind() != FormKind::WorkingLocation {
        let area = kit::text_area(
            t,
            s,
            DESCRIPTION,
            "Description",
            &draft.form.description,
            "Add description",
        );
        let area = area
            .spellcheck(draft.described)
            .on_edit_opt(|s: &mut State| self::draft(s).map(|draft| &mut draft.form.description));
        lines.push(lined(t, "Description", Some(&icons::LINES), width, area));
    }
    lines
}

/// The title, as large as a heading.
fn title(t: &Theme, draft: &Draft, width: f32) -> El {
    let style = t.display(23.0);
    let (ascent, descent) = t.letters(&style);
    let style = rune::tok::TextStyle {
        tracking: -0.69,
        line_height: ascent + descent,
        ..style
    };
    let input = rune::text_input(&draft.form.title, style)
        .key("form-title")
        .single_line()
        .align_y(rune::Align::Center)
        .label("Title")
        .placeholder("Add title", t.text_2)
        .size(width, 39.0)
        .pb(5.0)
        .on_edit_opt(|s: &mut State| self::draft(s).map(|draft| &mut draft.form.title))
        .on_submit(State::save_form)
        .autofocus();
    kit::inked(t, input)
}

pub fn view(s: &State, t: &Theme, draft: &Draft, key: &str) -> Vec<El> {
    if s.still {
        // macOS answers later than a picture of `compare` is drawn, unless it is asked to answer at once.
        for edit in [&draft.form.title, &draft.form.description] {
            rune::spell::misspelled(&edit.text, None);
        }
    }
    let sheet = Sheet {
        titled: false,
        keeps: true,
        padding: (SIDE, 21.0, 18.0),
        ..Sheet::new(key, draft.title, WIDTH)
    };
    let inner = WIDTH.min(s.window.0 - 32.0) - 2.0 * SIDE;
    let width = inner - LEAD;
    let kind = draft.kind();
    let mut lines = vec![];
    if !draft.calendars.is_empty() {
        lines.push(heading(s, t, draft, inner));
    }
    // A working location is named after its place.
    if kind != FormKind::WorkingLocation {
        lines.push(title(t, draft, inner));
    }
    lines.push(times(s, t, draft, width));
    if kind == FormKind::Event {
        lines.extend(repeats(s, t, draft, width));
        lines.push(location(s, t, draft, width));
        if let Some(on) = draft.meets(s.prefs.settings.auto_google_meet) {
            lines.push(meet(t, on, width));
        }
        if draft.invites() {
            lines.push(guests(s, t, draft, width));
        }
    }
    lines.extend(special(s, t, draft, width));
    lines.extend(shown_as(s, t, draft, width));
    let leave = button(t, "form-cancel", "Cancel", Look::Plain, |s, _| {
        s.asks.pop();
    });
    let save = button(t, "form-save", "Save", Look::Primary, State::save_form);
    let buttons = [leave, save].map(|button| button.min_w(68.0));
    lines.push(
        col()
            .w(inner)
            .child(el().size(inner, 1.0).fill(t.line))
            .child(el().pt(10.0).child(kit::actions(buttons))),
    );
    let content = col().gap(12.0).children(lines);
    dialog(t, s, sheet, [content], State::leave)
}

/// The people, rooms and places found, under the field that looks for them.
pub fn suggestions(s: &State, t: &Theme) -> Option<El> {
    let Some(Ask::Event(draft)) = s.asks.last() else {
        return None;
    };
    let (field, name) = [
        (GUEST, "Suggested guests"),
        (LOCATION, "Suggested locations"),
    ]
    .into_iter()
    .find(|(key, _)| s.has_caret(key))?;
    let found = draft.found(field);
    let active = draft.chosen(field)?;
    let typed = draft.typed(field);
    let width = draft.search.at[2];
    if width == 0.0 {
        return None;
    }
    let grouped = field == LOCATION && draft.can_book();
    let hits = found
        .iter()
        .map(|found| hit(t, found, typed, width - 24.0, grouped));
    Some(search::floating(
        s,
        t,
        (FOUND, name),
        hits.collect(),
        active,
        draft.search.at,
        move |s, at, tx| {
            s.pick_found(field, at);
            tx.focus(field, false);
        },
    ))
}

fn hit(t: &Theme, found: &Found, typed: &str, width: f32, grouped: bool) -> Hit {
    let line = line_height(t);
    let two = line + 16.0 + 12.0;
    let style = t.font(t.control_text, 400.0);
    let plain = |content: &str, width| cut_text(content, style, t.text, width, |words, _| words);
    let group = |name| grouped.then_some(name);
    match found {
        Found::Person(contact) => search::person(t, contact, typed, width),
        Found::Address(address) => {
            let content = format!("Invite “{address}” as typed");
            let content = cut_text(&content, style, t.text_2, width - 24.0, |words, _| words);
            let sign = icon(&icons::PLUS, 16.0).color(t.text_2);
            Hit {
                apart: true,
                ..Hit::new(
                    line + 12.0,
                    row().gap(8.0).items_center().child(sign).child(content),
                )
            }
        }
        Found::Place(place) => {
            let mut lines = col().child(plain(&place.name, width));
            if let Some(address) = &place.address {
                lines = lines.child(small(t, address, t.text_2, width));
            }
            let height = if place.address.is_some() {
                two
            } else {
                line + 12.0
            };
            Hit {
                group: group("Places"),
                ..Hit::new(height, lines)
            }
        }
        Found::Text(text) => Hit {
            group: group("Places"),
            ..Hit::new(
                line + 12.0,
                plain(&format!("Use “{text}” as location"), width),
            )
        },
        Found::Room(Room { room, free }) => {
            let state = free.map(|free| {
                let (label, color) = if free {
                    ("Free", t.text_2)
                } else {
                    ("Busy", t.bad)
                };
                text(label).font(t.lined(12.0, 400.0, 16.0)).color(color)
            });
            let content = row()
                .w(width)
                .items_baseline()
                .child(plain(&format!("Book {}", room.name), width - 44.0))
                .child(el().grow(1.0))
                .children(state);
            Hit {
                group: group("Rooms"),
                ..Hit::new(line + 12.0, content)
            }
        }
    }
}
