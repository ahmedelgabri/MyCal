//! The calendars in the sidebar: a group for each account, for other people and for links, and the field
//! that shows another person's calendar. As `src/renderer/kit/window/CalendarList.tsx`.

use std::rc::Rc;

use rune::{
    Color, DragPayload, El, Icon, Key, KeyEvent, PayloadHover, PointerEvent, TextEdit, Tx, col, el,
    icon, row, text,
};
use serde_json::Value;

use crate::kit::{
    self, bare_field, cut_text, flow, from_here, lit, pressable, watched, wide, words,
};
use crate::model::{Account, Contact, Provider, SourceError};
use crate::sidebar::ROOM;
use crate::sources::{Choice, Group, moved};
use crate::state::State;
use crate::theme::{Theme, blend, css};
use crate::{icons, search};

const PERSON: &str = "person";
const FOUND: &str = "people-found";
/// The size of the buttons on a heading, and the step from one to the next.
const BUTTON: f32 = 22.0;
const STEP: f32 = 24.0;
const WARNING: f32 = 18.0;
const WARNING_ROOM: f32 = 8.0 + WARNING + 2.0;

/// The field for another person's calendar.
pub struct People {
    edit: TextEdit,
    found: Vec<Contact>,
    active: usize,
    /// Where the field stands.
    at: [f32; 4],
}

impl Default for People {
    fn default() -> Self {
        Self {
            edit: TextEdit::new(""),
            found: vec![],
            active: 0,
            at: [0.0; 4],
        }
    }
}

impl State {
    fn person_typed(&mut self, tx: &mut Tx) {
        let people = &mut self.people;
        people.active = 0;
        let typed = people.edit.text.trim().to_owned();
        // Until the answer is there, the people that also match the new text stay.
        people.found = search::people(&people.found, &typed);
        if typed.is_empty() {
            people.found.clear();
        }
        // Whether MyCal can read a calendar is a question for Google, so not for every letter.
        self.after(
            80,
            "people",
            move |s, _| {
                if typed.is_empty() {
                    return;
                }
                let of = typed.clone();
                s.ask(
                    "searchPeople",
                    [typed.as_str().into()],
                    move |s, found: Result<Vec<Contact>, String>, _| {
                        if s.people.edit.text.trim() == of {
                            s.people.found = found.unwrap_or_default();
                        }
                    },
                );
            },
            tx,
        );
    }

    /// A key in the field. True when it is not for the text.
    fn person_key(&mut self, event: &KeyEvent) -> bool {
        let people = &mut self.people;
        if let Some(active) = search::moved(people.active, people.found.len(), event) {
            people.active = active;
            return true;
        }
        match event.key {
            Key::Enter => {
                let found = people.found.get(people.active);
                let address = found
                    .map_or(&people.edit.text, |contact| &contact.email)
                    .clone();
                self.look_up(&address);
            }
            Key::Text(ref typed) if typed == "," => {
                let typed = people.edit.text.clone();
                self.look_up(&typed);
            }
            _ => return false,
        }
        true
    }

    /// Shows this person's calendar and keeps it in the sidebar.
    fn look_up(&mut self, address: &str) {
        if address.trim().is_empty() {
            return;
        }
        self.people.edit.replace_text("");
        self.people.found.clear();
        self.change_people("lookUpPerson", [address.into(), true.into()]);
    }

    pub fn change_people(&mut self, name: &'static str, args: impl Into<Vec<Value>>) {
        self.ask_or_tell(name, args, |s, _: Value, _| s.load_accounts());
    }

    /// The groups, or the calendars of one group, in their new order.
    fn reorder(&mut self, keys: Vec<String>) {
        self.prefs.order.retain(|key| !keys.contains(key));
        self.prefs.order.extend(keys);
        self.prefs.save();
        self.arrange();
    }

    fn fold(&mut self, group: &str) {
        if !self.prefs.collapsed.remove(group) {
            self.prefs.collapsed.insert(group.to_owned());
        }
        self.prefs.save();
    }
}

/// What stays in place over the list: the field for a person's calendar, and the way to an account.
pub fn fixed(s: &State, t: &Theme) -> El {
    let add = pressable(t, "add-account", "Add an account", |s, _| {
        s.open_flow(false)
    })
    .w(ROOM)
    .px(6.0)
    .py(5.0)
    .gap(8.0)
    .items_center()
    .radius(t.r_s)
    .hover(t.hover)
    .child(
        row()
            .w(14.0)
            .justify_center()
            .child(text("+").font(t.lined(15.0, 400.0, 15.0)).color(t.text_2)),
    )
    .child(words(t, "Add an account", 13.0, 400.0, t.text_2));
    // A person's calendar is read through a Google account, so without one there is nobody to look up.
    let search = s.sources.has_google().then(|| person_field(s, t));
    col().gap(6.0).children(search).child(add)
}

