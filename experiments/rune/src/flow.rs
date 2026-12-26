//! Adds calendars from a source, step by step: where they are, then the steps of that source. At the
//! first start it greets, and ends with a few settings and what is worth knowing. As
//! `src/renderer/AccountFlow.tsx` and `kit/forms/account-flow`.

use std::collections::BTreeSet;
use std::rc::Rc;

use chrono::Timelike;
use rune::tok::TextStyle;
use rune::{Align, Color, El, Icon, LoopSpec, TextEdit, Tx, col, el, icon, row, text};
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::accounts::counted;
use crate::ask::Ask;
use crate::icloud::{self, ICloud};
use crate::kit::{
    self, Look, Sheet, button, field, flow as lines, from_here, pressable, ring_inside, wide,
    words, written,
};
use crate::model::{Account, Accounts, Connected, Events, Feed, FeedPreview, Provider};
use crate::pickers::Painted;
use crate::prefs::ThemeName;
use crate::settings_view::GoogleClient;
use crate::state::State;
use crate::theme::{Theme, css, parse, pixel};
use crate::{dates, icons, setting_rows, sidebar, sky, theme_picker};

pub const GUIDE: &str = "https://github.com/ahmedelgabri/MyCal/blob/main/docs/GOOGLE.md";
/// As in `src/shared/messages.ts`.
const NO_CALENDAR_ACCESS: &str =
    "MyCal did not get access to your calendars. Sign in again and tick the box for Calendar.";
const FEED_COLOR: &str = "#d99a1c";

/// The field for the link.
const LINK: &str = "flow-link";

const WIDTH: f32 = 780.0;
const HEIGHT: f32 = 470.0;
/// The side with the sky, and the room at the left and right of the other one.
const SKY: f32 = 290.0;
const SIDE: f32 = 26.0;

#[derive(Clone, Copy, PartialEq)]
enum Source {
    Google,
    ICloud,
    Link,
}

enum Step {
    Start,
    ICloud(ICloud),
    /// The calendars that a source gave, and which of them to show.
    Pick {
        account: Option<Account>,
        shown: BTreeSet<String>,
    },
    Project,
    Values {
        id: TextEdit,
        secret: TextEdit,
        wrong: Option<String>,
    },
    Waiting,
    /// What Google or MyCal answered instead of an account.
    Refused(String),
    Link {
        link: TextEdit,
        name: TextEdit,
        color: Option<String>,
        read: Read,
    },
    Look,
    Settings,
    Tips {
        calendars: usize,
        events: usize,
    },
}

/// What a link gave. The user sees it before the calendar is added.
enum Read {
    Not,
    Reading,
    Found(FeedPreview),
    Wrong(String),
}

pub struct Flow {
    first_run: bool,
    /// MyCal has a Google project already, so nothing asks for one.
    client: bool,
    source: Source,
    step: Step,
    /// What went wrong in this step.
    error: Option<String>,
    /// Counts what the steps asked for: an answer to something the user left behind changes nothing.
    turn: u32,
    /// The time of day when it opened, for the sky and the greeting.
    hour: f64,
}

impl Flow {
    pub fn icloud(&mut self) -> Option<&mut ICloud> {
        match &mut self.step {
            Step::ICloud(form) => Some(form),
            _ => None,
        }
    }

    fn go(&mut self, step: Step) {
        (self.step, self.error) = (step, None);
    }

    /// Which step this is, from 1, and how many the path has. A step that is not needed is not on it.
    fn place(&self) -> (usize, usize) {
        let own = match self.source {
            Source::Google if self.client => 2,
            Source::Google => 4,
            Source::ICloud => 2,
            Source::Link => 1,
        };
        let at = match self.step {
            Step::Start => 1,
            Step::ICloud(_) | Step::Project | Step::Link { .. } => 2,
            Step::Values { .. } => 3,
            Step::Waiting | Step::Refused(_) => own,
            Step::Pick { .. } => own + 1,
            Step::Look => own + 2,
            Step::Settings => own + 3,
            Step::Tips { .. } => own + 4,
        };
        (at, 1 + own + if self.first_run { 3 } else { 0 })
    }
}

fn values(s: &mut State) -> Option<(&mut TextEdit, &mut TextEdit)> {
    match &mut s.flow()?.step {
        Step::Values { id, secret, .. } => Some((id, secret)),
        _ => None,
    }
}

fn link(s: &mut State) -> Option<(&mut TextEdit, &mut TextEdit)> {
    match &mut s.flow()?.step {
        Step::Link { link, name, .. } => Some((link, name)),
        _ => None,
    }
}

impl State {
    pub fn open_flow(&mut self, first_run: bool) {
        self.asks.push(Ask::Flow(Box::new(Flow {
            first_run,
            client: false,
            source: Source::ICloud,
            step: Step::Start,
            error: None,
            turn: 0,
            hour: f64::from(self.now.hour()) + f64::from(self.now.minute()) / 60.0,
        })));
    }

    /// Adds a Google account, through the project just saved.
    pub fn open_flow_at_google(&mut self, tx: &mut Tx) {
        self.open_flow(false);
        self.start_google(tx);
    }

    fn flow(&mut self) -> Option<&mut Flow> {
        self.asks.iter_mut().rev().find_map(|ask| match ask {
            Ask::Flow(flow) => Some(&mut **flow),
            _ => None,
        })
    }

    fn flow_to(&mut self, step: Step) {
        if let Some(flow) = self.flow() {
            flow.go(step);
        }
    }

    fn flow_failed(&mut self, message: String) {
        if let Some(flow) = self.flow() {
            flow.error = Some(message);
        }
    }

