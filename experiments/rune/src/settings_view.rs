//! Settings: the sections at the left, and one of them with its groups. Each change applies at once. As
//! `src/renderer/SettingsDialog.tsx` and `kit/forms/SettingsForm.tsx`.

use std::collections::BTreeMap;
use std::rc::Rc;

use chrono::NaiveTime;
use rune::{El, Key, KeyEvent, ScrollSpec, Shadow, TextDecoration, Tx, col, el, icon, row, text};
use serde::Deserialize;
use serde_json::Value;

use crate::accounts::counted;
use crate::ask::Ask;
use crate::form::When;
use crate::keys::{self, Action, SHORTCUTS};
use crate::kit::{
    self, Look, Sheet, flow, key_cap, key_cap_width, pressable, small_button, small_button_width,
    small_icon_button, wide, words,
};
use crate::menu::Act;
use crate::moment::Moment;
use crate::prefs::{Settings, SunPlace};
use crate::setting_list::{self as list, Section, Toggle};
use crate::setting_rows::{self as rows, SIDE};
use crate::state::State;
use crate::theme::{Theme, css};
use crate::{app_icon, icons, theme_picker, when};

pub const RELEASES: &str = "https://github.com/ahmedelgabri/MyCal/releases";
const DEBUG_INFO: &str = "debug info";

const WIDTH: f32 = 768.0;
const HEIGHT: f32 = 580.0;
/// The side with the sections.
const LIST: f32 = 208.0;
/// The room over the groups, and at their left and right.
const TOP: f32 = 40.0;
const EDGE: f32 = 28.0;

/// Whether the `mycal-alpha` command is there, and the folder it is in or goes to.
#[derive(Clone, Debug, Deserialize)]
pub struct CommandLine {
    pub state: Installed,
    pub dir: String,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Installed {
    None,
    Installed,
    Homebrew,
    Unavailable,
}

/// The Google project that MyCal signs in with.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleClient {
    /// "saved", "built-in" or "none".
    pub source: String,
    #[serde(default)]
    pub client_id: String,
}

/// Where macOS says that this Mac is.
#[derive(Deserialize)]
struct MacPlace {
    access: String,
    latitude: Option<f64>,
    longitude: Option<f64>,
}

impl MacPlace {
    fn place(&self) -> Option<SunPlace> {
        Some(SunPlace {
            latitude: self.latitude?,
            longitude: self.longitude?,
        })
    }
}

/// A build without an updater answers with a word instead.
#[derive(Deserialize)]
#[serde(untagged)]
enum Newer {
    Version { version: String },
    Unavailable(serde::de::IgnoredAny),
}

/// What a line says at first, when Settings opens to tell how something went.
pub enum Note {
    RealSun,
    CommandLine(String),
    Version(String),
}

/// Where Settings opens: a section, and the control in it that has the keys.
pub struct Start {
    section: Section,
    focus: Option<String>,
    note: Option<Note>,
}

impl Start {
    pub const fn at(section: Section) -> Self {
        Self {
            section,
            focus: None,
            note: None,
        }
    }

    pub fn on(section: Section, focus: impl Into<String>) -> Self {
        Self {
            focus: Some(focus.into()),
            ..Self::at(section)
        }
    }

    pub fn saying(self, note: Note) -> Self {
        Self {
            note: Some(note),
            ..self
        }
    }
}

pub struct Opened {
    section: Section,
    /// The shortcut that the next key press is for.
    recording: Option<Action>,
    /// The working hours, as their fields say them.
    hours: [Moment; 2],
    /// macOS did not say where this Mac is.
    refused: bool,
    /// The `mycal-alpha` command is on its way in or out, and why that failed before.
    installing: bool,
    failure: Option<String>,
    checking: bool,
    /// What the last look for a newer version found.
    found: Option<String>,
}

fn hours(settings: &Settings) -> [Moment; 2] {
    [&settings.work_start, &settings.work_end].map(|at| {
        let at = NaiveTime::parse_from_str(at, "%H:%M").unwrap_or_default();
        Moment::time(at, settings.use_24_hour)
    })
}

