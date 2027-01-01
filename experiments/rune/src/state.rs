//! What the window knows, and the one way its answers come in.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use chrono::{Local, NaiveDate, NaiveDateTime, Timelike};
use chrono_tz::Tz;
use rune::{LiveRegion, Pixels, TextSubstitutions, Tx, WakeKey, Waker};
use serde::de::DeserializeOwned;

use crate::actions::Waiting;
use crate::agenda::Today;
use crate::api::{Bridge, Change};
use crate::ask::Ask;
use crate::calendars::People;
use crate::chromium::Popup;
use crate::dates;
use crate::details::Details;
use crate::form::When;
use crate::glide::{Glide, Panel};
use crate::grid::{Grid, View};
use crate::host::Service;
use crate::kit::Point;
use crate::list::OpenList;
use crate::menu::{Act, Menu};
use crate::model::{Accounts, AskedBlocks, Event, Events, Feed, SyncState, SyncStatus, Update};
use crate::more::More;
use crate::moving::Moving;
use crate::number::Numbers;
use crate::pickers::Picker;
use crate::prefs::{Animations, Appearance, Feel, Prefs, Side};
use crate::settings_view::{CommandLine, GoogleClient};
use crate::sources::Sources;
use crate::theme::Theme;
use crate::toast::Toast;
use crate::when::Spot;
use crate::{month, week, year};

/// The wake at the next full minute.
const MINUTE: WakeKey = WakeKey::new(1);

/// The years asked for ahead, counted from the one in view.
const YEARS_AHEAD: [i32; 4] = [1, -1, 2, -2];
/// How long a year is in view before more is asked for, in milliseconds.
const AHEAD_AFTER: u64 = 150;

/// Changes that wait for the next frame. Any thread can add one.
#[derive(Default)]
pub struct Inbox {
    changes: Mutex<Vec<Change>>,
    waker: Mutex<Option<Waker>>,
}

impl Inbox {
    pub fn push(&self, change: Change) {
        self.changes
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(change);
        if let Some(waker) = &*self.waker.lock().unwrap_or_else(PoisonError::into_inner) {
            waker();
        }
    }

    fn take(&self) -> Vec<Change> {
        std::mem::take(&mut *self.changes.lock().unwrap_or_else(PoisonError::into_inner))
    }
}

/// Pictures the app draws itself, kept while what they show stays the same.
#[derive(Default)]
pub struct Pictures {
    /// The sky of the sidebar or the whole window, and the one in the corner of the top bar.
    pub sky: [RefCell<Option<((NaiveDateTime, u32, bool), Pixels)>>; 2],
    /// The sky of the steps that add an account: its height, and whether the window is dark.
    pub flow: RefCell<Option<((u32, bool), Pixels)>>,
    pub hatch: RefCell<Vec<(u64, Pixels)>>,
    /// The cross in a field to search with, in a dark window and with large letters or not.
    pub cross: RefCell<Option<((bool, bool), Pixels)>>,
}

/// The picture in its place, drawn when it is not the one that is asked for.
pub fn kept<K: PartialEq>(
    place: &RefCell<Option<(K, Pixels)>>,
    asked: K,
    draw: impl FnOnce() -> Pixels,
) -> Pixels {
    let mut place = place.borrow_mut();
    let known = place.take().filter(|(of, _)| *of == asked);
    place
        .insert(known.unwrap_or_else(|| (asked, draw())))
        .1
        .clone()
}

