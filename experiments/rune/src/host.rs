//! MyCal Alpha around its window: the backend of MyCal Next, the menu bar, the Dock, and how it quits. As
//! `src-tauri/src/main.rs` does it for MyCal Next.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use anyhow::Context;
use futures_util::future::BoxFuture;
use mycal::backend::{Backend, Host};
use mycal::launch::Launch;
use rune::{
    App, AppHandle, ColorScheme, Label, QuitCleanup, TextSubstitutions, Titlebar, Tx,
    WindowPlacement,
};
use serde_json::{Value, json};
use tokio::runtime::{Handle, Runtime};
use tokio::task::JoinHandle;
use url::Url;

use crate::api::{Bridge, Reader};
use crate::app_menu;
use crate::prefs::Prefs;
use crate::state::{Inbox, State};
use crate::updates::{self, Updates};

/// How long the last changes may take when MyCal quits.
const LAST_CHANGES: Duration = Duration::from_secs(5);

/// How long an update may take after that. Someone can have to find an administrator for the password.
const UPDATE: Duration = Duration::from_secs(600);

/// The window and macOS, for the backend.
struct Desktop {
    window: AppHandle<State>,
    focused: Arc<AtomicBool>,
    /// What the menu bar was made with: the user's keys, and what is on.
    menu: Mutex<(Value, TextSubstitutions)>,
    updates: Arc<Updates>,
}

impl Desktop {
    fn change_menu(&self, change: impl FnOnce(&mut (Value, TextSubstitutions))) {
        let mut menu = self.menu.lock().unwrap_or_else(PoisonError::into_inner);
        change(&mut menu);
        if let Err(error) = self.window.set_menu(app_menu::items(&menu.0, menu.1)) {
            eprintln!("Menu: {error}");
        }
    }

    /// Does something with macOS, which wants it on the main thread.
    fn on_main(&self, act: impl FnOnce() + Send + 'static) {
        self.window.update_if(move |_, _| {
            act();
            false
        });
    }
}

impl Host for Desktop {
    fn version(&self) -> &'static str {
        env!("CARGO_PKG_VERSION")
    }
    fn framework(&self) -> (&'static str, &'static str) {
        ("Rune", "fe9b5cf")
    }

    fn opens_at_login(&self) -> bool {
        mycal::native::opens_at_login()
    }

    fn emit(&self, message: &Value) {
        let channel = mycal::text(message, "channel").to_owned();
        let value = message["value"].clone();
        self.window
            .update(move |s, tx| s.heard(&channel, value, tx));
    }

    fn native(&self, message: Value) {
        match mycal::text(&message, "op") {
            "theme" => self
                .window
                .set_color_scheme(match message["value"].as_str() {
                    Some("light") => ColorScheme::Light,
                    Some("dark") => ColorScheme::Dark,
                    _ => ColorScheme::System,
                }),
            "menu" => {
                self.change_menu(|(keys, _)| *keys = message["value"].clone());
            }
            // A build that is not installed must not start at login.
            "login" if cfg!(debug_assertions) => {}
            _ => self.on_main(move || mycal::native::send(&message)),
        }
    }

    fn show(&self) {
        self.window.set_dock_icon(true);
        self.window.update(|s, _| s.open());
        self.window.open();
    }

    fn focused(&self) -> bool {
        self.focused.load(Ordering::Relaxed)
    }

    fn quit(&self) {
        self.window.quit();
    }

    fn open(&self, url: &Url) -> bool {
        let schemes = ["http", "https", "mailto", "x-apple.systempreferences"];
        let opened = || Command::new("/usr/bin/open").arg(url.as_str()).status();
        schemes.contains(&url.scheme()) && opened().is_ok_and(|status| status.success())
    }

    fn updates_enabled(&self) -> bool {
        updates::ENABLED
    }

    fn update_ready(&self) -> Option<String> {
        self.updates.ready()
    }

    fn download_update(&self) -> BoxFuture<'static, anyhow::Result<Option<String>>> {
        let updates = Arc::clone(&self.updates);
        Box::pin(async move { updates.download().await })
    }

    fn restart_to_update(&self) {
        self.updates.restart_after();
    }
}

/// The backend, for the window.
pub struct Service {
    desktop: Arc<Desktop>,
    backend: Arc<Backend>,
    runtime: Handle,
    inbox: Arc<Inbox>,
    /// Deletes on their way. One can be sent as MyCal quits, when its time to be undone ends early.
    deletes: Mutex<Vec<JoinHandle<()>>>,
    /// Start in the menu bar only.
    background: bool,
}