impl Opened {
    pub fn changed(&mut self, before: &Settings, now: &Settings) {
        if before.use_24_hour != now.use_24_hour {
            self.hours = hours(now);
        }
    }

    pub const fn hour(&self, field: When) -> Option<&Moment> {
        match field {
            When::WorkStart => Some(&self.hours[0]),
            When::WorkEnd => Some(&self.hours[1]),
            _ => None,
        }
    }
}

/// A person's account or a link, with what can be done about it.
pub struct AccountLine {
    pub id: String,
    pub name: String,
    detail: String,
    pub label: &'static str,
    pub act: Act,
}

impl State {
    /// Opens Settings, once.
    pub fn open_settings(&mut self, start: Start, tx: &mut Tx) {
        if self.asks.iter().any(Ask::is_settings) {
            return;
        }
        self.ask_what_settings_show();
        self.spot = None;
        let mut opened = Opened {
            section: start.section,
            recording: None,
            hours: hours(&self.prefs.settings),
            refused: false,
            installing: false,
            failure: None,
            checking: false,
            found: None,
        };
        match start.note {
            Some(Note::RealSun) => opened.refused = true,
            Some(Note::CommandLine(failure)) => opened.failure = Some(failure),
            Some(Note::Version(found)) => opened.found = Some(found),
            None => {}
        }
        self.asks.push(Ask::Settings(Box::new(opened)));
        match start.focus {
            Some(key) => tx.focus_when_shown(key, true),
            None => tx.focus_when_shown(tab_key(start.section), false),
        }
    }

    /// What is outside MyCal can be another thing than the last time.
    pub fn ask_what_settings_show(&mut self) {
        self.ask_command_line();
        self.ask_google_client();
    }

    pub fn ask_command_line(&self) {
        self.ask("commandLine", [], |s, found, _| {
            if let Ok(found) = found {
                s.command_line = Some(found);
            }
        });
    }

    pub fn ask_google_client(&self) {
        self.ask("googleClient", [], |s, client, _| {
            if let Ok(client) = client {
                s.google_client = Some(client);
            }
        });
    }

    fn opened(&mut self) -> Option<&mut Opened> {
        self.asks.iter_mut().find_map(|ask| match ask {
            Ask::Settings(opened) => Some(&mut **opened),
            _ => None,
        })
    }

    /// Changes a setting that is on or off. Two of them need an answer from macOS or the disk first.
    pub fn turn(&mut self, toggle: &'static Toggle, on: bool, tx: &mut Tx) {
        if std::ptr::eq(toggle, &raw const list::CHECK_FOR_UPDATES) {
            self.check_for_updates(on, tx);
        } else if std::ptr::eq(toggle, &raw const list::REAL_SUN) {
            self.turn_real_sun(on, tx, |s, refused, _| {
                if let Some(opened) = s.opened() {
                    opened.refused = refused;
                }
            });
        } else {
            self.change_settings(|settings| (toggle.set)(settings, on));
        }
    }

    /// The sky by the real sun needs to know where the Mac is; without that it stays off. Off also
    /// forgets the place. `then` gets whether macOS refused.
    pub fn turn_real_sun(
        &mut self,
        on: bool,
        tx: &mut Tx,
        then: impl FnOnce(&mut Self, bool, &mut Tx) + Send + 'static,
    ) {
        if !on {
            self.set_sun(None);
            then(self, false, tx);
            return;
        }
        self.ask(
            "macPlace",
            [true.into()],
            move |s, found: Result<MacPlace, String>, tx| {
                let place = found.ok().and_then(|found| found.place());
                s.set_sun(place);
                then(s, place.is_none(), tx);
            },
        );
    }

    fn set_sun(&mut self, place: Option<SunPlace>) {
        self.change_settings(|settings| {
            (settings.real_sun, settings.sun_place) = (place.is_some(), place);
        });
    }

    /// The Mac can be somewhere else than at the last start, or macOS no longer says where.
    pub fn check_sun_place(&self) {
        if !self.prefs.settings.real_sun {
            return;
        }
        self.ask(
            "macPlace",
            [false.into()],
            |s, found: Result<MacPlace, String>, _| {
                let Ok(found) = found else { return };
                let refused = ["denied", "notDetermined"].contains(&&*found.access);
                let place = found.place();
                if refused || place.is_some() {
                    s.set_sun(place.filter(|_| !refused));
                }
            },
        );
    }

