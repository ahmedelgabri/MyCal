//! The command menu: a bar to type in, and under it what matches: a date, what MyCal can do, its
//! settings, people and events. As `src/renderer/CommandMenu.tsx`, `commands.ts` and
//! `setting-commands.ts`.

use std::rc::Rc;

use chrono::NaiveDateTime;
use rune::{Color, El, Icon, Key, KeyEvent, TextEdit, Tx, col, el, icon, row, text};

use crate::ask::Ask;
use crate::form::When;
use crate::grid::View;
use crate::keys::{self, Action, SHORTCUTS};
use crate::kit::{self, Place, Sheet, cut_text, key_cap, key_cap_width, wide, words};
use crate::menu::Act;
use crate::model::{Contact, Event};
use crate::search::{self, Hit};
use crate::setting_list::{self as list, CHOICES, Choice, Section, TOGGLES};
use crate::settings_view::{Installed, Note, RELEASES, Start, shortcut_key, shown_key};
use crate::state::State;
use crate::theme::{Theme, css, parse};
use crate::{dates, icons, language, when};

const WIDTH: f32 = 512.0;
const BAR: f32 = 52.0;
const LIST: f32 = 288.0;
const FOOT: f32 = 37.0;
const EDGE: f32 = 16.0;
/// Around the lines, and inside each at its left and right.
const PADDING: f32 = 6.0;
const INSIDE: f32 = 8.0;
const KEY: &str = "commands";
const FIELD: &str = "command";
/// Only people need a pause: checking access to their calendars can ask Google.
const PAUSE_MS: u64 = 80;
const MAX_EVENTS: usize = 20;

/// What a search gave, and for which text.
struct Found<T> {
    of: String,
    all: Vec<T>,
}

impl<T> Default for Found<T> {
    fn default() -> Self {
        Self {
            of: String::new(),
            all: vec![],
        }
    }
}

impl<T: Clone> Found<T> {
    /// What to show for a text, and whether the answer for it is still on its way. Until that comes,
    /// what was found before stays as far as it matches the new text too.
    fn of(&self, typed: &str, refine: impl Fn(&[T]) -> Vec<T>) -> (Vec<T>, bool) {
        if typed.is_empty() {
            return (vec![], false);
        }
        if self.of == typed {
            return (self.all.clone(), false);
        }
        let kept = refine(&self.all);
        let waits = kept.is_empty();
        (kept, waits)
    }
}

#[derive(Default)]
pub struct Palette {
    edit: TextEdit,
    /// The setting whose values are listed, and what was typed to find it, for the way back.
    step: Option<(&'static Choice, String)>,
    active: usize,
    people: Found<Contact>,
    events: Found<Event>,
}

#[derive(Clone)]
enum Does {
    Run(Act),
    /// Lists the values of a setting.
    Values(&'static Choice),
}

#[derive(Clone)]
enum Sign {
    Icon(&'static Icon),
    Dot(Color),
}

/// One line of the menu.
struct Item {
    /// What makes it another line than the others.
    id: String,
    group: &'static str,
    label: String,
    sign: Option<Sign>,
    keys: String,
    note: String,
    /// The value that a setting has now.
    checked: bool,
    words: &'static str,
    does: Does,
}

impl Item {
    fn new(
        group: &'static str,
        label: impl Into<String>,
        sign: &'static Icon,
        run: impl Fn(&mut State, &mut Tx) + 'static,
    ) -> Self {
        let label = label.into();
        Self {
            id: label.clone(),
            group,
            label,
            sign: Some(Sign::Icon(sign)),
            keys: String::new(),
            note: String::new(),
            checked: false,
            words: "",
            does: Does::Run(Rc::new(run)),
        }
    }

    fn setting(
        label: impl Into<String>,
        words: &'static str,
        run: impl Fn(&mut State, &mut Tx) + 'static,
    ) -> Self {
        Self {
            words,
            ..Self::new("Settings", label, &icons::GEAR, run)
        }
    }