pub struct State {
    pub bridge: Rc<dyn Bridge>,
    /// The app around the window; none for the pictures and in the tests.
    pub host: Option<Arc<Service>>,
    /// The window is open, and has asked for what it shows.
    pub started: bool,
    /// The Dock has the icon of the theme.
    pub in_dock: bool,
    /// The calendars came for the first time.
    arrived: bool,
    /// How often each list was asked for: only the last answer counts.
    lists: HashMap<&'static str, u32>,
    pub inbox: Arc<Inbox>,
    pub prefs: Prefs,
    pub sources: Sources,
    pub grid: Grid,
    pub today: Option<Today>,
    /// The dots of the years as last loaded, by their first day.
    pub years: HashMap<NaiveDate, year::YearDots>,
    loading_ahead: bool,
    /// The size of the window's content.
    pub window: (f32, f32),
    /// The size of the calendar that the scroll position is set for; none in a view that just came.
    fitted: Option<(f32, f32)>,
    pub panel: Panel,
    /// How far the days still are from their place after a step.
    pub slide: Glide,
    /// The height of the row of whole days.
    pub row: Glide,
    /// When the days come to rest after a pan.
    pub rests_at: f64,
    /// The pointer is on the dot of the line of the present time.
    pub on_now: bool,
    pub hovered_warning: Option<String>,
    /// A hidden sidebar that shows because the pointer reached the window's edge.
    pub peeking: bool,
    pub sync: SyncStatus,
    /// How many parts of a refresh are still on their way.
    pub refreshing: usize,
    /// The update that waits for a restart.
    pub update: Option<Update>,
    /// The time, moved on once a minute.
    pub now: NaiveDateTime,
    /// The time the sky shows. It moves on every five minutes.
    pub sky_at: NaiveDateTime,
    zone: Option<Tz>,
    /// A clock that stands still, for the pictures and the tests.
    pub still: bool,
    /// The month in the sidebar, once the user left the one of the calendar.
    pub month: Option<NaiveDate>,
    /// A week or month can start before the day picked in the sidebar.
    pub picked: NaiveDate,
    pub people: People,
    /// Where a dragged group or calendar would land in the sidebar: over or under this one.
    pub landing: Option<(String, bool)>,
    pub toast: Option<Toast>,
    pub menu: Option<Menu>,
    pub more: Option<More>,
    pub details: Option<Details>,
    /// The event whose details open as soon as it is drawn.
    pub wanted: Option<String>,
    /// What the window asks, the last one on top.
    pub asks: Vec<Ask>,
    /// How high each open dialog is, by its key.
    pub dialogs: Vec<(String, f32)>,
    pub list: Option<OpenList>,
    pub picker: Option<Picker>,
    /// The month or the clock of a field.
    pub popup: Option<Popup>,
    /// The field whose month or clock a press elsewhere closed, and when.
    pub popup_left: Option<(When, f64)>,
    /// The press on a sign has closed what that sign opened.
    pub popup_closed: bool,
    /// The key of the field that has the caret.
    pub focus: Option<String>,
    /// The part of a date or a time that has the keys.
    pub spot: Option<Spot>,
    pub numbers: Numbers,
    /// What the menu Edit ▸ Substitutions has on.
    pub substitutions: TextSubstitutions,
    /// The version that runs, such as "0.5.1".
    pub version: String,
    pub command_line: Option<CommandLine>,
    pub google_client: Option<GoogleClient>,
    /// The choice about automatic updates could not be kept.
    pub update_save_failed: bool,
    /// The delete that can still be undone.
    pub waiting: Option<Waiting>,
    /// What happens later, by name: a new one takes the place of the one before.
    due: Vec<(&'static str, f64, Act)>,
    pub clock: f64,
    pub copied: Option<String>,
    /// Where the calendar is scrolled to.
    pub scrolled: [f32; 2],
    /// The press that is held on the calendar, and whether the last one was a drag.
    pub moving: Option<Moving>,
    pub dragged: bool,
    /// An event that stands at a new time before its change is sent: its occurrence there, and what it was.
    pub dropped: Option<(String, Event)>,
    /// How many changes are on their way.
    pub sending: usize,
    /// The events changed while they were held as they are.
    pub behind: bool,
    pub pictures: Pictures,
    pub bench: Option<crate::bench::Bench>,
}

impl State {
    pub fn new(
        bridge: Rc<dyn Bridge>,
        inbox: Arc<Inbox>,
        prefs: Prefs,
        still: Option<NaiveDateTime>,
    ) -> Self {
        let now = still.unwrap_or_else(|| Local::now().naive_local());
        let grid = Grid::new(&prefs, now.date());
        Self {
            bridge,
            host: None,
            started: false,
            in_dock: false,
            arrived: false,
            lists: HashMap::new(),
            inbox,
            sources: Sources::new(prefs.colors.clone()),
            prefs,
            grid,
            today: None,
            years: HashMap::new(),
            loading_ahead: false,
            window: (0.0, 0.0),
            fitted: None,
            panel: Panel::default(),
            slide: Glide::default(),
            row: Glide::default(),
            rests_at: 0.0,
            on_now: false,
            hovered_warning: None,
            peeking: false,
            sync: SyncStatus {
                state: SyncState::Ok,
                ..SyncStatus::default()
            },
            refreshing: 0,
            update: None,
            now,
            sky_at: now,
            zone: dates::local_zone(),
            still: still.is_some(),
            month: None,
            picked: now.date(),
            people: People::default(),
            landing: None,
            toast: None,
            menu: None,
            more: None,
            details: None,
            wanted: None,
            asks: vec![],
            dialogs: vec![],
            list: None,
            picker: None,
            popup: None,
            popup_left: None,
            popup_closed: false,
            focus: None,
            spot: None,
            numbers: Numbers::default(),
            substitutions: TextSubstitutions::NONE,
            version: String::new(),
            command_line: None,
            google_client: None,
            update_save_failed: false,
            waiting: None,
            due: vec![],
            clock: 0.0,
            copied: None,
            scrolled: [0.0; 2],
            moving: None,
            dragged: false,
            dropped: None,
            sending: 0,
            behind: false,
            pictures: Pictures::default(),
            bench: crate::bench::Bench::from_env(),
        }
    }