impl Bridge for Arc<Service> {
    fn ask(&self, name: &'static str, args: Vec<Value>, reader: Reader) {
        let (backend, inbox) = (Arc::clone(&self.backend), Arc::clone(&self.inbox));
        let asked = self.runtime.spawn(async move {
            let answer = backend.dispatch(name, args, vec![]).await;
            let answer = answer.map_err(|error| {
                let failure = mycal::backend::failure(name, error);
                mycal::text(&failure["error"]["fields"], "message").to_owned()
            });
            inbox.push(reader(answer));
        });
        if name == "deleteEvent" {
            let mut deletes = self.deletes.lock().unwrap_or_else(PoisonError::into_inner);
            deletes.retain(|delete| !delete.is_finished());
            deletes.push(asked);
        }
    }
}

impl Service {
    pub fn event(&self, message: Value) {
        self.backend.event(message);
    }

    /// Once the app runs, on the main thread.
    pub fn started(&self) {
        // This also makes what answers the menu bar item and the notifications. Rune has the Dock menu.
        mycal::native::install_menus(false);
        mycal::native::start();
        if self.background || mycal::native::launched_at_login() {
            self.desktop.window.set_dock_icon(false);
        } else {
            self.desktop.show();
        }
    }

    pub fn substitutions(&self, on: TextSubstitutions) {
        self.desktop.change_menu(|(_, shown)| *shown = on);
    }

    pub fn show(&self) {
        self.desktop.show();
    }

    pub fn quit(&self) {
        self.desktop.quit();
    }

    pub fn is_visible(&self) -> bool {
        self.desktop.window.is_visible()
    }

    /// Closes the window and takes MyCal out of the Dock. The menu bar keeps it.
    pub fn to_menu_bar(&self) {
        self.desktop.window.close();
        self.desktop.window.set_dock_icon(false);
    }

    /// A link or a file that macOS opens with MyCal.
    fn receive(&self, url: Url) {
        let mut launch = Launch::default();
        launch.receive(url);
        if let Some(link) = launch.link {
            self.event(json!({ "event": "link", "value": link }));
        }
        if let Some(file) = launch.file {
            self.event(json!({ "event": "file", "value": file }));
        }
    }

    /// Sends the last changes, stops, and puts an update in place. The window hears nothing more.
    fn finish(&self) {
        self.backend.start_flushing();
        let deletes =
            std::mem::take(&mut *self.deletes.lock().unwrap_or_else(PoisonError::into_inner));
        let last = async {
            for delete in deletes {
                let _ = delete.await;
            }
            self.backend.flush_on_exit().await;
        };
        // What is left stays in the queue, for the next start.
        let _ = self
            .runtime
            .block_on(async { tokio::time::timeout(LAST_CHANGES, last).await });
        self.backend.stop();
        let binary = std::env::current_exe().unwrap_or_default();
        // A question would stop the end of the session. The next quit can ask it.
        let may_ask = !rune::session_ending();
        if let Err(message) = self.desktop.updates.install(&binary, may_ask)
            && may_ask
        {
            self.backend.problem(message);
        }
    }
}

/// The folder of MyCal Alpha's own data. Another one can be given, to measure with a copy.
fn profile() -> anyhow::Result<(PathBuf, bool)> {
    if let Some(root) = std::env::var_os("MYCAL_ALPHA_PROFILE") {
        return Ok((root.into(), false));
    }
    let home = std::env::var_os("HOME").context("There is no home folder.")?;
    let data = Path::new(&home).join("Library/Application Support");
    Ok((data.join(mycal::BUNDLE_ID), !cfg!(debug_assertions)))
}

/// Says why MyCal cannot start, and ends it.
fn refuse(error: &anyhow::Error, background: bool) -> ! {
    let message = format!("{error:#}");
    eprintln!("{message}");
    if !background {
        mycal::native::refuse(&message);
    }
    std::process::exit(1)
}

pub fn run(app: App<State>) {
    let background = std::env::args().any(|arg| arg == "--background");
    let started = start(app, background);
    let (app, runtime) = started.unwrap_or_else(|error| refuse(&error, background));
    app.run();
    // A request that waits for a server must not keep MyCal.
    runtime.shutdown_background();
}