    fn noted(self, note: impl Into<String>) -> Self {
        Self {
            note: note.into(),
            ..self
        }
    }
}

/// What matches the text, the best first.
fn matching(typed: &str, items: Vec<Item>) -> Vec<Item> {
    if typed.is_empty() {
        return items;
    }
    let mut found: Vec<_> = items
        .into_iter()
        .filter_map(|item| Some((mycal::backend::rank(typed, &item.label, item.words)?, item)))
        .collect();
    found.sort_by_key(|(rank, _)| *rank);
    found.into_iter().map(|(_, item)| item).collect()
}

/// The events that match a text: those going on and to come first, then the last ones of the past.
fn matching_events(events: &[Event], typed: &str, now: NaiveDateTime) -> Vec<Event> {
    let details = |event: &Event| {
        let guests = event.guests.iter();
        let guests: Vec<String> = guests
            .map(|guest| {
                format!(
                    "{} {}",
                    guest.name.as_deref().unwrap_or_default(),
                    guest.email
                )
            })
            .collect();
        let text = |text: &Option<String>| text.clone().unwrap_or_default();
        format!(
            "{} {} {}",
            text(&event.location),
            text(&event.description),
            guests.join(" ")
        )
    };
    let mut found: Vec<_> = events
        .iter()
        .filter_map(|event| {
            let rank = mycal::backend::rank(typed, &event.title, &details(event))?;
            let (start, end) = (dates::local(&event.start)?, dates::local(&event.end)?);
            let past = end <= now;
            let from = (start - now).num_seconds();
            Some(((rank, past, if past { -from } else { from }), event))
        })
        .collect();
    found.sort_by_key(|(order, _)| *order);
    let found = found.into_iter().take(MAX_EVENTS);
    found.map(|(_, event)| event.clone()).collect()
}

fn is_address(typed: &str) -> bool {
    let Some((name, host)) = typed.split_once('@') else {
        return false;
    };
    let dotted = host
        .char_indices()
        .any(|(at, letter)| letter == '.' && at > 0 && at + 1 < host.len());
    !name.is_empty() && dotted && !host.contains('@') && !typed.contains(char::is_whitespace)
}

fn palette(s: &mut State) -> Option<&mut Palette> {
    s.asks.iter_mut().find_map(|ask| match ask {
        Ask::Palette(palette) => Some(&mut **palette),
        _ => None,
    })
}

impl State {
    /// Opens the command menu, once.
    pub fn open_commands(&mut self) {
        if palette(self).is_none() {
            self.ask_what_settings_show();
            self.asks.push(Ask::Palette(Box::default()));
        }
    }

    /// The text changed: people and events are looked for again.
    fn commands_typed(&mut self, tx: &mut Tx) {
        let Some(open) = palette(self) else { return };
        open.active = 0;
        let typed = open.edit.text.trim().to_owned();
        tx.scroll_to_y(KEY, 0.0);
        if open.step.is_some() || typed.is_empty() {
            return;
        }
        let text = typed.clone();
        self.ask(
            "searchEvents",
            [typed.as_str().into()],
            move |s, events: Result<Vec<Event>, String>, _| {
                if let Some(open) = palette(s).filter(|open| open.edit.text.trim() == text) {
                    open.events = Found {
                        of: text,
                        all: events.unwrap_or_default(),
                    };
                }
            },
        );
        if self.sources.has_google() {
            let look = move |s: &mut Self, _: &mut Tx| {
                if palette(s).is_none_or(|open| open.edit.text.trim() != typed) {
                    return;
                }
                let text = typed.clone();
                s.ask(
                    "searchPeople",
                    [typed.as_str().into()],
                    move |s, people: Result<Vec<Contact>, String>, _| {
                        if let Some(open) = palette(s).filter(|open| open.edit.text.trim() == text)
                        {
                            open.people = Found {
                                of: text,
                                all: people.unwrap_or_default(),
                            };
                        }
                    },
                );
            };
            self.after(PAUSE_MS, "command-people", look, tx);
        }
    }

    fn show_person_of(&mut self, address: &str) {
        self.change_people("lookUpPerson", [address.into(), false.into()]);
    }

    fn pick_command(&mut self, at: usize, tx: &mut Tx) {
        let Some(open) = palette(self) else { return };
        let typed = open.edit.text.clone();
        let Some(item) = palette_items(self).0.into_iter().nth(at) else {
            return;
        };
        match item.does {
            Does::Run(act) => {
                self.dismiss();
                act(self, tx);
            }
            Does::Values(choice) => {
                let now = (choice.get)(&self.prefs.settings);
                if let Some(open) = palette(self) {
                    open.step = Some((choice, typed));
                    open.edit.replace_text("");
                    open.active = now.unwrap_or(0);
                }
            }
        }
    }