    /// The window opens.
    pub fn open(&mut self) {
        if !self.started {
            self.started = true;
            self.start();
        }
    }

    /// The window closed. It opens as a new one: on today, with nothing over the calendar.
    pub fn close(&mut self) {
        self.delete_now();
        let gone = Prefs::from_values(serde_json::Map::new());
        let mut prefs = std::mem::replace(&mut self.prefs, gone);
        prefs.save();
        let (bridge, inbox) = (Rc::clone(&self.bridge), Arc::clone(&self.inbox));
        let clock = Some(self.now).filter(|_| self.still);
        *self = Self {
            host: self.host.take(),
            window: self.window,
            panel: self.panel,
            clock: self.clock,
            substitutions: self.substitutions,
            ..Self::new(bridge, inbox, prefs, clock)
        };
    }

    /// Asks for everything the window shows.
    fn start(&mut self) {
        self.tell_settings(None);
        self.check_sun_place();
        self.ask("appVersion", [], |s, version, _| {
            s.version = version.unwrap_or_default();
        });
        // The calendars as they were at the last start, until the accounts answer.
        self.ask(
            "listAccounts",
            [true.into()],
            |s, kept: Result<Accounts, String>, _| {
                let kept = kept.ok().filter(|kept| {
                    let mut accounts = kept.accounts.iter();
                    accounts.any(|account| !account.calendars.is_empty())
                });
                if kept.is_some() && s.sources.accounts.is_none() {
                    s.sources.accounts = kept;
                    s.arrange();
                }
                s.load_accounts();
            },
        );
        self.load_feeds();
        self.ask(
            "syncStatus",
            [],
            |s, status: Result<SyncStatus, String>, _| {
                if let Ok(status) = status {
                    s.sync = status;
                }
            },
        );
        self.load_update();
        self.ask_or_tell("heldBlocks", [], |s, held: AskedBlocks, _| {
            s.ask_about_held_blocks(held);
        });
        self.load_events();
    }