    /// Asks for something that only the step on screen waits for.
    fn flow_ask<T: DeserializeOwned + Send + 'static>(
        &mut self,
        name: &'static str,
        args: impl Into<Vec<Value>>,
        then: impl FnOnce(&mut Self, Result<T, String>, &mut Tx) + Send + 'static,
    ) {
        let Some(flow) = self.flow() else { return };
        flow.turn += 1;
        let turn = flow.turn;
        self.ask(name, args, move |s, answer, tx| {
            if s.flow().is_some_and(|flow| flow.turn == turn) {
                then(s, answer, tx);
            }
        });
    }

    fn flow_back(&mut self, step: Step) {
        if let Some(flow) = self.flow() {
            flow.turn += 1;
            flow.go(step);
        }
    }

    /// Reads the accounts again, then shows the calendars of this one. True for Google, whose failure is a
    /// step of its own.
    fn flow_accounts(&mut self, account: Connected, google: bool) {
        let read = move |s: &mut Self, accounts: Result<Accounts, String>, tx: &mut Tx| {
            if let Err(message) = s.take_accounts(accounts, tx) {
                if google {
                    s.flow_to(Step::Refused(message));
                } else {
                    s.flow_failed(message);
                }
                return;
            }
            let own = s.sources.accounts().iter().find(|one| one.id == account.id);
            let own = own.cloned();
            // A calendar the user turned off before stays off.
            let ids = own.iter().flat_map(|own| &own.calendars).map(|one| &one.id);
            let shown = ids.filter(|id| !s.prefs.hidden.contains(*id)).cloned();
            let shown = shown.collect();
            s.flow_to(Step::Pick {
                account: own,
                shown,
            });
        };
        self.flow_ask("listAccounts", [], read);
    }

    pub fn flow_connected(&mut self, account: Connected) {
        self.flow_accounts(account, false);
    }

    fn start_google(&mut self, _: &mut Tx) {
        // A build with its own Google project, or a project saved before, has nothing to ask for.
        self.flow_ask(
            "googleClient",
            [],
            |s, client: Result<GoogleClient, String>, _| match client {
                Ok(client) => {
                    let known = client.source != "none";
                    if let Some(flow) = s.flow() {
                        (flow.source, flow.client) = (Source::Google, known);
                    }
                    if known {
                        s.sign_in();
                    } else {
                        s.flow_to(Step::Project);
                    }
                }
                Err(message) => s.flow_failed(message),
            },
        );
    }

    fn sign_in(&mut self) {
        self.flow_to(Step::Waiting);
        self.flow_ask(
            "addAccount",
            ["google".into()],
            |s, account: Result<Connected, String>, _| match account {
                Ok(account) => s.flow_accounts(account, true),
                Err(message) => s.flow_to(Step::Refused(message)),
            },
        );
    }

    fn save_values(&mut self, _: &mut Tx) {
        let Some((id, secret)) = values(self) else {
            return;
        };
        let (id, secret) = (id.text.trim().to_owned(), secret.text.trim().to_owned());
        if id.is_empty() || secret.is_empty() {
            self.values_wrong("Enter both the client ID and the secret.".into());
            return;
        }
        let client = serde_json::json!({ "id": id, "secret": secret });
        self.flow_ask(
            "saveGoogleClient",
            [client],
            |s, saved: Result<Value, String>, _| match saved {
                Ok(_) => {
                    if let Some(flow) = s.flow() {
                        flow.client = true;
                    }
                    s.sign_in();
                }
                Err(message) => s.values_wrong(message),
            },
        );
    }

    fn values_wrong(&mut self, message: String) {
        if let Some(Step::Values { wrong, .. }) = self.flow().map(|flow| &mut flow.step) {
            *wrong = Some(message);
        }
    }

    fn values_typed(&mut self, _: &mut Tx) {
        if let Some(Step::Values { wrong, .. }) = self.flow().map(|flow| &mut flow.step) {
            *wrong = None;
        }
    }

    fn link_read(&mut self, to: Read) {
        let Some(Step::Link {
            name, color, read, ..
        }) = self.flow().map(|flow| &mut flow.step)
        else {
            return;
        };
        let title = match &to {
            Read::Found(found) => &*found.title,
            _ => "",
        };
        name.replace_text(title);
        (*color, *read) = (None, to);
    }

    /// The user sees what a link gives before it is added: the first press reads it, the next one adds it.
    fn add_link(&mut self, _: &mut Tx) {
        let Some(Step::Link {
            link,
            name,
            color,
            read,
        }) = self.flow().map(|flow| &flow.step)
        else {
            return;
        };
        let link = link.text.clone();
        if link.trim().is_empty() {
            return;
        }
        let found = match read {
            Read::Reading => return,
            Read::Found(found) => found,
            Read::Not | Read::Wrong(_) => {
                self.link_read(Read::Reading);
                self.flow_ask(
                    "previewFeed",
                    [link.into()],
                    |s, found: Result<FeedPreview, String>, _| {
                        s.link_read(found.map_or_else(Read::Wrong, Read::Found));
                    },
                );
                return;
            }
        };
        // An empty name takes the calendar's own.
        let own = name.text == found.title;
        let name = if own { "" } else { &name.text };
        let (args, color) = ([link.into(), name.into()], color.clone());
        self.flow_ask(
            "addFeed",
            args,
            move |s, feed: Result<Feed, String>, _| match (feed, color) {
                (Ok(feed), Some(color)) => s.flow_ask(
                    "setCalendarColor",
                    [feed.id.into(), color.into()],
                    |s, painted: Result<Value, String>, _| match painted {
                        Ok(_) => s.link_added(),
                        Err(message) => s.link_read(Read::Wrong(message)),
                    },
                ),
                (Ok(_), None) => s.link_added(),
                (Err(message), _) => s.link_read(Read::Wrong(message)),
            },
        );
    }

    fn link_added(&mut self) {
        self.flow_ask(
            "listFeeds",
            [],
            |s, feeds: Result<Vec<Feed>, String>, tx| match s.take_feeds(feeds, tx) {
                Ok(()) => s.flow_added(),
                Err(message) => s.link_read(Read::Wrong(message)),
            },
        );
    }

    pub fn paint_link(&mut self, picked: &str) {
        if let Some(Step::Link { color, .. }) = self.flow().map(|flow| &mut flow.step) {
            *color = Some(picked.into());
        }
    }

    /// The calendars are there: the first start goes on to its last steps, and a later visit is done.
    fn flow_added(&mut self) {
        if self.flow().is_some_and(|flow| flow.first_run) {
            self.flow_to(Step::Look);
        } else {
            self.dismiss();
        }
    }

    fn show_picked(&mut self, _: &mut Tx) {
        let Some(Step::Pick { account, shown }) = self.flow().map(|flow| &flow.step) else {
            return;
        };
        let (account, shown) = (account.clone(), shown.clone());
        for calendar in account.iter().flat_map(|account| &account.calendars) {
            if self.prefs.hidden.contains(&calendar.id) == shown.contains(&calendar.id) {
                self.toggle_calendar(&calendar.id);
            }
        }
        self.flow_added();
    }

    fn pick_calendar(&mut self, id: &str) {
        if let Some(Step::Pick { shown, .. }) = self.flow().map(|flow| &mut flow.step)
            && !shown.remove(id)
        {
            shown.insert(id.into());
        }
    }

    /// Counts what this week has, for the last step.
    fn finish_flow(&mut self, _: &mut Tx) {
        let week = dates::start_of_week(self.now.date(), self.prefs.settings.week_start);
        let args = [week, dates::add(week, 7)].map(|day| dates::wire(dates::midnight(day)).into());
        self.flow_ask("events", args, |s, events: Result<Events, String>, _| {
            let shown = |id: &str| !s.prefs.hidden.contains(id);
            let events = events.map(|events| events.events).unwrap_or_default();
            let step = Step::Tips {
                calendars: s.sources.all.iter().filter(|one| shown(&one.id)).count(),
                events: events.iter().filter(|one| shown(&one.source_id)).count(),
            };
            s.flow_to(step);
        });
    }

    fn open_guide(&mut self, tx: &mut Tx) {
        self.open_url(GUIDE, tx);
    }

    fn to_start(&mut self, _: &mut Tx) {
        self.flow_back(Step::Start);
    }
}