fn person_field(s: &State, t: &Theme) -> El {
    let input = bare_field(
        t,
        PERSON,
        "Person's mail address",
        &s.people.edit,
        "Show a person's calendar",
        t.control_text,
    )
    .on_edit(|s: &mut State| &mut s.people.edit)
    .on_input_change(State::person_typed)
    .on_input_key(|s: &mut State, event: &KeyEvent, _: &mut Tx| s.person_key(event))
    .size(ROOM, t.control)
    .pl(30.0)
    .pr(8.0);
    let input = search::looks_in(input, FOUND, shown(s));
    let framed = crate::kit::framed(t, watched(input, PERSON), s.has_caret(PERSON), false);
    let place = |s: &mut State, at: [f32; 4], tx: &mut Tx| {
        if s.people.at == at {
            tx.live_only();
        } else {
            s.people.at = at;
        }
    };
    let glass = icon(&icons::SEARCH, 14.0)
        .color(t.text_3)
        .absolute(9.0, (t.control - 14.0) / 2.0);
    el().size(ROOM, t.control)
        .on_layout_tx(place)
        .child(framed)
        .child(glass)
}

/// The chosen one of the people that were found, while they show.
fn shown(s: &State) -> Option<usize> {
    let people = &s.people;
    let last = people.found.len().checked_sub(1)?;
    let shows = s.has_caret(PERSON) && !people.edit.text.trim().is_empty();
    shows.then(|| people.active.min(last))
}

/// The people found, under the field.
pub fn suggestions(s: &State, t: &Theme) -> Option<El> {
    let active = shown(s)?;
    let People {
        edit, found, at, ..
    } = &s.people;
    let typed = edit.text.trim();
    let hits = found
        .iter()
        .map(|contact| search::person(t, contact, typed, at[2] - 24.0));
    let pick = |s: &mut State, at: usize, _: &mut Tx| {
        if let Some(contact) = s.people.found.get(at) {
            let address = contact.email.clone();
            s.look_up(&address);
        }
    };
    Some(search::floating(
        s,
        t,
        (FOUND, "Suggested people"),
        hits.collect(),
        active,
        *at,
        pick,
    ))
}

/// What is dragged to another place: a group, or a calendar in its group.
struct Dragged(String);

/// The user can drag this among its siblings. While one of them is over it, a line shows on which side it
/// would land.
fn movable(s: &State, t: &Theme, part: El, key: &str, siblings: &Rc<[String]>) -> El {
    let after = |at: PointerEvent| at.y > at.h / 2.0;
    let takes = {
        let (own, siblings) = (key.to_owned(), Rc::clone(siblings));
        move |_: &State, from: &DragPayload| {
            from.downcast_ref::<Dragged>()
                .is_some_and(|Dragged(from)| *from != own && siblings.contains(from))
        }
    };
    let over = {
        let own = key.to_owned();
        move |s: &mut State, hover: &PayloadHover, _: &mut Tx| {
            if let Some(at) = hover.point().filter(|_| hover.over()) {
                s.landing = Some((own.clone(), after(at)));
            } else if s.landing.as_ref().is_some_and(|(key, _)| *key == own) {
                s.landing = None;
            }
        }
    };
    let (own, siblings) = (key.to_owned(), Rc::clone(siblings));
    let part = part
        .drag_payload(Dragged(key.to_owned()))
        .drag_preview_opacity(1.0)
        .accepts_payload(takes)
        .on_payload_hover(over)
        .on_payload_drop(move |s: &mut State, from, at, _| {
            s.landing = None;
            if let Some(Dragged(from)) = from.downcast_ref() {
                s.reorder(moved(&siblings, from, &own, after(at)));
            }
        });
    match &s.landing {
        Some((landing, after)) if landing == key => part
            .box_shadow(kit::shadow(
                if *after { 2.0 } else { -2.0 },
                0.0,
                0.0,
                t.now,
                false,
            ))
            .shadow_outside(),
        _ => part,
    }
}

fn section_title(t: &Theme, title: &str) -> El {
    row()
        .px(6.0)
        .mb(4.0)
        .child(words(t, title, 11.5, 500.0, t.text_2))
        .role("heading")
}