    /// Asks for a list again. One that fails is asked for up to three times more, 1, 2 and 4 seconds apart.
    /// `then` gets nothing when it was asked for once more in the meantime: that answer is newer.
    fn ask_list<T: DeserializeOwned + Send + 'static>(
        &mut self,
        name: &'static str,
        tries: u64,
        then: fn(&mut Self, Option<Result<T, String>>, &mut Tx),
    ) {
        let asked = self.lists.entry(name).or_default();
        *asked += 1;
        let this = *asked;
        self.ask(name, [], move |s, list: Result<T, String>, tx| {
            if s.lists.get(name) != Some(&this) {
                then(s, None, tx);
            } else if list.is_err() && tries < 3 {
                let again = move |s: &mut Self, _: &mut Tx| s.ask_list(name, tries + 1, then);
                s.after(1000 << tries, name, again, tx);
            } else {
                then(s, Some(list), tx);
            }
        });
    }

    pub fn load_accounts(&mut self) {
        self.ask_list("listAccounts", 0, |s, accounts, tx| {
            if let Some(Err(message)) = accounts.map(|accounts| s.take_accounts(accounts, tx)) {
                s.toast(message, tx);
            }
        });
    }

    pub fn load_feeds(&mut self) {
        self.ask_list("listFeeds", 0, |s, feeds, tx| {
            if let Some(Err(message)) = feeds.map(|feeds| s.take_feeds(feeds, tx)) {
                s.toast(message, tx);
            }
        });
    }

    pub fn take_accounts(
        &mut self,
        accounts: Result<Accounts, String>,
        tx: &mut Tx,
    ) -> Result<(), String> {
        self.sources.accounts = Some(accounts?);
        self.listed(tx);
        Ok(())
    }

    pub fn take_feeds(
        &mut self,
        feeds: Result<Vec<Feed>, String>,
        tx: &mut Tx,
    ) -> Result<(), String> {
        self.sources.feeds = Some(feeds?);
        self.listed(tx);
        Ok(())
    }

    /// The calendars came. The first events are asked for at the start, together with them.
    fn listed(&mut self, tx: &mut Tx) {
        self.arrange();
        if self.grid.loaded.is_some() {
            self.load_events();
        }
        if self.sources.accounts.is_none() || self.sources.feeds.is_none() || self.arrived {
            return;
        }
        self.arrived = true;
        // The calendars that a file can go to are known now.
        self.take_import_file();
        self.show_asked_event();
        self.welcome(tx);
    }

    /// The first start welcomes a new user, once. Closing MyCal with the welcome open is also a "not now".
    fn welcome(&mut self, tx: &mut Tx) {
        if self.prefs.welcomed {
            return;
        }
        self.prefs.welcomed = true;
        self.prefs.save();
        if self.sources.all.is_empty() {
            self.open_flow(true);
            // No pointer opened it, so it shows where the focus is.
            tx.focus_when_shown("way-google", true);
            self.tell("requestMacContacts", []);
        }
    }

    /// The lists, their order or a color changed.
    pub fn arrange(&mut self) {
        self.sources.arrange(&self.prefs.order);
        if let Some(colors) = self.sources.colors() {
            self.prefs.colors = colors;
            self.prefs.save();
            self.tell_calendars();
        }
        self.redraw();
    }

    /// Works out what the calendar draws, after a change of events, calendars, settings or the time.
    pub fn redraw(&mut self) {
        self.grid.arrange(&self.prefs, &self.sources, self.now);
        if let Some(today) = self.today.as_mut().and_then(|today| today.grid.as_mut()) {
            today.arrange(&self.prefs, &self.sources, self.now);
        }
        self.check_today();
    }