    /// Puts the `mycal-alpha` command where Terminal finds it, or takes it away. `then` gets why that failed.
    pub fn change_command_line(
        &self,
        then: impl FnOnce(&mut Self, Option<String>, &mut Tx) + Send + 'static,
    ) {
        let installed = self
            .command_line
            .as_ref()
            .is_some_and(|found| found.state == Installed::Installed);
        let name = if installed {
            "removeCommandLine"
        } else {
            "installCommandLine"
        };
        self.ask(name, [], |s, answer: Result<CommandLine, String>, tx| {
            let failure = match answer {
                Ok(found) => {
                    s.command_line = Some(found);
                    None
                }
                Err(message) => Some(message),
            };
            then(s, failure, tx);
        });
    }

    /// Looks for a newer MyCal now. `then` gets what to tell the user.
    pub fn check_for_update(&self, then: impl FnOnce(&mut Self, String, &mut Tx) + Send + 'static) {
        self.ask(
            "checkForUpdate",
            [],
            |s, newer: Result<Option<Newer>, String>, tx| {
                let told = match newer {
                    Ok(Some(Newer::Version { version })) => format!(
                        "MyCal {version} is ready. Restart from the menu bar or quit completely to install."
                    ),
                    Ok(Some(Newer::Unavailable(_))) => {
                        "Update checks are unavailable in this build.".into()
                    }
                    Ok(None) => "Up to date.".into(),
                    Err(_) => "Could not check or download the update. Try again later.".into(),
                };
                then(s, told, tx);
            },
        );
    }

    pub fn copy_debug_info(&self) {
        self.ask(
            "copyDebugInfo",
            [],
            |s, copied: Result<Value, String>, tx| match copied {
                Ok(_) => s.say_copied(DEBUG_INFO.into(), tx),
                Err(message) => s.fail(message, tx),
            },
        );
    }

    /// What MyCal reads: each account, and each calendar from a link.
    pub fn account_lines(&self) -> Vec<AccountLine> {
        let accounts = self.sources.accounts().iter().map(|account| {
            let own = account.clone();
            let calendars = counted(account.calendars.len(), "calendar");
            let out = if account.needs_sign_in {
                " Signed out."
            } else {
                ""
            };
            AccountLine {
                id: account.id.clone(),
                name: account.email.clone(),
                detail: format!("{}, {calendars}.{out}", account.provider.label()),
                label: "Sign out",
                act: Rc::new(move |s: &mut Self, _: &mut Tx| s.remove_account(&own)),
            }
        });
        let feeds = self.sources.feeds.iter().flatten().map(|feed| {
            let own = feed.clone();
            let failed = if feed.error.is_some() {
                " The last read failed."
            } else {
                ""
            };
            AccountLine {
                id: feed.id.clone(),
                name: feed.title.clone(),
                detail: format!("From a link, read-only.{failed}"),
                label: "Remove",
                act: Rc::new(move |s: &mut Self, _: &mut Tx| s.remove_feed(&own)),
            }
        });
        accounts.chain(feeds).collect()
    }

    /// Gives the shortcut that waits for a key this one. An action that had it is left without a key.
    fn record(&mut self, event: &KeyEvent) -> bool {
        let Some(action) = self.opened().and_then(|opened| opened.recording) else {
            return false;
        };
        let pressed = keys::pressed(event);
        if event.key != Key::Escape && pressed.is_none() {
            return true;
        }
        if let Some(opened) = self.opened() {
            opened.recording = None;
        }
        if let Some(pressed) = pressed.filter(|_| event.key != Key::Escape) {
            self.change_settings(|settings| {
                let chosen = settings.shortcuts.clone();
                for other in SHORTCUTS.iter().map(|one| one.action) {
                    if other != action && keys::key_of(other, &chosen) == pressed {
                        settings.shortcuts.insert(other, String::new());
                    }
                }
                settings.shortcuts.insert(action, pressed);
            });
        }
        true
    }