fn section(
    s: &State,
    t: &Theme,
    body: El,
    title: &str,
    ids: &Rc<[String]>,
    line: fn(&State, &Theme, &str) -> El,
) -> El {
    let lines = ids.iter().enumerate().map(|(at, id)| {
        let line = line(s, t, id).mt(if at > 0 { 8.0 } else { 0.0 });
        movable(s, t, line, id, ids)
    });
    body.child(section_title(t, title)).children(lines)
}

pub fn list(s: &State, t: &Theme) -> El {
    let keys: Rc<[String]> = s.sources.groups.iter().map(Group::key).collect();
    let groups = s.sources.groups.iter().enumerate().map(|(at, group)| {
        let key = group.key();
        let ids: Rc<[String]> = group.calendars().into();
        let body = col().w(ROOM).key(key.clone());
        let body = match group {
            Group::Account { account, .. } => account_group(s, t, body, &key, account, &ids),
            Group::People(_) => section(s, t, body, "People", &ids, person),
            Group::Feeds(_) => section(s, t, body, "From a link", &ids, feed),
        };
        movable(s, t, body, &key, &keys).mt(if at > 0 { 8.0 } else { 0.0 })
    });
    let section = col()
        .key("calendars")
        .w(ROOM)
        .child(section_title(t, "Calendars"))
        .children(groups);
    col()
        .w(ROOM)
        .gap(20.0)
        .children(notices(s, t))
        .child(section)
}

/// What a calendar could not do, over the list: a warning about what it shows, and changes it did not take.
fn notices(s: &State, t: &Theme) -> Vec<El> {
    let warnings = s
        .sources
        .errors()
        .filter(|error| error.read_warning == Some(true));
    let issues = s
        .sources
        .errors()
        .filter(|error| error.write_issue.is_some());
    let notice = |error: &SourceError, issue: Option<i64>| {
        let key = issue.map_or_else(|| error.source_id.clone(), |issue| issue.to_string());
        let style = t.lined(12.0, 400.0, 16.0);
        let width = ROOM - 16.0 - 2.0 * 9.0;
        let message = flow(t, &error.message, style, t.text, width);
        let dismiss = issue.map(|issue| {
            pressable(t, format!("dismiss-{issue}"), "Dismiss", move |s, _| {
                s.dismiss_issue(issue);
            })
            .mt(4.0)
            .child(crate::kit::underlined(
                text("Dismiss").font(style).color(t.text),
                "Dismiss",
                t.text,
            ))
        });
        col()
            .key(format!("notice-{key}"))
            .role("status")
            .mx(8.0)
            .my(4.0)
            .items_start()
            .padding(9.0)
            .radius(4.0)
            .border(1.0, t.line)
            .child(message)
            .children(dismiss)
    };
    let warnings = warnings.map(|error| notice(error, None));
    let issues = issues.map(|error| notice(error, error.write_issue));
    warnings.chain(issues).collect()
}

/// A button on the heading of a group, this far from its end. It shows while the pointer is on the heading,
/// or always.
fn head_button(
    t: &Theme,
    key: String,
    sign: &'static Icon,
    (help, name): (&str, String),
    from_end: f32,
    always: bool,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    let button = pressable(t, key, name, press)
        .hover_group()
        .size(BUTTON, BUTTON)
        .center()
        .radius(4.0)
        .fill(t.side)
        .hover_fill(blend(t.side, t.text, 0.1))
        .help(help)
        .focusable(always)
        .child(lit(|color| icon(sign, 12.0).color(color), t.text_3, t.text));
    let place = row()
        .pin(None, Some(0.0), Some(from_end), Some(0.0))
        .items_center()
        .child(button);
    if always {
        place
    } else {
        place.group_opacity(0.0, 1.0)
    }
}

/// The mark of something wrong with an account or a calendar.
fn warning(t: &Theme, message: &str) -> El {
    el().size(WARNING, WARNING)
        .mr(2.0)
        .radius(9.0)
        .center()
        .fill(t.bad)
        .help(message)
        .child(words(t, "!", 11.0, 700.0, Color::WHITE))
}