/// "Good morning" and the like, for the first thing a new user reads.
fn greeting(hour: f64) -> &'static str {
    match hour as u32 {
        0..5 => "Up late",
        5..12 => "Good morning",
        12..18 => "Good afternoon",
        _ => "Good evening",
    }
}

/// "34 events in the next year, the next one on December 5".
fn found_note(found: &FeedPreview) -> String {
    let Some(next) = found.next.as_deref().and_then(dates::local) else {
        return "No events in the next year.".into();
    };
    let events = counted(found.events as usize, "event");
    format!(
        "{events} in the next year, the next one on {}",
        next.format("%B %-d")
    )
}

fn prompt() -> &'static str {
    static PROMPT: std::sync::LazyLock<String> = std::sync::LazyLock::new(|| {
        let guide = mycal::cli::guide();
        format!(
            "Help me set up MyCal on this Mac. Start with the provider question in this guide and wait for my answer:\n\n{guide}"
        )
    });
    &PROMPT
}

type Press = Rc<dyn Fn(&mut State, &mut Tx)>;

/// The words of a step, its content, and the ways out of it.
struct Shell {
    /// The large words on the sky, and the line under them.
    head: String,
    sub: String,
    title: &'static str,
    lead: String,
    content: Vec<El>,
    back: (&'static str, Press),
    /// The button at the right of the foot.
    action: Option<El>,
}

impl Shell {
    fn new(
        head: impl Into<String>,
        sub: impl Into<String>,
        title: &'static str,
        lead: impl Into<String>,
    ) -> Self {
        Self {
            head: head.into(),
            sub: sub.into(),
            title,
            lead: lead.into(),
            content: vec![],
            back: ("Back", Rc::new(State::to_start)),
            action: None,
        }
    }

    fn back(self, label: &'static str, press: impl Fn(&mut State, &mut Tx) + 'static) -> Self {
        Self {
            back: (label, Rc::new(press)),
            ..self
        }
    }

    fn with(mut self, content: El) -> Self {
        self.content.push(content);
        self
    }