    pub fn load_events(&mut self) {
        let (first, after) = self.grid.range();
        self.grid.loading = Some((first, after));
        let args = [first, after].map(|day| dates::wire(dates::midnight(day)).into());
        self.ask(
            "events",
            args,
            move |s, events: Result<Events, String>, tx| {
                if s.grid.loading != Some((first, after)) {
                    return;
                }
                if s.held() {
                    s.behind = true;
                    return;
                }
                match events {
                    Ok(events) => {
                        if s.grid.view == View::Year && s.grid.in_view() == (first, after) {
                            s.years.insert(first, year::kept(&events.events, first, after));
                            s.after(AHEAD_AFTER, "years ahead", |s, _| s.load_ahead(), tx);
                        }
                        s.sources.event_errors = events.errors;
                        s.grid.events = events.events;
                        s.grid.loaded = Some((first, after));
                        s.load_today();
                        s.hide_deleted();
                        s.redraw();
                    }
                    Err(message) => s.toast(message, tx),
                }
            },
        );
    }

    /// Asks for the years around the one in view, one at a time and always the nearest first, so that a
    /// step to them has its dots at once.
    fn load_ahead(&mut self) {
        if self.loading_ahead || self.grid.view != View::Year {
            return;
        }
        let now = self.grid.in_view().0;
        let mut around = YEARS_AHEAD
            .map(|step| dates::add_months(now, 12 * step))
            .into_iter();
        let Some(first) = around.find(|first| !self.years.contains_key(first)) else {
            return;
        };
        self.loading_ahead = true;
        let after = dates::add_months(first, 12);
        let args = [first, after].map(|day| dates::wire(dates::midnight(day)).into());
        self.ask(
            "events",
            args,
            move |s, events: Result<Events, String>, _| {
                s.loading_ahead = false;
                if let Ok(events) = events {
                    s.years.insert(first, year::kept(&events.events, first, after));
                    s.load_ahead();
                }
            },
        );
    }

    /// Asks the accounts again. A refresh while one runs adds nothing.
    pub fn refresh(&mut self, tx: &mut Tx) {
        if self.refreshing > 0 {
            return;
        }
        self.refreshing = 4;
        self.ask(
            "refresh",
            [],
            |s, _: Result<serde_json::Value, String>, _| s.refreshed(),
        );
        self.ask_list("listAccounts", 0, |s, accounts, tx| {
            accounts.map(|accounts| s.take_accounts(accounts, tx));
            s.refreshed();
        });
        self.ask_list("listFeeds", 0, |s, feeds, tx| {
            feeds.map(|feeds| s.take_feeds(feeds, tx));
            s.refreshed();
        });
        // Shorter than this, the turning icon would not be seen.
        self.after(600, "refresh", |s, _| s.refreshed(), tx);
    }

    fn refreshed(&mut self) {
        self.refreshing -= 1;
        if self.refreshing == 0 {
            self.load_events();
        }
    }

    /// Does something after a while.
    pub fn after(
        &mut self,
        ms: u64,
        name: &'static str,
        act: impl Fn(&mut Self, &mut Tx) + 'static,
        tx: &mut Tx,
    ) {
        let wait = Duration::from_millis(ms);
        self.due.retain(|(other, ..)| *other != name);
        self.due
            .push((name, self.clock + wait.as_secs_f64(), Rc::new(act)));
        tx.wake_after(wait);
    }

    /// Does what is due now.
    fn catch_up(&mut self, clock: f64, tx: &mut Tx) -> bool {
        self.clock = clock;
        let due: Vec<_> = self
            .due
            .extract_if(.., |(_, at, _)| *at <= clock + 0.002)
            .collect();
        for (_, _, act) in &due {
            act(self, tx);
        }
        !due.is_empty()
    }

    /// Takes an event that waits to be deleted from the screen.
    pub fn hide_deleted(&mut self) {
        if let Some(waiting) = &self.waiting {
            let today = self.today.as_mut().and_then(|today| today.grid.as_mut());
            for grid in [Some(&mut self.grid), today].into_iter().flatten() {
                grid.events.retain(|event| !waiting.hides(event));
            }
            self.redraw();
        }
    }

    /// Puts a text on the clipboard. What copies it says so for a moment.
    pub fn copy(&mut self, text: String, tx: &mut Tx) {
        self.tell("copyText", [text.as_str().into()]);
        self.say_copied(text, tx);
    }