    /// What a field of the working hours says. A time that is not whole yet changes nothing.
    pub fn set_hour(&mut self, field: When, moment: Moment) {
        let Some(opened) = self.opened() else { return };
        let at = moment.clock().map(|at| at.format("%H:%M").to_string());
        let start = field == When::WorkStart;
        opened.hours[usize::from(!start)] = moment;
        if let Some(at) = at {
            self.change_settings(|settings| {
                *if start {
                    &mut settings.work_start
                } else {
                    &mut settings.work_end
                } = at;
            });
        }
    }
}

fn tab_key(section: Section) -> String {
    format!("settings-{section:?}")
}

pub fn shortcut_key(action: Action) -> String {
    format!("shortcut-{action:?}")
}

/// What a shortcut's button says: "⌘K", or that the action has none.
pub fn shown_key(action: Action, chosen: &BTreeMap<Action, String>) -> String {
    let key = keys::key_of(action, chosen);
    if key.is_empty() {
        "None".into()
    } else {
        keys::display(&key)
    }
}

/// The sections, and which one is open.
fn sections(s: &State, t: &Theme, open: Section, height: f32) -> El {
    let width = LIST - 1.0 - 20.0;
    let tabs = Section::ALL.iter().map(|&(section, name, sign)| {
        let on = section == open;
        let (weight, ink) = if on {
            (600.0, t.text)
        } else {
            (400.0, t.text_2)
        };
        let tab = pressable(t, tab_key(section), name, move |s: &mut State, _| {
            if let Some(opened) = s.opened() {
                opened.section = section;
            }
        })
        .role("tab")
        .checked(on)
        .focus_selected(on)
        .size(width, 14.0 + css(t.control_text * 1.4))
        .px(9.0)
        .gap(9.0)
        .items_center()
        .radius(t.r_s)
        .child(icon(sign, 16.0).color(ink))
        .child(words(t, name, t.control_text, weight, ink));
        if on {
            let around = Shadow {
                x: 0.0,
                y: 0.0,
                blur: 0.0,
                spread: 1.0,
                color: t.line,
                inset: false,
            };
            let under = Shadow {
                y: 1.0,
                blur: 2.0,
                spread: 0.0,
                color: rune::Color::srgba(0x0000000f),
                ..around
            };
            kit::shadowed(tab.fill(t.surface), vec![around, under])
        } else {
            tab.hover(t.hover)
        }
    });
    let version = format!("MyCal {}", s.version);
    let version = text(version)
        .font(t.font(11.5, 400.0))
        .color(t.text_2)
        .nowrap()
        .selectable(true)
        .selection_style(t.selection);
    let tabs = col()
        .key("settings-tabs")
        .role("tablist")
        .label("Settings")
        .focus_group()
        .gap(2.0)
        .children(tabs);
    col()
        .size(LIST, height)
        .fill(t.side)
        .px(10.0)
        .py(16.0)
        .child(
            text("Settings")
                .font(t.display(17.0))
                .color(t.text)
                .a11y_hidden()
                .ml(8.0),
        )
        .child(tabs.mt(12.0))
        .child(el().grow(1.0))
        .child(version.ml(9.0))
        .child(
            el().absolute(LIST - 1.0, 0.0)
                .size(1.0, height)
                .fill(t.line),
        )
}