fn start(app: App<State>, background: bool) -> anyhow::Result<(App<State>, Runtime)> {
    mycal::launch::wait_for_previous()?;
    let (root, installed) = profile()?;
    let signed_in = if installed {
        let mycal = root.with_file_name("MyCal");
        // The place of the window stays in points.
        mycal::import::once(mycal, root.clone(), false, &|_| 1.0)?
    } else {
        true
    };
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()?;
    let focused = Arc::new(AtomicBool::new(false));
    let substitutions = app_menu::substitutions([false; 3]);
    let desktop = Arc::new(Desktop {
        window: app.handle(),
        focused: Arc::clone(&focused),
        menu: Mutex::new((Value::Null, substitutions)),
        updates: Arc::new(Updates::new()?),
    });
    let host: Arc<dyn Host> = Arc::clone(&desktop) as _;
    // The benchmark has a profile whose accounts are on a server of its own.
    let testing = cfg!(feature = "measure");
    let backend = Backend::new(host, runtime.handle().clone(), root.clone(), testing)?;
    let service = Arc::new(Service {
        desktop,
        backend: Arc::new(backend),
        runtime: runtime.handle().clone(),
        inbox: Arc::default(),
        deletes: Mutex::default(),
        background,
    });
    if !signed_in {
        service
            .backend
            .problem("Not copied: a sign-in of the other MyCal");
    }
    let heard = Arc::downgrade(&service);
    mycal::native::listen(move |message| {
        let Some(service) = heard.upgrade() else {
            return;
        };
        match mycal::text(&message, "event") {
            "show" => service.show(),
            "quit" => service.quit(),
            event => {
                if event == "zone" {
                    service.desktop.window.update(State::zone_changed);
                }
                service.event(message);
            }
        }
    });
    service.backend.start(Launch::default());

    let prefs = Prefs::open(Some(root));
    let app = match prefs.place {
        Some(place) => app.window_placement(place.into()),
        None => app.maximized(true),
    };
    // Only opening the window takes the focus: MyCal can start in the menu bar. The window of the
    // benchmark comes to the front, because a covered window draws nothing.
    let app = if testing { app } else { app.open_inactive() };
    let app = app_menu::items(&Value::Null, substitutions)
        .into_iter()
        .fold(app, App::menu_item);
    rune::set_labels(|label| matches!(label, Label::Quit(_)).then(|| app_menu::QUIT.into()));
    let watched = Arc::clone(&service);
    let app = app
        .init(move || {
            let inbox = Arc::clone(&service.inbox);
            let mut state = State::new(Rc::new(Arc::clone(&service)), inbox, prefs, None);
            state.substitutions = substitutions;
            state.host = Some(service);
            state
        })
        .windowless()
        .standard_menus()
        .on_window_focus(move |change| {
            focused.store(change.focused(), Ordering::Relaxed);
            if change.focused() {
                watched.event(json!({ "event": "focus" }));
            }
        })
        .on_placement(placed)
        .on_network_change(|s, network, tx| s.network_changed(network, tx))
        .on_close(|s, _| s.close())
        .on_reopen(|s, _, _| {
            if let Some(host) = &s.host {
                host.show();
            }
            true
        })
        .on_open_url(|s, url, _| {
            if let (Some(host), Ok(url)) = (&s.host, Url::parse(url)) {
                host.receive(url);
            }
        })
        .on_open_files(open_files)
        .on_quit(quitting)
        .on_quit_cleanup(LAST_CHANGES + UPDATE, cleaning_up);
    Ok((app, runtime))
}

/// The room for the window's own bar, with the buttons where MyCal has them.
pub fn titlebar() -> Titlebar {
    Titlebar::new(crate::topbar::HEIGHT).traffic_lights(18.0, 18.0)
}

/// Of the files that are dropped on the window, the first calendar.
pub fn drop_files(s: &mut State, files: &[PathBuf], tx: &mut Tx) {
    let is_calendar = |file: &&PathBuf| {
        let ending = file.extension();
        ending.is_some_and(|ending| ending.eq_ignore_ascii_case("ics"))
    };
    open_files(
        s,
        files
            .iter()
            .find(is_calendar)
            .map(std::slice::from_ref)
            .unwrap_or_default(),
        tx,
    );
}

/// Files that macOS opens with MyCal. The backend takes only a calendar.
pub fn open_files(s: &mut State, files: &[PathBuf], _: &mut Tx) {
    for url in files.iter().flat_map(Url::from_file_path) {
        if let Some(host) = &s.host {
            host.receive(url);
        }
    }
}

fn placed(s: &mut State, place: WindowPlacement, tx: &mut Tx) -> bool {
    if s.prefs.move_window(place) {
        s.after(500, "place", |s, _| s.prefs.save(), tx);
    }
    false
}

fn quitting(s: &mut State, _: &mut Tx) {
    s.delete_now();
    s.prefs.save();
    // macOS ends the app at the end of a session, without the time to clean up.
    if let Some(host) = s.host.as_ref().filter(|_| rune::session_ending()) {
        host.finish();
    }
}

fn cleaning_up(s: &mut State, cleanup: QuitCleanup, _: &mut Tx) {
    if let Some(host) = s.host.clone() {
        std::thread::spawn(move || {
            host.finish();
            cleanup.finish();
        });
    }
}