    pub fn say_copied(&mut self, text: String, tx: &mut Tx) {
        self.copied = Some(text);
        tx.announce("Copied", LiveRegion::Polite);
        self.after(1500, "copied", |s, _| s.copied = None, tx);
    }

    pub fn has_caret(&self, field: &str) -> bool {
        self.focus.as_deref() == Some(field)
    }

    pub fn dark(&self, system: bool) -> bool {
        match self.prefs.settings.appearance {
            Appearance::System => system,
            Appearance::Light => false,
            Appearance::Dark => true,
        }
    }

    pub fn theme(&self, dark: bool) -> Theme {
        let mut theme = Theme::new(self.prefs.settings.theme, dark);
        theme.pace = self.pace();
        theme.caret = self.still.then_some(rune::Color::TRANSPARENT);
        theme.substitutions = self.substitutions;
        theme
    }

    /// How long a movement takes, as a share of the theme's own time.
    pub fn pace(&self) -> f32 {
        match (
            self.prefs.settings.animations,
            self.prefs.settings.animation_feel,
        ) {
            (Animations::Off, _) => 0.0,
            (_, Feel::Snappy) => 0.55,
            (_, Feel::Natural) => 1.0,
        }
    }

    pub fn right(&self) -> bool {
        self.prefs.settings.sidebar_side == Side::Right
    }

    /// A narrow window has a short month, no week number, and only this Mac's hours.
    pub fn narrow(&self) -> bool {
        self.window.0 <= 720.0
    }

    /// The user put the sidebar away, or there is no room for it.
    pub fn sidebar_hidden(&self) -> bool {
        self.prefs.settings.sidebar_hidden || self.narrow()
    }

    /// The button that brings the sidebar back stands over the calendar. While the sidebar shows at the
    /// window's edge, the button is in it.
    pub fn toggle_in_bar(&self) -> bool {
        self.sidebar_hidden() && !self.peeking && !self.narrow()
    }

    /// Without a sidebar, what is next stands over the calendar.
    pub fn next_in_bar(&self) -> bool {
        self.sidebar_hidden()
            && self.prefs.settings.show_up_next
            && crate::agenda::next(self).is_some()
    }

    /// Where the part of the window next to the sidebar is. A card stands in from the window's edges, and
    /// joins the sidebar where the sidebar is.
    pub fn main_place(&self) -> [f32; 4] {
        let (inset, side) = (self.theme(false).main_inset, self.panel.taken.now);
        let joined = side + inset * (1.0 - side / crate::sidebar::WIDTH);
        [
            if self.right() { inset } else { joined },
            inset,
            self.window.0 - inset - joined,
            self.window.1 - 2.0 * inset,
        ]
    }

    /// The size of the calendar.
    pub fn calendar_size(&self) -> (f32, f32) {
        let [_, _, width, height] = self.main_place();
        (
            width,
            height
                - crate::topbar::HEIGHT
                - self.panel.next.now
                - crate::banner::height(self, width),
        )
    }

    /// Where the calendar is in the window.
    pub fn calendar_place(&self) -> [f32; 4] {
        let (width, height) = self.calendar_size();
        let [left, top, _, whole] = self.main_place();
        [left, top + whole - height, width, height]
    }

    /// Puts the first day in view at the left edge, at half past seven at first. The days have another
    /// width when the window or the sidebar has.
    pub fn fit(&mut self, tx: &mut Tx) {
        let hours = self.grid.view.has_hours();
        // The hours keep their height.
        let (width, height) = self.calendar_size();
        let size = (width, if hours { 0.0 } else { height });
        if self.window.0 == 0.0 || self.fitted == Some(size) {
            return;
        }
        if hours && self.fitted.is_none() {
            self.place_row();
            let measures = week::Measures::of(self);
            tx.scroll_to_instant(
                week::KEY,
                measures.scroll_to(self.grid.shown),
                7.5 * measures.hour + 1.0,
            );
        } else {
            self.scroll_back(tx);
        }
        self.fitted = Some(size);
        tx.instant();
    }