/// A small button at the end of a line, with its width. `name` says for whom it is, where that is not
/// in its words.
fn control(
    t: &Theme,
    key: impl Into<String>,
    label: &str,
    name: Option<String>,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> (El, f32) {
    let control = small_button(t, key, label, Look::Plain, press);
    let control = match name {
        Some(name) => control.label(name),
        None => control,
    };
    (control, small_button_width(t, label))
}

/// The groups of a section, in this width.
fn groups(s: &State, t: &Theme, opened: &Opened, width: f32) -> Vec<El> {
    let settings = &s.prefs.settings;
    let toggle = |one| rows::toggle(s, t, width, one);
    let choice = |one| rows::choice(s, t, width, one);
    let section = |title, lead, lines: Vec<El>| rows::section(t, width, title, lead, lines);
    match opened.section {
        Section::General => {
            let mut general = vec![
                toggle(&list::OPEN_AT_LOGIN),
                toggle(&list::CHECK_FOR_UPDATES),
            ];
            if s.update_save_failed {
                let problem = kit::problem(
                    t,
                    "Could not save the update setting. Your previous choice still applies. Try again.",
                    width - 2.0 * SIDE,
                );
                // The group gives the room over a line; this one has a little less.
                general.push(col().px(SIDE).pb(8.0).child(problem.mt(-2.0)));
            }
            let mut groups = vec![
                section(
                    "General",
                    "How MyCal starts and keeps itself up to date.",
                    general,
                ),
                section(
                    "Menu bar",
                    "The next event of today shows by the icon, and the events of the days you pick in its menu. A calendar's menu in the sidebar takes its events out.",
                    vec![
                        choice(&list::MENU_BAR_DAYS),
                        toggle(&list::MENU_BAR_ALL_DAY),
                    ],
                ),
            ];
            groups.extend(s.command_line.as_ref().map(|found| {
                section(
                    "Command line",
                    "Your events in Terminal and in scripts.",
                    vec![command_line(t, opened, found, width)],
                )
            }));
            groups
        }
        Section::Calendar => {
            let to = words(t, "to", t.control_text, 400.0, t.text_2);
            let [start, end] = &opened.hours;
            let long = when::shared_width(t, [start, end]);
            let field = |field, at| when::field(s, t, field, at, long, false);
            let (start, end) = (field(When::WorkStart, start), field(When::WorkEnd, end));
            let taken = 2.0 * long + 12.0 + css(wide("to", t.font(t.control_text, 400.0)));
            let hours = row()
                .gap(6.0)
                .items_center()
                .child(start)
                .child(to)
                .child(end);
            vec![
                section(
                    "Week and time",
                    "These apply to every view.",
                    vec![
                        choice(&list::WEEK_START),
                        choice(&list::TIME_FORMAT),
                        choice(&list::DAY_COUNT),
                        toggle(&list::SHOW_WEEKENDS),
                        toggle(&list::SHOW_WEEK_NUMBERS),
                    ],
                ),
                section(
                    "Working hours",
                    "Time outside them is shaded in the day and week views.",
                    vec![
                        toggle(&list::SHADE_WORKING_HOURS),
                        rows::line(t, width, "Working hours", "", Some((hours, taken))),
                    ],
                ),
            ]
        }
        Section::Events => {
            let mut groups = vec![section(
                "What is shown",
                "Events that some people want out of the way.",
                vec![
                    toggle(&list::SHOW_DECLINED),
                    toggle(&list::SHOW_WORKING_LOCATION),
                ],
            )];
            if s.sources.has_google() {
                groups.push(section(
                    "Guests",
                    "Meeting links for Google events.",
                    vec![toggle(&list::AUTO_GOOGLE_MEET)],
                ));
            }
            groups.push(section(
                "Places",
                "Where the suggestions come from while you type a location. Places of your past events always are.",
                vec![toggle(&list::SUGGEST_MAP_PLACES)],
            ));
            groups.push(section(
                "Calendars from links",
                "How often MyCal reads them again.",
                vec![choice(&list::FEED_REFRESH)],
            ));
            groups
        }
        Section::Appearance => {
            let inside = width - 2.0 * SIDE;
            let themes = theme_picker::view(t, settings.theme, inside, 4);
            let mut sky = vec![toggle(&list::SKY)];
            if settings.sky {
                sky.push(real_sun(s, t, opened, width));
            }
            vec![
                section(
                    "Theme",
                    "MyCal follows macOS unless you say otherwise.",
                    vec![choice(&list::APPEARANCE), rows::block(width, themes)],
                ),
                section(
                    "Dock icon",
                    "When MyCal is closed, macOS shows the Classic icon.",
                    vec![rows::block(width, app_icon::picker(t, settings, inside))],
                ),
                section("Sky", "Behind the MyCal logo.", sky),
                section(
                    "Motion",
                    "How things open, close and move.",
                    vec![choice(&list::ANIMATIONS), choice(&list::ANIMATION_FEEL)],
                ),
            ]
        }
        Section::Layout => {
            let hides = &list::SIDEBAR_HIDDEN;
            let keys = keys::display(&keys::key_of(Action::ToggleSidebar, &settings.shortcuts));
            let cap = (key_cap(t, &keys), key_cap_width(t, &keys));
            let hidden = rows::switch_after(
                t,
                width,
                hides.spec.key,
                (hides.spec.label, ""),
                Some(cap),
                settings.sidebar_hidden,
                |s, on, tx| s.turn(&list::SIDEBAR_HIDDEN, on, tx),
            );
            vec![section(
                "Sidebar",
                "The small month stays above the calendars or today’s agenda.",
                vec![
                    choice(&list::SIDEBAR_SIDE),
                    choice(&list::SIDEBAR_MODE),
                    toggle(&list::SHOW_UP_NEXT),
                    hidden,
                    toggle(&list::REVEAL_SIDEBAR_AT_EDGE),
                ],
            )]
        }
        Section::Notifications => {
            let (test, one) = control(t, "test-notification", "Send a test", None, |s, _| {
                s.tell("testNotification", []);
            });
            let (open, other) = control(
                t,
                "notification-settings",
                "Open macOS settings",
                None,
                |s, _| s.tell("openNotificationSettings", []),
            );
            let both = (row().gap(8.0).child(test).child(open), one + 8.0 + other);
            vec![section(
                "Notifications",
                "A message from macOS before an event starts.",
                vec![
                    toggle(&list::NOTIFICATIONS),
                    rows::line(
                        t,
                        width,
                        "Nothing showed?",
                        "macOS may not allow MyCal to send notifications yet.",
                        Some(both),
                    ),
                ],
            )]
        }
        Section::Accounts => {
            let mut lines: Vec<El> = s
                .account_lines()
                .into_iter()
                .map(|one| {
                    let (key, name) = (
                        format!("settings-account-{}", one.id),
                        format!("{}: {}", one.label, one.name),
                    );
                    let act = one.act;
                    let control = control(t, key, one.label, Some(name), move |s, tx| act(s, tx));
                    rows::line(t, width, &one.name, &one.detail, Some(control))
                })
                .collect();
            if lines.is_empty() {
                lines.push(rows::line(t, width, "No account yet.", "", None));
            }
            let (detail, label) = project(s.google_client.as_ref());
            let set_up = control(t, "google-project", label, None, State::open_google);
            vec![
                section(
                    "Accounts",
                    "Add and remove accounts in the sidebar. This list is for a quick look.",
                    lines,
                ),
                section(
                    "Google project",
                    "The client ID and secret that MyCal signs in to Google with.",
                    vec![rows::line(t, width, "Client ID", &detail, Some(set_up))],
                ),
            ]
        }
        Section::Shortcuts => vec![shortcuts(t, opened, settings, width)],
        Section::About => {
            let (check, taken) = control(t, "check-for-update", "Check now", None, |s, _| {
                if let Some(opened) = s.opened() {
                    opened.checking = true;
                }
                s.check_for_update(|s, told, _| {
                    if let Some(opened) = s.opened() {
                        (opened.checking, opened.found) = (false, Some(told));
                    }
                });
            });
            let check = (kit::off(check, opened.checking), taken);
            let news = control(t, "release-notes", "Open", None, |s, tx| {
                s.open_url(RELEASES, tx);
            });
            let labels = ("Copy debug info", "Copied");
            let copied = s.copied.as_deref() == Some(DEBUG_INFO);
            let copy = kit::plain_copy_button(t, "copy-debug-info", labels, copied, |s, _| {
                s.copy_debug_info();
            });
            vec![section(
                "About MyCal",
                "A personal calendar for macOS.",
                vec![
                    rows::line(
                        t,
                        width,
                        &format!("Version {}", s.version),
                        opened.found.as_deref().unwrap_or_default(),
                        Some(check),
                    ),
                    rows::line(
                        t,
                        width,
                        "What is new",
                        "The notes of each release.",
                        Some(news),
                    ),
                    rows::line(
                        t,
                        width,
                        "Report a problem",
                        "Copies details about this Mac and MyCal, without your events.",
                        Some(copy),
                    ),
                ],
            )]
        }
    }
}

/// What Settings says of the Google project, and what can be done with it.
fn project(client: Option<&GoogleClient>) -> (String, &'static str) {
    let Some(client) = client.filter(|client| client.source != "none") else {
        return ("MyCal has no Google project yet.".into(), "Set up…");
    };
    let detail = if client.source == "built-in" {
        "Built into this MyCal.".into()
    } else {
        // Enough of it to know which one it is.
        let id = &client.client_id;
        let start: String = id.chars().take(4).collect();
        id.split_once('.')
            .map_or_else(|| id.clone(), |(_, end)| format!("{start}…{end}"))
    };
    (detail, "Change…")
}

/// The sky by the real sunrise and sunset. It says why it stays off when macOS refused.
fn real_sun(s: &State, t: &Theme, opened: &Opened, width: f32) -> El {
    if !opened.refused {
        return rows::toggle(s, t, width, &list::REAL_SUN);
    }
    let (spec, on) = (&list::REAL_SUN.spec, s.prefs.settings.real_sun);
    let control = kit::switch(t, spec.key, spec.label, on, |s, on, tx| {
        s.turn(&list::REAL_SUN, on, tx);
    });
    // The hint holds a button, so a press on the line itself does nothing.
    rows::told(width, Some((control, 28.0)), |room| {
        let style = t.lined(12.0, 400.0, 16.0);
        let parts = [
            (
                "macOS does not let MyCal know where this Mac is, so the sky keeps its fixed hours. ",
                style,
                t.text_2,
            ),
            ("Open Privacy settings", style, t.text_2),
            (
                " and turn MyCal on under Location Services, then try again.",
                style,
                t.text_2,
            ),
        ];
        let (hint, _) = kit::written_with(&parts, room, |at, run, content| {
            if at != 1 {
                return run;
            }
            let end = content.trim_end().len();
            let under = TextDecoration::underline(0..end).thickness(1.0).offset(1.0);
            run.text_decoration(under.color(t.text_2))
                .role("button")
                .label("Open Privacy settings")
                .on_press(|s: &mut State, _: &mut Tx| s.tell("openLocationPrivacySettings", []))
        });
        vec![rows::name(t, spec.label, room), hint]
    })
}

/// Words with commands in them as they are typed in Terminal, on one line.
fn with_code(t: &Theme, parts: &[(&str, bool)], size: f32, line: f32, color: rune::Color) -> El {
    let code = css(size * 1.1719).round();
    let lead = ((line - code) / 2.0 * 2.0).round() / 2.0;
    row().children(parts.iter().map(|&(part, is_code)| {
        if !is_code {
            let style = t.lined(size, 400.0, line);
            return text(part.to_owned()).font(style).color(color).nowrap();
        }
        let style = rune::tok::TextStyle {
            size,
            line_height: code,
            ..t.code()
        };
        row()
            .mt(lead)
            .h(code)
            .px(4.0)
            .radius(4.0)
            .fill(t.field)
            .child(text(part.to_owned()).font(style).color(color).nowrap())
    }))
}

/// The `mycal-alpha` command: installed from here, or by Homebrew with MyCal.
fn command_line(t: &Theme, opened: &Opened, found: &CommandLine, width: f32) -> El {
    let label = match found.state {
        Installed::None => Some("Install…"),
        Installed::Installed => Some("Remove…"),
        _ => None,
    };
    let control = label.map(|label| {
        let (control, taken) = control(t, "command-line", label, None, |s, _| {
            if let Some(opened) = s.opened() {
                (opened.installing, opened.failure) = (true, None);
            }
            s.change_command_line(|s, failure, _| {
                if let Some(opened) = s.opened() {
                    (opened.installing, opened.failure) = (false, failure);
                }
            });
        });
        (kit::off(control, opened.installing), taken)
    });
    rows::told(width, control, |room| {
        let name = [("The ", false), (mycal::COMMAND, true), (" command", false)];
        let line = css(t.control_text * 1.4);
        // The letters of the command stand a little higher than those around it.
        let height = if t.control_text > 12.5 {
            line
        } else {
            line + 0.5
        };
        let name = with_code(t, &name, t.control_text, line, t.text).h(height);
        let events = format!("{} events", mycal::COMMAND);
        let try_it = [(events.as_str(), true), (" in Terminal.", false)];
        let small = |parts: &[(&str, bool)]| {
            let parts: Vec<_> = parts.iter().copied().chain(try_it).collect();
            with_code(t, &parts, 12.0, 16.0, t.text_2).h(16.0)
        };
        let hint = match (&opened.failure, found.state) {
            (Some(failure), _) => {
                let style = t.lined(12.0, 400.0, 16.0);
                flow(t, failure, style, t.bad, room, |line, _| line)
            }
            (None, Installed::None) => {
                let about = format!(
                    "Lists your events, names the next one and opens one from its link. macOS asks for your password to put it in {}.",
                    found.dir
                );
                rows::hint(t, &about, room)
            }
            (None, Installed::Installed) => {
                small(&[(&format!("Installed in {}. Try ", found.dir), false)])
            }
            (None, Installed::Homebrew) => {
                small(&[("Homebrew installed it with MyCal. Try ", false)])
            }
            (None, Installed::Unavailable) => rows::hint(
                t,
                "It comes with MyCal as installed; this build has none.",
                room,
            ),
        };
        vec![name, hint]
    })
}

/// A line for each action with its key.
fn shortcuts(t: &Theme, opened: &Opened, settings: &Settings, width: f32) -> El {
    let lines = SHORTCUTS.iter().map(|one| {
        let (action, waits) = (one.action, opened.recording == Some(one.action));
        let label = if waits {
            "Press keys…".into()
        } else {
            shown_key(action, &settings.shortcuts)
        };
        let look = if waits { Look::Primary } else { Look::Plain };
        let control = small_button(t, shortcut_key(action), &label, look, move |s, _| {
            if let Some(opened) = s.opened() {
                opened.recording = Some(action);
            }
        })
        .label(format!("Shortcut for {}", one.label))
        .min_w(64.0);
        let taken = small_button_width(t, &label).max(64.0);
        rows::line(t, width, one.label, "", Some((control, taken)))
    });
    let reset = small_button(
        t,
        "reset-shortcuts",
        "Reset all to the defaults",
        Look::Quiet,
        |s, _| s.change_settings(|settings| settings.shortcuts.clear()),
    );
    let keys = rows::section(
        t,
        width,
        "Keyboard shortcuts",
        "Click a key, then press the new one. Escape leaves it as it is.",
        lines,
    );
    col().items_start().child(keys).child(reset.mt(10.0))
}

pub fn view(s: &State, t: &Theme, opened: &Opened, key: &str) -> Vec<El> {
    let sheet = Sheet {
        titled: false,
        padding: (0.0, 0.0, 0.0),
        ..Sheet::new(key, "Settings", WIDTH)
    };
    let (width, height) = (WIDTH.min(s.window.0 - 32.0), HEIGHT.min(s.window.1 - 32.0));
    let room = width - LIST;
    let groups =
        col()
            .px(EDGE)
            .pb(20.0)
            .gap(18.0)
            .children(groups(s, t, opened, room - 2.0 * EDGE));
    let pane = col()
        // Each section starts at its top.
        .key(format!("settings-pane-{:?}", opened.section))
        .role("tabpanel")
        .absolute(LIST, TOP)
        .size(room, height - TOP)
        .scroll(ScrollSpec::default())
        .child(groups);
    let close = small_icon_button(t, "settings-close", &icons::CROSS, "Close", |s, _| {
        s.dismiss();
    });
    let content = el()
        .size(width, height)
        .clip_rounded(t.r_xl)
        .on_key_preview(|s: &mut State, event: &KeyEvent, _: &mut Tx| s.record(event))
        .child(sections(s, t, opened.section, height))
        .child(pane)
        .child(close.absolute(width - 8.0 - t.control_small, 8.0));
    kit::dialog(t, s, sheet, [content], |s, tx| s.leave(tx))
}