    fn action(
        self,
        t: &Theme,
        look: Look,
        label: &str,
        press: impl Fn(&mut State, &mut Tx) + 'static,
    ) -> Self {
        Self {
            action: Some(button(t, "flow-action", label, look, press)),
            ..self
        }
    }
}

/// Text that goes on over as many lines as it needs, and is not there to be copied.
fn told(content: &str, style: TextStyle, color: Color, width: f32) -> El {
    lines(content, style, color, width, |line, _| {
        line.selectable(false)
    })
}

/// The side with the large words, on the sky or, for the user who turned that off, on a plain ground.
fn words_side(s: &State, t: &Theme, flow: &Flow, shell: &Shell, height: f32) -> El {
    let sky = s.prefs.settings.sky;
    let ink = if sky { Color::WHITE } else { t.text };
    let mark = if t.name == ThemeName::Classic {
        (ink, ink)
    } else {
        t.logo
    };
    let ground = el().size(SKY, height);
    let ground = if sky {
        let version = (height.to_bits(), t.dark);
        let mut kept = s.pictures.flow.borrow_mut();
        if kept.as_ref().is_none_or(|(of, _)| *of != version) {
            let sky = sky::at(flow.hour, sky::FIXED_SUN);
            let picture = sky::picture(&sky, SKY, height, t.dark, sky::End::Shaded);
            *kept = Some((version, picture));
        }
        ground.children(kept.as_ref().map(|(_, picture)| {
            let picture = el().size(SKY, height).a11y_hidden().pixels(picture);
            picture.absolute(0.0, 0.0)
        }))
    } else {
        ground.fill(t.side)
    };
    let room = SKY - 48.0;
    let head = TextStyle {
        line_height: 33.0,
        tracking: -0.45,
        ..t.display(30.0)
    };
    let sub = t.font(13.5, 400.0);
    let narrow = css(24.0 * wide("0", sub)).min(room);
    let block = col()
        .gap(6.0)
        .child(told(&shell.head, head, ink, room))
        .child(told(&shell.sub, sub, ink.alpha(ink.a * 0.85), narrow));
    ground.child(
        col()
            .size(SKY, height)
            .px(24.0)
            .pt(22.0)
            .pb(24.0)
            .justify_between()
            .child(sidebar::logo_of(t, icons::mark(22.0, mark), ink, t.text_2))
            .child(block),
    )
}

fn foot(t: &Theme, flow: &Flow, width: f32, back: (&str, Press), action: Option<El>) -> El {
    let (at, of) = flow.place();
    let (label, press) = back;
    let back = button(t, "flow-back", label, Look::Quiet, move |s, tx| {
        press(s, tx);
    });
    let steps = (0..of).map(|step| {
        let color = if step < at { t.accent } else { t.line };
        el().size(18.0, 3.0).radius(2.0).fill(color)
    });
    let steps = row()
        .role("img")
        .label(format!("Step {at} of {of}"))
        .gap(5.0)
        .children(steps);
    row()
        .w(width)
        .items_center()
        .justify_between()
        // Its words stand in line with those over it.
        .child(back.ml(-12.0))
        .child(steps)
        // Keeps the steps in the middle when there is no button.
        .child(action.unwrap_or_else(|| el().size(64.0, 1.0)))
}

pub fn view(s: &State, t: &Theme, flow: &Flow, key: &str) -> El {
    let name = if flow.first_run {
        "Welcome to MyCal"
    } else {
        "Add an account"
    };
    let sheet = Sheet {
        titled: false,
        keeps: true,
        padding: (0.0, 0.0, 0.0),
        ..Sheet::new(key, name, WIDTH)
    };
    let width = sheet.width.min(s.window.0 - 32.0) - SKY - 2.0 * SIDE;
    let known = s.dialogs.iter().find(|(own, _)| own == key);
    let height = known.map_or(HEIGHT, |(_, height)| pixel(*height));
    let mut shell = step(s, t, flow, width);
    let title = TextStyle {
        line_height: 28.0,
        ..t.display(18.0)
    };
    let style = t.font(t.control_text, 400.0);
    let error = flow.error.as_ref();
    let content = std::mem::take(&mut shell.content);
    let over = col()
        .gap(10.0)
        .child(told(shell.title, title, t.text, width).role("heading"))
        .child(told(&shell.lead, style, t.text_2, width).mt(-4.0).mb(6.0))
        .children(content)
        .children(error.map(|message| kit::problem(t, message, width)));
    let left = words_side(s, t, flow, &shell, height);
    let right = col()
        .min_h(HEIGHT)
        .px(SIDE)
        .pt(SIDE)
        .pb(18.0)
        .gap(18.0)
        .justify_between()
        .child(over)
        .child(foot(t, flow, width, shell.back, shell.action));
    let body = el()
        .pl(SKY)
        .child(right)
        .child(left.absolute(0.0, 0.0))
        .clip_rounded(t.r_xl);
    kit::dialog(t, s, sheet, [body], |s, tx| s.leave(tx))
}

fn step(s: &State, t: &Theme, flow: &Flow, width: f32) -> Shell {
    match &flow.step {
        Step::Start => start(s, t, flow, width),
        Step::ICloud(form) => Shell::new(
            "iCloud Calendar",
            "Direct connection",
            "Connect directly to iCloud",
            "MyCal checks the password by reading one of your calendars before saving it.",
        )
        .with(icloud::fields(s, t, form, width)),
        Step::Pick { account, shown } => pick(s, t, account.as_ref(), shown, width),
        Step::Project => project(t, width),
        Step::Values { id, secret, wrong } => {
            google_values(s, t, id, secret, wrong.as_deref(), width)
        }
        Step::Waiting => waiting(s, t, width),
        Step::Refused(answer) => refused(t, answer, width),
        Step::Link { .. } => link_step(s, t, &flow.step, width),
        Step::Look => Shell::new(
            "Make it yours",
            "Four looks. Each has a light and a dark side.",
            "Pick a look",
            "It changes at once, behind this window. You can pick another in Settings at any time.",
        )
        .with(theme_picker::view(t, t.name, width, 2))
        .action(t, Look::Primary, "Continue", |s, _| {
            s.flow_to(Step::Settings)
        }),
        Step::Settings => few_settings(s, t, width),
        Step::Tips { calendars, events } => tips(t, *calendars, *events, width),
    }
}

/// One way to go on, as a card: a picture, a name, a line about it. The one that has a button of its own
/// stands out; the others are a button as a whole.
fn way(
    t: &Theme,
    sign: &'static Icon,
    name: &str,
    note: &str,
    width: f32,
    action: Option<(El, f32)>,
) -> El {
    let first = action.is_some();
    let (end, taken) = action.unwrap_or_else(|| {
        let arrow = icon(&icons::CHEVRON_RIGHT, 16.0).color(t.text_3);
        (arrow, 16.0)
    });
    let room = width - 28.0 - 34.0 - 24.0 - taken;
    let (ground, ink) = if first {
        (t.accent, t.on_accent)
    } else {
        (t.field, t.text_2)
    };
    let picture = el().size(34.0, 34.0).center().radius(t.r_s).fill(ground);
    let about = col()
        .w(room)
        .gap(2.0)
        .child(words(t, name, t.control_text, 600.0, t.text))
        .child(told(note, t.font(12.5, 400.0), t.text_2, room));
    let card = row()
        .w(width)
        .px(14.0)
        .py(if first { 16.0 } else { 12.0 })
        .gap(12.0)
        .items_center()
        .radius(t.r_m)
        .child(picture.child(icon(sign, 18.0).color(ink)))
        .child(about)
        .child(end);
    if first {
        card.fill(t.selected).box_shadow(ring_inside(1.5, t.accent))
    } else {
        card.box_shadow(ring_inside(1.0, t.line))
    }
}

fn pick_way(
    t: &Theme,
    key: &str,
    sign: &'static Icon,
    (name, note): (&str, &str),
    width: f32,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    pressable(t, key, name, press)
        .radius(t.r_m)
        .hover(t.hover)
        .child(way(t, sign, name, note, width, None))
}

fn start(s: &State, t: &Theme, flow: &Flow, width: f32) -> Shell {
    let shell = if flow.first_run {
        Shell::new(
            greeting(flow.hour),
            "All your calendars in one quiet window.",
            "Where are your calendars?",
            "Pick one to start. You can add the others later.",
        )
        .back("Not now", |s, _| s.dismiss())
    } else {
        Shell::new(
            "Add an account",
            "From Google, iCloud, or a link.",
            "Where are your calendars?",
            "Pick where the calendars are.",
        )
        .back("Cancel", |s, _| s.dismiss())
    };
    let google = (
        "Google, signed in from MyCal",
        "Needs a Google Cloud project of your own. The setup takes about 10 minutes.",
    );
    let icloud = (
        "iCloud, with an app-specific password",
        "Connect directly with an Apple Account and an app-specific password.",
    );
    let link = (
        "A calendar from a link",
        "An iCal or webcal link that someone publishes. Read-only.",
    );
    let go = |source: Source, step: fn() -> Step| {
        move |s: &mut State, _: &mut Tx| {
            if let Some(flow) = s.flow() {
                flow.source = source;
                flow.go(step());
            }
        }
    };
    let to_icloud = go(Source::ICloud, || Step::ICloud(ICloud::new(None)));
    let to_link = go(Source::Link, || Step::Link {
        link: TextEdit::new(""),
        name: TextEdit::new(""),
        color: None,
        read: Read::Not,
    });
    let to_link = move |s: &mut State, tx: &mut Tx| {
        to_link(s, tx);
        tx.focus_when_shown(LINK, true);
    };
    let copied = s.copied.as_deref() == Some(prompt());
    let agent = row()
        .w(width)
        .items_center()
        .justify_between()
        .child(words(
            t,
            "Setting this up with an AI agent?",
            t.control_text,
            400.0,
            t.text_2,
        ))
        .child(kit::copy_button(
            t,
            "flow-prompt",
            ("Copy a prompt for it", "Copied. Paste it into your agent."),
            copied,
            t.text_2,
            |s, tx| s.copy(prompt().to_owned(), tx),
        ));
    shell
        .with(pick_way(
            t,
            "way-google",
            &icons::GOOGLE,
            google,
            width,
            State::start_google,
        ))
        .with(pick_way(
            t,
            "way-icloud",
            &icons::CLOUD,
            icloud,
            width,
            to_icloud,
        ))
        .with(pick_way(t, "way-link", &icons::LINK, link, width, to_link))
        .with(agent)
}

fn pick(
    s: &State,
    t: &Theme,
    account: Option<&Account>,
    shown: &BTreeSet<String>,
    width: f32,
) -> Shell {
    let calendars = account.map_or(&[][..], |account| &account.calendars);
    let small = |content: &str, size: f32, weight, color| {
        let style = t.lined(size, weight, css(size * 4.0 / 3.0));
        text(content.to_owned()).font(style).color(color)
    };
    let group = account.map(|account| {
        let from = match account.provider {
            Provider::ICloud => "iCloud",
            Provider::Google => "Google",
        };
        let heading = row()
            .px(6.0)
            .mb(2.0)
            .items_baseline()
            .justify_between()
            .child(small(&account.email, 12.0, 600.0, t.text))
            .child(small(from, 11.0, 400.0, t.text_2));
        let rows = calendars.iter().map(|calendar| {
            let on = shown.contains(&calendar.id);
            let color = parse(s.sources.color_of(&calendar.id));
            let check = el()
                .size(14.0, 14.0)
                .center()
                .radius(t.check_radius.min(7.0));
            let check = if on {
                let tick = icon(&icons::PICKED_COLOR, 10.0).color(Color::WHITE);
                check.fill(color).child(tick)
            } else {
                check.box_shadow(ring_inside(1.5, color))
            };
            let ink = if on { t.text } else { t.text_2 };
            let id = calendar.id.clone();
            let key = format!("pick-{id}");
            pressable(t, key, calendar.title.as_str(), move |s, _| {
                s.pick_calendar(&id);
            })
            .role("checkbox")
            .checked(on)
            .w(width)
            .gap(9.0)
            .px(6.0)
            .py(5.0)
            .items_center()
            .radius(t.r_s)
            .hover(t.hover)
            .child(check)
            .child(words(t, &*calendar.title, t.control_text, 400.0, ink))
        });
        col().gap(1.0).child(heading).children(rows)
    });
    let list = el()
        .key("flow-calendars")
        .w(width)
        .my(2.0)
        .max_h(256.0)
        .scroll(rune::ScrollSpec::default())
        .children(group);
    let email = account.map_or("", |account| &account.email);
    Shell::new(
        format!("{} found", counted(calendars.len(), "calendar")),
        format!("In {email}."),
        "Which ones do you want to see?",
        "You can change this at any time in the sidebar.",
    )
    .with(list)
    .action(
        t,
        Look::Primary,
        &format!("Show {}", counted(shown.len(), "calendar")),
        State::show_picked,
    )
}

fn project(t: &Theme, width: f32) -> Shell {
    let open = button(t, "flow-guide", "Open", Look::Primary, State::open_guide);
    let guide = way(
        t,
        &icons::LINES,
        "Follow the guide",
        "Enable the Calendar, People and Admin SDK APIs, then create a desktop client.",
        width,
        Some((open, button_width(t, "Open"))),
    );
    Shell::new(
        "A project of your own",
        "Google lets an app sign in only through a project.",
        "First, a Google Cloud project",
        "It is free and takes about 10 minutes. You do it once.",
    )
    .with(guide)
    .action(t, Look::Plain, "I have a client ID", |s, tx| {
        s.flow_to(Step::Values {
            id: TextEdit::new(""),
            secret: TextEdit::new(""),
            wrong: None,
        });
        tx.focus_when_shown("client-id", true);
    })
}

fn button_width(t: &Theme, label: &str) -> f32 {
    css(wide(label, t.font(t.control_text, 500.0))) + 20.0
}

/// A field with its name over it, and what is wrong with it under it.
fn named(t: &Theme, name: &str, field: El, wrong: Option<&str>, width: f32) -> El {
    col()
        .w(width)
        .gap(4.0)
        .child(words(t, name, t.control_text, 400.0, t.text_2))
        .child(field)
        .children(wrong.map(|wrong| kit::problem(t, wrong, width)))
}

/// One thing worth knowing at this step, set apart from what the user has to do.
fn hint(t: &Theme, parts: &[(&str, bool)], width: f32) -> El {
    let parts: Vec<_> = parts
        .iter()
        .map(|&(part, bold)| {
            if bold {
                (part, t.font(12.5, 600.0), t.text)
            } else {
                (part, t.font(12.5, 400.0), t.text_2)
            }
        })
        .collect();
    let (content, _) = written(&parts, width - 46.0);
    row()
        .w(width)
        .mt(2.0)
        .px(11.0)
        .py(9.0)
        .gap(8.0)
        .items_start()
        .radius(t.r_m)
        .fill(t.field)
        .child(icon(&icons::INFO, 16.0).color(t.text_2).mt(1.0))
        .child(content)
}

fn google_values(
    s: &State,
    t: &Theme,
    id: &TextEdit,
    secret: &TextEdit,
    wrong: Option<&str>,
    width: f32,
) -> Shell {
    let first = field(
        t,
        s,
        "client-id",
        "Client ID",
        id,
        "…apps.googleusercontent.com",
    )
    .on_edit_opt(|s: &mut State| values(s).map(|(id, _)| id))
    .on_input_change(State::values_typed);
    let second = field(
        t,
        s,
        "client-secret",
        "Client secret",
        secret,
        "Google shows it once, when you make the client",
    )
    .secure()
    .on_edit_opt(|s: &mut State| values(s).map(|(_, secret)| secret))
    .on_input_change(State::values_typed);
    Shell::new(
        "Two values",
        "From the page “Clients” of your project.",
        "Paste what the project gave you",
        "Both stay on this Mac, encrypted. MyCal sends them only to Google.",
    )
    .back("Back", |s, _| s.flow_to(Step::Project))
    .with(named(t, "Client ID", first, None, width))
    .with(named(t, "Client secret", second, wrong, width))
    .with(hint(
        t,
        &[(
            "Lost the secret? In the Google console, add a new one to the same client.",
            false,
        )],
        width,
    ))
    .action(t, Look::Primary, "Save and sign in", State::save_values)
}

/// A framed line that says what MyCal waits for or what it found, with one thing to do about it.
fn state_line(
    t: &Theme,
    (mark, taken): (El, f32),
    name: &str,
    note: &str,
    action: Option<(El, f32)>,
    width: f32,
) -> El {
    let end = action.as_ref().map_or(0.0, |(_, width)| width + 12.0);
    let room = width - 28.0 - taken - 12.0 - end;
    let name = kit::cut_text(
        name,
        t.font(t.control_text, 600.0),
        t.text,
        room,
        |words, _| words,
    );
    let about = col()
        .w(room)
        .child(name)
        .child(told(note, t.font(12.5, 400.0), t.text_2, room));
    row()
        .role("status")
        .w(width)
        .px(14.0)
        .py(12.0)
        .gap(12.0)
        .items_center()
        .radius(t.r_m)
        .box_shadow(ring_inside(1.0, t.line))
        .child(mark)
        .child(about)
        .children(action.map(|(action, _)| action))
}

/// A quarter of a ring, and the rest of it: each has its own color.
static RING: Icon = Icon {
    name: "RING",
    view: 20.0,
    body: r#"<path fill="none" stroke="currentColor" stroke-width="2.5" d="M16.187 3.813A8.75 8.75 0 1 1 3.813 3.813"/>"#,
};
static RING_TOP: Icon = Icon {
    name: "RING_TOP",
    view: 20.0,
    body: r#"<path fill="none" stroke="currentColor" stroke-width="2.5" d="M3.813 3.813A8.75 8.75 0 0 1 16.187 3.813"/>"#,
};

/// A ring that turns while MyCal waits for something outside it. It stands still when motion is off.
fn ring(s: &State, t: &Theme) -> (El, f32) {
    let ring = el()
        .size(20.0, 20.0)
        .a11y_hidden()
        .child(icon(&RING, 20.0).color(t.line).absolute(0.0, 0.0))
        .child(icon(&RING_TOP, 20.0).color(t.accent).absolute(0.0, 0.0));
    let ring = if s.pace() > 0.0 {
        ring.looping(LoopSpec::rotation(0.9))
    } else {
        ring
    };
    (ring, 20.0)
}

fn waiting(s: &State, t: &Theme, width: f32) -> Shell {
    let label = "Open it again";
    let again = button(t, "flow-again", label, Look::Plain, |s, _| {
        s.tell("reopenSignIn", []);
    });
    let line = state_line(
        t,
        ring(s, t),
        "Waiting for Google…",
        "The page opened in your browser a moment ago.",
        Some((again, button_width(t, label))),
        width,
    );
    Shell::new(
        "Over to your browser",
        "Allow calendar access and read-only access to contacts and Workspace directories.",
        "Finish the sign-in in your browser",
        "This window continues by itself when Google is done.",
    )
    .back("Cancel", State::to_start)
    .with(line)
    .with(hint(
        t,
        &[
            (
                "If Google says the app is unverified, check that it is your project before you choose ",
                false,
            ),
            ("Advanced", true),
            (", then ", false),
            ("Go to MyCal", true),
            (".", false),
        ],
        width,
    ))
}

/// What to do, in order, when something has to be put right outside MyCal.
fn todo(t: &Theme, steps: [&[(&str, bool)]; 3], width: f32) -> El {
    let steps = steps.iter().enumerate().map(|(at, step)| {
        let parts: Vec<_> = step
            .iter()
            .map(|&(part, bold)| {
                let weight = if bold { 600.0 } else { 400.0 };
                (part, t.font(t.control_text, weight), t.text)
            })
            .collect();
        let number = row()
            .size(22.0, 22.0)
            .pt(css((22.0 - css(16.1)) / 2.0))
            .justify_center()
            .items_start()
            .radius(11.0)
            .fill(t.field)
            .box_shadow(ring_inside(1.0, t.line))
            .child(words(t, (at + 1).to_string(), 11.5, 600.0, t.text_2));
        row()
            .gap(10.0)
            .items_start()
            .child(number)
            .child(written(&parts, width - 32.0).0.mt(2.0))
    });
    col().gap(9.0).children(steps)
}

fn refused(t: &Theme, answer: &str, width: f32) -> Shell {
    // Google signed the user in, but without the permission for calendars.
    let shell = if answer.contains(NO_CALENDAR_ACCESS) {
        Shell::new(
            "One box was empty",
            "Google signed you in, but without your calendars.",
            "MyCal did not get your calendars",
            "Google lists what MyCal may do, each with a box. The box for Calendar was not ticked.",
        )
        .with(todo(
            t,
            [
                &[("Sign in again.", false)],
                &[
                    ("On Google’s page, tick the box for ", false),
                    ("Calendar", true),
                    (", or ", false),
                    ("Select all", true),
                    (" to include guest suggestions and rooms.", false),
                ],
                &[(
                    "No such box? Then your organization does not let apps use its calendars; ask its administrator.",
                    false,
                )],
            ],
            width,
        ))
    } else {
        Shell::new(
            "Not signed in",
            "Google sent MyCal away. The reason is on the right.",
            "Google did not let MyCal in",
            format!("The answer was “{answer}”."),
        )
        .with(todo(
            t,
            [
                &[
                    ("The most common reason: your project is in ", false),
                    ("Testing", true),
                    (", and this account is not a test user.", false),
                ],
                &[
                    ("In the Google console, open ", false),
                    ("Audience", true),
                    (". Add your address under ", false),
                    ("Test users", true),
                    (", or choose ", false),
                    ("Publish app", true),
                    (".", false),
                ],
                &[("Then sign in again.", false)],
            ],
            width,
        ))
    };
    let again = button(t, "flow-again", "Sign in again", Look::Primary, |s, _| {
        s.sign_in();
    });
    let guide = button(
        t,
        "flow-guide",
        "Open the guide",
        Look::Plain,
        State::open_guide,
    );
    shell.with(row().gap(8.0).child(again).child(guide))
}

fn link_step(s: &State, t: &Theme, step: &Step, width: f32) -> Shell {
    let Step::Link {
        link: address,
        name,
        color,
        read,
    } = step
    else {
        return Shell::new("", "", "", "");
    };
    let wrong = match read {
        Read::Wrong(message) => Some(message),
        _ => None,
    };
    let shell = match wrong {
        None => Shell::new(
            "Read-only",
            "MyCal reads the link again every 15 minutes.",
            "Paste the link",
            "An address that starts with https or webcal and ends in .ics, most of the time.",
        ),
        Some(message) => Shell::new(
            "Nothing there",
            "The address answered, but not with a calendar.",
            "That link is not a calendar",
            message.as_str(),
        ),
    };
    let input = kit::bare_field(
        t,
        LINK,
        "Link to the calendar",
        address,
        "webcal://…",
        t.control_text,
    )
    .on_edit_opt(|s: &mut State| link(s).map(|(link, _)| link))
    .on_input_change(|s: &mut State, _: &mut Tx| {
        if let Some(flow) = s.flow() {
            flow.turn += 1;
        }
        s.link_read(Read::Not);
    })
    .on_submit(State::add_link)
    .h(t.control)
    .w_full()
    .px(8.0);
    let input = kit::framed(
        t,
        kit::watched(input, LINK),
        s.has_caret(LINK),
        wrong.is_some(),
    );
    let mut shell = shell.with(input.w(width));
    if let Read::Reading = read {
        shell = shell.with(state_line(
            t,
            ring(s, t),
            "Reading the link…",
            "This takes a moment for a large calendar.",
            None,
            width,
        ));
    }
    if let Read::Found(found) = read {
        let color = color.clone().unwrap_or_else(|| FEED_COLOR.into());
        let dot = el().size(14.0, 14.0).radius(7.0).fill(parse(&color));
        let open = from_here("flow-color", move |s: &mut State, at, _, _| {
            s.pick_color_for(Painted::Link, color.clone(), at);
        });
        // It shows the pointer over it under the colors too.
        let paint = button(t, "flow-color", "Color", Look::Plain, open).modal_exempt(true);
        let line = state_line(
            t,
            (dot, 14.0),
            &name.text,
            &found_note(found),
            Some((paint, button_width(t, "Color"))),
            width,
        );
        let own = field(t, s, "flow-name", "Name in MyCal", name, "")
            .on_edit_opt(|s: &mut State| link(s).map(|(_, name)| name));
        shell = shell
            .with(line)
            .with(named(t, "Name in MyCal", own, None, width));
    }
    let note = if wrong.is_none() {
        "Anyone with this link can read the calendar, so MyCal keeps it on this Mac only."
    } else {
        "Look for “Subscribe”, “iCal” or “Export” on that page and copy the address behind it. In Google Calendar it is “Secret address in iCal format”."
    };
    let label = match read {
        Read::Wrong(_) => "Try again",
        Read::Found(_) => "Add calendar",
        Read::Not | Read::Reading => "Check the link",
    };
    let reading = matches!(read, Read::Reading);
    let add = button(t, "flow-action", label, Look::Primary, State::add_link);
    let add = if reading {
        // It keeps the focus: turned off, it would give it back to the field.
        add.aria_disabled(true)
            .hover_fill(t.accent)
            .layer_opacity(0.5)
    } else {
        kit::off(add, address.text.trim().is_empty())
    };
    Shell {
        action: Some(add),
        ..shell.with(hint(t, &[(note, false)], width))
    }
}

fn few_settings(s: &State, t: &Theme, width: f32) -> Shell {
    let settings = &s.prefs.settings;
    let days = [(1, "Monday"), (0, "Sunday"), (6, "Saturday")];
    let at = days.iter().position(|(day, _)| *day == settings.week_start);
    let taken = kit::segmented_width(t, &days, at);
    let start = kit::segmented(
        t,
        "week-start",
        "Week starts on",
        &days,
        Some(settings.week_start),
        false,
        |s, day, _| s.change_settings(|settings| settings.week_start = day),
    );
    let rows = [
        setting_rows::switch(
            t,
            width,
            "notify",
            (
                "Notify me before events",
                "macOS asks for permission when you turn it on.",
            ),
            settings.notifications,
            |s, on, _| s.change_settings(|settings| settings.notifications = on),
        ),
        setting_rows::switch(
            t,
            width,
            "at-login",
            (
                "Open at login",
                "MyCal waits in the menu bar, without a window.",
            ),
            settings.open_at_login,
            |s, on, _| s.change_settings(|settings| settings.open_at_login = on),
        ),
        setting_rows::line(t, width, "Week starts on", "", Some((start, taken))),
    ];
    Shell::new(
        "Almost there",
        "Three choices. Each one is in Settings later.",
        "A few things, while you are here",
        "Nothing here is needed. Change what you like.",
    )
    .back("Back", |s, _| s.flow_to(Step::Look))
    .with(setting_rows::group(t, width, rows))
    .action(t, Look::Primary, "Continue", State::finish_flow)
}

fn tips(t: &Theme, calendars: usize, events: usize, width: f32) -> Shell {
    let caps = |keys: &[&str]| {
        row()
            .gap(4.0)
            .children(keys.iter().map(|key| kit::key_cap(t, key)))
    };
    let sign = |sign| icon(sign, 16.0).color(t.accent);
    let card = (width - 10.0) / 2.0;
    let style = t.font(12.5, 400.0);
    let room = card - 28.0;
    let tall = |note: &str| {
        let options = rune::text::RichLayoutOptions::new();
        let lines = rune::text::measure_lines_with(note, style, Some(room), options);
        lines.len() as f32 * style.line_height
    };
    let pair = |tips: [(El, &str, &str); 2]| {
        let tallest = tall(tips[0].2).max(tall(tips[1].2));
        row().gap(10.0).children(tips.map(|(mark, name, note)| {
            // A card is as high as the one beside it. CSS gives each of its three lines a third of the rest.
            let rest = (tallest - tall(note)) / 3.0;
            col()
                .w(card)
                .px(14.0)
                .py(12.0)
                .radius(t.r_m)
                .box_shadow(ring_inside(1.0, t.line))
                .child(row().h(24.0).mb(6.0 + rest).items_center().child(mark))
                .child(words(t, name, t.control_text, 600.0, t.text).mb(2.0 + rest))
                .child(told(note, style, t.text_2, room).mb(rest))
        }))
    };
    let grid = col()
        .gap(10.0)
        .child(pair([
            (
                caps(&["⌘", "K"]),
                "The command menu",
                "Go to a date, change the view, look up a person.",
            ),
            (caps(&["T"]), "Back to today", "From anywhere."),
        ]))
        .child(pair([
            (
                sign(&icons::PENCIL),
                "Drag on the grid",
                "To make an event. Drag an event to move it.",
            ),
            (
                sign(&icons::PLUS),
                "More accounts",
                "With the plus in the sidebar, at any time.",
            ),
        ]));
    Shell::new(
        "Your week is ready",
        format!(
            "{}, {} this week.",
            counted(calendars, "calendar"),
            counted(events, "event")
        ),
        "Four things worth knowing",
        "The rest you will find on the way.",
    )
    .back("Back", |s, _| s.flow_to(Step::Settings))
    .with(grid)
    .action(t, Look::Primary, "Open my calendar", |s, _| s.dismiss())
}