    /// Brings the scroll position to the first column in view.
    pub fn scroll_back(&self, tx: &mut Tx) {
        match self.grid.view {
            View::Month => tx.scroll_to_instant(
                month::KEY,
                0.0,
                month::Measures::of(self).scroll_to(self.grid.shown) + self.grid.offset,
            ),
            View::Year => tx.scroll_to_instant(
                year::KEY,
                0.0,
                year::Measures::of(self).top + self.grid.offset,
            ),
            _ => tx.scroll_to_x(
                week::KEY,
                week::Measures::of(self).scroll_to(self.grid.shown),
            ),
        }
    }

    /// The days have other places: the calendar goes back to the first one in view.
    pub fn unfit(&mut self) {
        // No calendar has this size. Without one, it would start at the first working hour again.
        self.fitted = self.fitted.map(|_| (0.0, 0.0));
    }

    pub fn show_only(&mut self, id: &str) {
        self.prefs.hidden = self
            .sources
            .all
            .iter()
            .filter(|choice| choice.id != id)
            .map(|choice| choice.id.clone())
            .collect();
        self.hidden_changed();
    }

    pub fn toggle_calendar(&mut self, id: &str) {
        if !self.prefs.hidden.remove(id) {
            self.prefs.hidden.insert(id.to_owned());
        }
        self.hidden_changed();
    }

    /// Shows a day: in its week, month or year, or from it on in the views of a few days.
    pub fn go_to(&mut self, day: NaiveDate, tx: &mut Tx) {
        self.month = None;
        self.picked = day;
        self.grid.place(&self.prefs.settings, day);
        if self.grid.view == View::Year {
            self.grid.offset = year::Measures::of(self).offset_of(day);
        }
        self.settle(tx);
    }

    /// Changes the view. Today stays in it, or else the day, the month or the year that showed first.
    pub fn show_view(&mut self, view: View, tx: &mut Tx) {
        let (first, after) = self.grid.in_view();
        let today = self.now.date();
        let day = if today >= first && today < after {
            today
        } else {
            self.grid.focus()
        };
        self.open_view(view, day, tx);
    }

    pub fn open_view(&mut self, view: View, day: NaiveDate, tx: &mut Tx) {
        if view != self.grid.view {
            self.grid.view = view;
            self.prefs.view = Some(view.wire().into());
            self.prefs.save();
            self.fitted = None;
        }
        self.go_to(day, tx);
    }

    pub fn go_today(&mut self, tx: &mut Tx) {
        self.go_to(self.now.date(), tx);
    }

    /// Moves on by a month, a year, or as many days as are in view. These count in columns: a hidden
    /// weekend is no step.
    pub fn go_by(&mut self, steps: i32, tx: &mut Tx) {
        let months = match self.grid.view {
            View::Month => 1,
            View::Year => 12,
            _ => 0,
        };
        if months > 0 {
            self.go_to(dates::add_months(self.grid.focus(), steps * months), tx);
            return;
        }
        let to = self.grid.shown + steps * self.grid.visible;
        self.month = None;
        self.grid.scrolled_to(to);
        self.settle(tx);
        // The days travel in the direction of time. The new ones are in place already, and start to the side.
        let far = (steps * self.grid.visible) as f32 * week::Measures::of(self).day;
        self.slide = Glide::home(far, tx.clock());
    }

    /// Brings the scroll position to the first day in view, and asks for its events.
    pub fn settle(&mut self, tx: &mut Tx) {
        self.slide = Glide::default();
        self.grid.recount();
        self.grid.center();
        if self.fitted.is_none() {
            self.fit(tx);
        } else {
            self.scroll_back(tx);
        }
        if !self.grid.needs_events() {
            return;
        }
        if self.grid.view == View::Year && self.years.contains_key(&self.grid.in_view().0) {
            // Its dots are there. The year is still asked for, but not when the next step comes at once.
            let load = |s: &mut Self, _: &mut Tx| {
                if s.grid.needs_events() {
                    s.load_events();
                }
            };
            self.after(AHEAD_AFTER, "year", load, tx);
        } else {
            self.load_events();
        }
    }