fn belongs_to(source: &str, account: &str) -> bool {
    source
        .strip_prefix(account)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

fn account_group(
    s: &State,
    t: &Theme,
    body: El,
    key: &str,
    account: &Account,
    ids: &Rc<[String]>,
) -> El {
    let folded = s.prefs.collapsed.contains(key);
    let email = account.email.as_str();
    let wrong: Vec<&str> = s
        .sources
        .errors()
        .filter(|error| error.write_issue.is_none() && error.read_warning != Some(true))
        .filter(|error| belongs_to(&error.source_id, &account.id))
        .map(|error| error.message.as_str())
        .collect();
    let message = wrong.join("\n");
    let icloud = account.provider == Provider::ICloud;
    let mark = if account.needs_sign_in && icloud
        || !wrong.is_empty() && !icloud && !account.needs_sign_in
    {
        let again = account.clone();
        Some(
            pressable(
                t,
                format!("reconnect-{key}"),
                format!("Reconnect {email}"),
                move |s, _| {
                    s.sign_in_again(&again);
                },
            )
            .child(warning(t, &message)),
        )
    } else if !wrong.is_empty() && icloud {
        Some(warning(t, &message).role("img").label(message.as_str()))
    } else {
        None
    };
    let end = if mark.is_some() { WARNING_ROOM } else { 0.0 };
    let into = ids
        .iter()
        .find(|id| s.sources.find(id).is_some_and(|choice| choice.writable))
        .cloned();
    let actions = if mark.is_some() && s.hovered_warning.as_deref() == Some(key) {
        if into.is_some() {
            3.0 * STEP
        } else {
            2.0 * STEP
        }
    } else if folded {
        STEP
    } else {
        0.0
    };
    let provider = account.provider.label();
    let room = ROOM - 6.0 - 8.0 - css(wide(provider, t.font(11.0, 400.0))) - end - actions;
    let head = row()
        .grow(1.0)
        .pr(actions)
        .items_baseline()
        .justify_between()
        .child(cut_text(email, t.font(12.0, 600.0), t.text, room))
        .child(words(t, provider, 11.0, 400.0, t.text_3));
    let import = into.map(|id| {
        head_button(
            t,
            format!("import-{key}"),
            &icons::ADD,
            (
                "Import events from a file",
                format!("Import events into {email}"),
            ),
            end + 2.0 * STEP,
            false,
            move |s, _| s.choose_import(Some(id.clone())),
        )
    });
    let gone = account.clone();
    let remove = head_button(
        t,
        format!("remove-{key}"),
        &icons::CROSS,
        ("Remove account", format!("Remove {email}")),
        end + STEP,
        false,
        move |s, _| s.remove_account(&gone),
    );
    let group = key.to_owned();
    let (verb, sign) = if folded {
        ("Show", &icons::UNFOLD)
    } else {
        ("Hide", &icons::FOLD)
    };
    let fold = head_button(
        t,
        format!("fold-{key}"),
        sign,
        (
            &format!("{verb} calendars"),
            format!("{verb} the calendars of {email}"),
        ),
        end,
        folded,
        move |s, _| s.fold(&group),
    )
    .expanded(!folded);
    let head = heading(t, key, mark.is_some())
        .child(head)
        .children(mark)
        .children(import)
        .child(remove)
        .child(fold);
    let body = body.child(head);
    if folded {
        return body;
    }
    body.children(
        ids.iter()
            .filter_map(|id| s.sources.find(id))
            .map(|choice| movable(s, t, calendar_row(s, t, choice), &choice.id, ids)),
    )
}

/// Keep Reconnect at the edge. Only shorten the labels when the actions appear beside it.
fn heading(t: &Theme, key: &str, warned: bool) -> El {
    let line = row()
        .w(ROOM)
        .pl(6.0)
        .py(4.0)
        .radius(t.r_s)
        .items_center()
        .hover_group()
        .hover(t.hover);
    if !warned {
        return line;
    }
    let key = key.to_owned();
    line.gap(8.0)
        .on_hover_change(move |s: &mut State, inside, _| {
            if inside {
                s.hovered_warning = Some(key.clone());
            } else if s.hovered_warning.as_ref() == Some(&key) {
                s.hovered_warning = None;
            }
        })
}

fn person(s: &State, t: &Theme, id: &str) -> El {
    let title = s.sources.title_of(id);
    let looked_up = s.sources.find(id).and_then(|choice| choice.person) == Some(false);
    let act = |verb: &'static str, name: &'static str| {
        let own = id.to_owned();
        let label = format!("{verb} {title}");
        side_action(t, format!("{verb}-{id}"), verb, &label, move |s, _| {
            s.change_people(name, [own.as_str().into()]);
        })
    };
    let actions = row()
        .pl(30.0)
        .pr(6.0)
        .pb(4.0)
        .gap(8.0)
        .children(looked_up.then(|| act("Keep", "savePerson")))
        .child(act("Remove", "removePerson"));
    col()
        .w(ROOM)
        .children(s.sources.find(id).map(|choice| calendar_row(s, t, choice)))
        .child(actions)
}

fn feed(s: &State, t: &Theme, id: &str) -> El {
    let feeds = s.sources.feeds.as_deref().unwrap_or_default();
    let Some(feed) = feeds.iter().find(|feed| feed.id == id) else {
        return el();
    };
    let wrong = feed
        .error
        .as_deref()
        .map(|message| warning(t, message).role("img").label(message));
    let gone = feed.clone();
    let remove = head_button(
        t,
        format!("remove-{id}"),
        &icons::CROSS,
        ("Remove calendar", format!("Remove {}", feed.title)),
        if wrong.is_some() { WARNING_ROOM } else { 0.0 },
        false,
        move |s, _| s.remove_feed(&gone),
    );
    let actions = if s.hovered_warning.as_deref() == Some(id) {
        STEP
    } else {
        0.0
    };
    let host = row()
        .grow(1.0)
        .min_w(0.0)
        .pr(actions)
        .child(words(t, feed.host.as_str(), 11.0, 400.0, t.text_3).truncate());
    let head = heading(t, id, wrong.is_some())
        .child(host)
        .children(wrong)
        .child(remove);
    col()
        .w(ROOM)
        .child(head)
        .children(s.sources.find(id).map(|choice| calendar_row(s, t, choice)))
}

fn side_action(
    t: &Theme,
    key: String,
    label: &str,
    name: &str,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    let shown = label.to_owned();
    pressable(t, key, name, press)
        .hover_group()
        .px(6.0)
        .py(5.0)
        .radius(t.r_s)
        .hover(t.hover)
        .child(lit(
            |color| words(t, shown.as_str(), 12.0, 400.0, color),
            t.text_2,
            t.text,
        ))
}

fn calendar_row(s: &State, t: &Theme, choice: &Choice) -> El {
    let on = !s.prefs.hidden.contains(&choice.id);
    let color = t.drawable(crate::theme::parse(&choice.color));
    let swatch = el().size(14.0, 14.0).radius(t.check_radius.min(7.0));
    let swatch = if on {
        swatch
            .fill(color)
            .child(icon(&icons::CHECK, 14.0).color(Color::WHITE))
    } else {
        swatch.border(1.5, color)
    };
    let (id, own, painted) = (choice.id.clone(), choice.id.clone(), choice.id.clone());
    let title = choice.title.as_str();
    let width = ROOM - 2.0 * BUTTON - 4.0;
    let toggle = pressable(t, format!("show-{id}"), title, move |s, _| {
        s.toggle_calendar(&id)
    })
    .role("checkbox")
    .checked(on)
    .w(width)
    .px(6.0)
    .py(5.0)
    .gap(8.0)
    .items_center()
    .child(swatch)
    .child(cut_text(
        title,
        t.font(13.0, 400.0),
        t.text,
        width - 12.0 - 22.0,
    ));
    let menu = move |s: &mut State, at: PointerEvent, _: &mut Tx| {
        let row = [at.window_x - at.x, at.window_y - at.y, at.w, at.h];
        s.open_menu_here(s.calendar_menu(&own, row), (at.window_x, at.window_y));
    };
    let key = format!("color-{painted}");
    let open = from_here(key.clone(), move |s: &mut State, at, _, _| {
        s.pick_color(&painted, at);
    });
    // The dot has a ring of its color around it, with the ground between them.
    let dot = el()
        .size(15.0, 15.0)
        .radius(7.5)
        .center()
        .fill(color)
        .child(
            el().size(13.0, 13.0)
                .radius(6.5)
                .center()
                .fill(t.canvas)
                .child(el().size(10.0, 10.0).radius(5.0).fill(color)),
        );
    let action = |button: El, help: &str, content: El, always: bool| {
        let button = button
            .size(BUTTON, BUTTON)
            .center()
            .radius(4.0)
            .hover(t.selected)
            .help(help)
            .child(content);
        el().child(button)
            .group_opacity(if always { 1.0 } else { 0.0 }, 1.0)
    };
    let paint = pressable(t, key, format!("Change color of {title}"), open).mr(4.0);
    let muted = s.prefs.settings.muted_calendars.contains(&choice.id);
    let label = crate::menus::mute_label(muted);
    let source = choice.id.clone();
    let mute = pressable(
        t,
        format!("mute-{source}"),
        format!("{label} for {title}"),
        move |s, _| {
            s.toggle_muted(&source);
        },
    );
    let sign = if muted {
        &icons::MUTED_BELL
    } else {
        &icons::BELL
    };
    let bell = icon(sign, 16.0).color(t.text_2).group_color(t.text);
    row()
        .key(format!("row-{}", choice.id))
        .w(ROOM)
        .items_center()
        .radius(t.r_s)
        .hover_group()
        .hover(t.hover)
        .on_secondary_press_local(menu)
        .child(toggle)
        .child(action(mute.hover_group(), label, bell, muted))
        .child(action(paint, "Change color", dot, false))
}