    fn command_key(&mut self, event: &KeyEvent, tx: &mut Tx) -> bool {
        let Some(open) = palette(self) else {
            return false;
        };
        if event.key == Key::Backspace && open.edit.text.is_empty() {
            let Some((_, typed)) = open.step.take() else {
                return false;
            };
            open.edit.replace_text(&typed);
            open.active = 0;
            return true;
        }
        let active = open.active;
        let count = palette_items(self).0.len();
        if event.key == Key::Enter {
            self.pick_command(active.min(count.saturating_sub(1)), tx);
            return true;
        }
        let Some(at) = search::moved(active, count, event) else {
            return matches!(event.key, Key::Down | Key::Up);
        };
        if let Some(open) = palette(self) {
            open.active = at;
        }
        tx.scroll_into_view(format!("{KEY}-{at}"));
        true
    }
}

/// What MyCal can do, in the order it is listed when nothing is typed.
fn commands(s: &State) -> Vec<Item> {
    let settings = &s.prefs.settings;
    let command = |label: &str, sign, action: Option<Action>, run: fn(&mut State, &mut Tx)| Item {
        keys: action.map_or_else(String::new, |action| {
            keys::display(&keys::key_of(action, &settings.shortcuts))
        }),
        ..Item::new("Commands", label, sign, run)
    };
    let (calendar, gear) = (&icons::CALENDAR, &icons::GEAR);
    let days = Item {
        keys: settings.day_count.to_string(),
        ..command(
            &format!("{} days view", settings.day_count),
            calendar,
            None,
            |s, tx| s.show_view(View::Days, tx),
        )
    };
    vec![
        command(
            "Go to today",
            calendar,
            Some(Action::Today),
            State::go_today,
        ),
        command("New event", &icons::PLUS, None, State::new_event),
        command("Day view", calendar, Some(Action::DayView), |s, tx| {
            s.show_view(View::Day, tx);
        }),
        days,
        command("Week view", calendar, Some(Action::WeekView), |s, tx| {
            s.show_view(View::Week, tx);
        }),
        command("Month view", calendar, Some(Action::MonthView), |s, tx| {
            s.show_view(View::Month, tx);
        }),
        command("Year view", calendar, Some(Action::YearView), |s, tx| {
            s.show_view(View::Year, tx);
        }),
        command("Settings", gear, Some(Action::Settings), |s, tx| {
            s.open_settings(Start::at(Section::General), tx);
        }),
        command(
            "Hide or show the sidebar",
            gear,
            Some(Action::ToggleSidebar),
            |s, _| s.toggle_sidebar(),
        ),
        command(
            "Refresh",
            &icons::REFRESH,
            Some(Action::Refresh),
            State::refresh,
        ),
        command("Import events from a file", &icons::PLUS, None, |s, _| {
            s.choose_import(None);
        }),
    ]
}

/// Everything that Settings has: a switch turns over, a choice lists its values, and what takes a time
/// or a key opens Settings there.
fn setting_commands(s: &State) -> Vec<Item> {
    const THERE: &str = "In Settings";
    let settings = &s.prefs.settings;
    let mut items = vec![];
    for &toggle in TOGGLES {
        let is_sun = std::ptr::eq(toggle, &raw const list::REAL_SUN);
        if (is_sun && !settings.sky) || (toggle.spec.google && !s.sources.has_google()) {
            continue;
        }
        let on = (toggle.get)(settings);
        let turn = move |s: &mut State, tx: &mut Tx| {
            if !is_sun {
                s.turn(toggle, !on, tx);
                return;
            }
            s.turn_real_sun(!on, tx, |s, refused, tx| {
                if refused {
                    let start = Start::at(Section::Appearance).saying(Note::RealSun);
                    s.open_settings(start, tx);
                }
            });
        };
        let item = Item::setting(toggle.spec.command(), toggle.spec.group, turn);
        items.push(item.noted(if on { "On" } else { "Off" }));
    }
    for &choice in CHOICES {
        let now = (choice.get)(settings).and_then(|at| choice.labels.get(at));
        let item = Item::setting(choice.spec.command(), choice.spec.group, |_, _| {});
        items.push(Item {
            does: Does::Values(choice),
            ..item.noted(now.copied().unwrap_or_default())
        });
    }
    let at = |section, focus: String| {
        move |s: &mut State, tx: &mut Tx| s.open_settings(Start::on(section, focus.clone()), tx)
    };
    for (label, field, time) in [
        ("Working hours start", When::WorkStart, &settings.work_start),
        ("Working hours end", When::WorkEnd, &settings.work_end),
    ] {
        let open = at(Section::Calendar, when::part_key(field, 0));
        items.push(Item::setting(label, "", open).noted(format!("{time} · {THERE}")));
    }
    for one in &SHORTCUTS {
        let open = at(Section::Shortcuts, shortcut_key(one.action));
        let item = Item::setting(
            format!("Shortcut for {}", one.label),
            "Keyboard shortcuts keys",
            open,
        );
        let key = shown_key(one.action, &settings.shortcuts);
        items.push(item.noted(format!("{key} · {THERE}")));
    }
    let project = at(Section::Accounts, "google-project".into());
    items.push(Item::setting("Google project", "client ID secret account", project).noted(THERE));
    items.extend([
        Item::setting(
            "Reset all shortcuts to the defaults",
            "Keyboard shortcuts keys",
            |s, _| s.change_settings(|settings| settings.shortcuts.clear()),
        ),
        Item::setting("Send a test notification", "Notifications", |s, _| {
            s.tell("testNotification", []);
        }),
        Item::setting(
            "Open the macOS settings for notifications",
            "Notifications",
            |s, _| s.tell("openNotificationSettings", []),
        ),
    ]);
    let label = match s.command_line.as_ref().map(|found| found.state) {
        Some(Installed::None) => Some("Install the mycal command…"),
        Some(Installed::Installed) => Some("Remove the mycal command…"),
        _ => None,
    };
    items.extend(label.map(|label| {
        let change = |s: &mut State, _: &mut Tx| {
            s.change_command_line(|s, failure, tx| {
                if let Some(failure) = failure {
                    let start = Start::on(Section::General, "command-line");
                    s.open_settings(start.saying(Note::CommandLine(failure)), tx);
                }
            });
        };
        Item::setting(label, "Command line terminal cli", change).noted("Asks for your password")
    }));
    items.extend([
        Item::setting("Check for a new version", "About update", |s, _| {
            s.check_for_update(|s, found, tx| {
                let start = Start::on(Section::About, "check-for-update");
                s.open_settings(start.saying(Note::Version(found)), tx);
            });
        }),
        Item::setting("What is new in MyCal", "About release notes", |s, tx| {
            s.open_url(RELEASES, tx);
        }),
        Item::setting("Copy debug info", "About report a problem", |s, _| {
            s.copy_debug_info();
        }),
    ]);
    items.extend(s.account_lines().into_iter().map(|one| {
        let act = one.act;
        Item {
            id: one.id,
            ..Item::setting(
                format!("{}: {}", one.label, one.name),
                "Accounts",
                move |s, tx| {
                    act(s, tx);
                },
            )
        }
    }));
    items
}

fn person_item(address: &str, name: Option<&str>) -> Item {
    let own = address.to_owned();
    let show = move |s: &mut State, _: &mut Tx| s.show_person_of(&own);
    let label = format!("Show the calendar of {}", name.unwrap_or(address));
    let note = if name.is_some() { address } else { "Person" };
    Item {
        id: format!("person:{address}"),
        ..Item::new("People", label, &icons::PERSON, show).noted(note)
    }
}

fn event_item(s: &State, event: &Event) -> Item {
    let time = dates::local(&event.start).zip(dates::local(&event.end));
    let time = time.map(|(start, end)| {
        dates::event_time(start, end, event.all_day, s.prefs.settings.use_24_hour)
    });
    let title = if event.title.is_empty() {
        "(no title)"
    } else {
        &event.title
    };
    let (own, color) = (event.clone(), s.sources.color_of(&event.source_id));
    let show = move |s: &mut State, tx: &mut Tx| s.show_event(own.clone(), tx);
    Item {
        id: event.occurrence(),
        sign: Some(Sign::Dot(parse(color))),
        ..Item::new("Events", title, &icons::CALENDAR, show).noted(time.unwrap_or_default())
    }
}

/// The lines for what is typed, and whether more can come. A typed date or mail address stands first:
/// it is the only thing that the text can ask for.
fn palette_items(s: &State) -> (Vec<Item>, bool) {
    let open = s.asks.iter().find_map(|ask| match ask {
        Ask::Palette(open) => Some(&**open),
        _ => None,
    });
    let Some(open) = open else {
        return (vec![], false);
    };
    let typed = open.edit.text.trim();
    if let Some((choice, _)) = open.step {
        let now = (choice.get)(&s.prefs.settings);
        let values = choice.labels.iter().enumerate().map(|(at, label)| {
            let set = move |s: &mut State, _: &mut Tx| {
                s.change_settings(|settings| (choice.set)(settings, at));
            };
            Item {
                sign: None,
                checked: now == Some(at),
                ..Item::new("", *label, &icons::GEAR, set)
            }
        });
        return (matching(typed, values.collect()), false);
    }
    let google = s.sources.has_google();
    let mut items = matching(typed, commands(s));
    if !typed.is_empty() {
        items.extend(matching(typed, setting_commands(s)));
    }
    let (people, people_wait) = if google {
        open.people.of(typed, |kept| search::people(kept, typed))
    } else {
        (vec![], false)
    };
    let people = people.iter();
    items.extend(people.map(|person| person_item(&person.email, person.name.as_deref())));
    if google && is_address(typed) {
        let person = person_item(typed, None);
        items.retain(|item| item.id != person.id);
        items.insert(0, person);
    } else {
        let day_first = language::here().day_first();
        if let Some(day) = dates::parse(typed, s.now.date(), day_first) {
            let label = format!("Go to {}", language::day(day, language::FULL_DATE));
            let go = move |s: &mut State, tx: &mut Tx| s.go_to(day, tx);
            items.insert(0, Item::new("Go to", label, &icons::CALENDAR, go));
        }
    }
    let (events, events_wait) = open
        .events
        .of(typed, |kept| matching_events(kept, typed, s.now));
    items.extend(events.iter().map(|event| event_item(s, event)));
    (items, people_wait || events_wait)
}

fn line(t: &Theme, item: &Item, width: f32) -> Hit {
    let mut room = width;
    let mut content = row().w(width).gap(8.0).items_center();
    if let Some(sign) = &item.sign {
        let sign = match sign {
            Sign::Icon(sign) => icon(sign, 16.0).color(t.text_3),
            Sign::Dot(color) => el().size(10.0, 10.0).radius(t.check_radius).fill(*color),
        };
        content = content.child(row().size(16.0, 16.0).center().child(sign));
        room -= 24.0;
    }
    let mut after = vec![];
    if item.checked {
        room -= 24.0;
        after.push(icon(&icons::TICK, 16.0).color(t.accent));
    }
    if !item.keys.is_empty() {
        let keys: Vec<String> = item.keys.chars().map(String::from).collect();
        let taken: f32 = keys.iter().map(|key| key_cap_width(t, key) + 4.0).sum();
        room -= taken + 4.0;
        let caps = keys.iter().map(|key| key_cap(t, key));
        after.push(row().gap(4.0).children(caps));
    }
    if !item.note.is_empty() {
        let style = t.lined(12.0, 400.0, 16.0);
        room -= css(wide(&item.note, style)) + 8.0;
        let note = text(item.note.clone()).font(style).color(t.text_3);
        after.push(note.nowrap());
    }
    let style = t.font(t.control_text, 400.0);
    let label = cut_text(&item.label, style, t.text, room, |words, _| words);
    let high = if item.keys.is_empty() { 16.0 } else { 20.0_f32 };
    Hit {
        group: (!item.group.is_empty()).then_some(item.group),
        ..Hit::new(
            search::line_height(t).max(high) + 12.0,
            content.child(el().w(room).child(label)).children(after),
        )
    }
}

/// The bar to type in, with the setting whose values are listed before the field.
fn bar(s: &State, t: &Theme, open: &Palette, active: Option<usize>, width: f32) -> El {
    let hint = match (&open.step, s.sources.has_google()) {
        (Some(_), _) => "Pick a value",
        (None, true) => "Search events, commands, settings, people, or dates",
        (None, false) => "Search events, commands, settings, or dates",
    };
    let step = open.step.as_ref().map(|(choice, _)| {
        row()
            .key("command-step")
            .px(8.0)
            .py(2.0)
            .radius(t.r_s)
            .fill(t.selected)
            .child(words(t, choice.spec.command(), 13.0, 600.0, t.accent).nowrap())
    });
    let field = kit::bare_field(t, FIELD, "Command", &open.edit, hint, 15.0)
        .color(t.text_3)
        .h(BAR - 1.0)
        .grow(1.0)
        .min_w(0.0)
        .autofocus()
        .on_input_key(State::command_key)
        .on_input_change(State::commands_typed)
        .on_edit_opt(|s: &mut State| palette(s).map(|open| &mut open.edit));
    let field = search::looks_in(field, KEY, active);
    let clear = (!open.edit.text.is_empty()).then(|| {
        search::clear(s, t, "command-clear", |s| {
            if let Some(open) = palette(s) {
                open.edit.replace_text("");
                open.active = 0;
            }
        })
    });
    let line = el()
        .key("command-edge")
        .absolute(0.0, BAR - 1.0)
        .size(width, 1.0)
        .fill(t.line);
    row()
        .size(width, BAR)
        .px(EDGE)
        .pb(1.0)
        .gap(10.0)
        .items_center()
        .child(icon(&icons::GLASS, 16.0).color(t.text_3))
        .children(step)
        .child(
            row()
                .key("command-line")
                .grow(1.0)
                .min_w(0.0)
                .items_center()
                .child(field)
                .children(clear),
        )
        .child(line)
}

/// The keys that work here.
fn foot(t: &Theme, stepped: bool, width: f32) -> El {
    let style = t.lined(12.0, 400.0, 16.0);
    let hint = |keys: Vec<El>, label: &'static str| {
        row()
            .gap(4.0)
            .items_center()
            .children(keys)
            .child(text(label).font(style).color(t.text_3).nowrap())
    };
    let cap = |name| kit::small_key_cap(t, name);
    let enter = row()
        .h(20.0)
        .px(4.0)
        .items_center()
        .radius(t.r_s)
        .fill(t.field)
        .child(icon(&icons::RETURN, 16.0).color(t.text_2));
    let back = stepped.then(|| hint(vec![cap("⌫")], "Back"));
    let hints = row()
        .gap(16.0)
        .child(hint(vec![cap("↑"), cap("↓")], "Move"))
        .child(hint(vec![enter], if stepped { "Pick" } else { "Run" }))
        .children(back);
    row()
        .size(width, FOOT)
        .px(EDGE)
        .pt(1.0)
        .items_center()
        .justify_between()
        .child(hints)
        .child(hint(vec![cap("esc")], "Close"))
        .child(el().absolute(0.0, 0.0).size(width, 1.0).fill(t.line))
}

/// What the list says when nothing matches.
fn nothing(t: &Theme, typed: &str, stepped: bool, google: bool, width: f32) -> El {
    let style = |weight| t.font(t.control_text, weight);
    let room = width - 48.0;
    let line = |content: &str, weight, color| {
        let long = wide(content, style(weight)).min(room);
        kit::flow(
            t,
            content,
            style(weight),
            color,
            css(long) + 0.02,
            |line, _| line.selectable(false),
        )
    };
    let more = (!stepped).then(|| {
        let content = if google {
            "Try a date such as “next friday”, a view, or a person’s mail address."
        } else {
            "Try a date such as “next friday”, or a view."
        };
        line(content, 400.0, t.text_2)
    });
    col()
        .role("status")
        .size(width, LIST)
        .center()
        .child(line(&format!("Nothing matches “{typed}”."), 500.0, t.text))
        .children(more)
}

pub fn view(s: &State, t: &Theme, open: &Palette, key: &str) -> Vec<El> {
    let sheet = Sheet {
        titled: false,
        place: Place::Top,
        padding: (0.0, 0.0, 0.0),
        ..Sheet::new(key, "Command menu", WIDTH)
    };
    let width = WIDTH.min(s.window.0 - 32.0);
    let stepped = open.step.is_some();
    let (items, waits) = palette_items(s);
    let active = items.len().checked_sub(1).map(|last| open.active.min(last));
    let list = if !items.is_empty() {
        let inside = width - 2.0 * (PADDING + INSIDE);
        let hits = items.iter().map(|item| line(t, item, inside)).collect();
        search::results(
            t,
            (
                KEY,
                open.step
                    .as_ref()
                    .map_or("Commands", |(choice, _)| choice.spec.command()),
            ),
            hits,
            open.active,
            (width, PADDING),
            State::pick_command,
        )
        .0
    } else if waits {
        el()
    } else {
        let google = s.sources.has_google();
        nothing(t, &open.edit.text, stepped, google, width)
    };
    let content = col()
        .w(width)
        .child(bar(s, t, open, active, width))
        .child(el().size(width, LIST).child(list))
        .child(foot(t, stepped, width));
    kit::dialog(t, s, sheet, [content], |s, tx| s.leave(tx))
}