    /// The event of this occurrence, as it is now.
    pub fn event(&self, occurrence: &str) -> Option<&Event> {
        let today = self.today.iter().filter_map(|today| today.grid.as_ref());
        let mut events = std::iter::once(&self.grid)
            .chain(today)
            .flat_map(|grid| &grid.events);
        events.find(|event| event.occurrence() == occurrence)
    }

    /// A click on an event that is drawn at this place.
    pub fn press_event(&mut self, occurrence: &str, at: [f32; 4], point: Point) {
        let Some(event) = self.event(occurrence) else {
            return;
        };
        if event.working_location.is_some() {
            let rows = Self::place_menu(event);
            self.open_menu_here(rows, point.unwrap_or((at[0], at[1] + at[3])));
        } else {
            self.open_details(event.clone(), at, event.editable);
        }
    }

    /// Whether MyCal can hold the time of this event on another calendar.
    pub fn can_block(&self, event: &Event) -> bool {
        event.block_of.is_none()
            && self
                .sources
                .writable()
                .any(|choice| choice.id != event.source_id)
    }

    /// macOS has changed the time zone. The view stays where it is, or on today if that was in it.
    pub fn zone_changed(&mut self, tx: &mut Tx) {
        // chrono looks for another zone once a second at most.
        self.after(1100, "zone", Self::take_zone, tx);
    }

    fn take_zone(&mut self, tx: &mut Tx) {
        let zone = dates::local_zone();
        let Some(from) = std::mem::replace(&mut self.zone, zone).filter(|from| Some(*from) != zone)
        else {
            return;
        };
        let (first, after) = self.grid.in_view();
        let on_today = (first..after).contains(&self.now.date());
        self.now = Local::now().naive_local();
        self.sky_at = self.now;
        let use_24_hour = self.prefs.settings.use_24_hour;
        for ask in &mut self.asks {
            if let Ask::Event(draft) = ask {
                draft.leave_zone(from, use_24_hour);
            }
        }
        // Their events can be on other days in this zone.
        self.years.clear();
        if on_today {
            self.go_today(tx);
        }
        self.redraw();
        self.load_events();
    }

    /// Takes in what came from other threads, and the time. True when the window has to be drawn again.
    pub fn poll(&mut self, tx: &mut Tx) -> bool {
        let changes = self.inbox.take();
        let mut changed = !changes.is_empty();
        if changed {
            // A dialog that waited for an answer comes in as any other.
            tx.animated();
        }
        for change in changes {
            change(self, tx);
        }
        if !self.still && self.started {
            let now = Local::now().naive_local();
            if (now.date(), now.hour(), now.minute())
                != (self.now.date(), self.now.hour(), self.now.minute())
            {
                self.now = now;
                if (now - self.sky_at).num_minutes().abs() >= 5 {
                    self.sky_at = now;
                }
                self.redraw();
                changed = true;
                // Changes made elsewhere come with it.
                if self.host.as_ref().is_some_and(|host| host.is_visible()) {
                    self.load_events();
                }
            }
            let left = 60 - u64::from(now.second() % 60);
            tx.wake_after_key(MINUTE, Duration::from_secs(left));
        }
        changed |= self.rest(tx) | self.glide(tx) | self.move_popup(tx);
        self.fit(tx);
        changed
    }
}

pub fn setup(s: &mut State, waker: Waker) {
    *s.inbox.waker.lock().unwrap_or_else(PoisonError::into_inner) = Some(waker);
    match s.host.clone() {
        Some(host) => host.started(),
        None => s.open(),
    }
}

pub fn poll(s: &mut State, now: f64, tx: &mut Tx) -> bool {
    let changed = s.catch_up(now, tx) | s.poll(tx);
    crate::bench::poll(s, now, tx) || changed
}
