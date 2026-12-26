mod menu;
#[cfg(debug_assertions)]
mod playwright;
mod updates;

use anyhow::Context;
use dispatch2::DispatchQueue;
use futures_util::future::BoxFuture;
use mycal::{
    backend::{Backend, Host},
    import::{Bounds, ElectronKey, Import},
    launch::Launch,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    ffi::{c_char, c_void, CString},
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex, OnceLock,
    },
};
use tauri::{
    webview::NewWindowResponse, window::Color, AppHandle, Emitter, Manager, RunEvent, State, Theme,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_window_state::{AppHandleExt, StateFlags, WindowExt, DEFAULT_FILENAME};

extern "C" {
    fn calendar_full_frame_rate(webview: *mut c_void);
    fn calendar_use_region() -> *mut c_char;
}

type Answer = Result<Value, String>;

type Starting = Mutex<Option<Launch>>;

fn request_window(app: &AppHandle, url: Option<tauri::Url>) {
    let mut request = Launch::default();
    {
        let state = app.state::<Starting>();
        let mut pending = state.lock().unwrap();
        let launch = pending.as_mut().unwrap_or(&mut request);
        match url {
            Some(url) => launch.receive(url),
            None => launch.reopen = true,
        }
        if pending.is_some() {
            return;
        }
    }
    if request.reopen {
        show(app);
    } else if let Some(link) = request.link {
        app.state::<Service>()
            .send(app, json!({"event":"link","value":link}));
    } else if let Some(file) = request.file {
        app.state::<Service>()
            .send(app, json!({"event":"file","value":file}));
    }
}

struct Service {
    backend: Arc<Backend>,
    geometry_revision: AtomicU64,
    exiting: AtomicBool,
    testing: bool,
    playwright: bool,
}

impl Service {
    fn send(&self, app: &AppHandle, message: Value) {
        match mycal::text(&message, "event") {
            "quit" => {
                if self.backend.start_flushing() {
                    if (!self.playwright && app.get_webview_window("main").is_none())
                        || emit(app, &json!({"channel":"app:quit"})).is_err()
                    {
                        event(app, "flushed");
                    }
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                        finish(&handle);
                    });
                }
            }
            "flushed" if self.backend.flushing() => {
                let backend = self.backend.clone();
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    backend.flush_on_exit().await;
                    finish(&handle);
                });
            }
            _ => self.backend.event(message),
        }
    }
}

struct Desktop(AppHandle);

impl Host for Desktop {
    fn framework(&self) -> (&'static str, &'static str) {
        ("Tauri", tauri::VERSION)
    }
    fn opens_at_login(&self) -> bool {
        mycal::native::opens_at_login()
    }
    fn emit(&self, message: &Value) {
        let _ = emit(&self.0, message);
    }
    fn native(&self, message: Value) {
        native(&self.0, message)
    }
    fn show(&self) {
        show(&self.0)
    }
    fn focused(&self) -> bool {
        self.0
            .get_webview_window("main")
            .is_some_and(|win| win.is_focused().unwrap_or(false))
    }
    fn quit(&self) {
        event(&self.0, "quit")
    }
    fn open(&self, url: &tauri::Url) -> bool {
        external(&self.0, url, true)
    }
    fn updates_enabled(&self) -> bool {
        updates::enabled(&self.0)
    }
    fn update_ready(&self) -> Option<String> {
        updates::version(&self.0)
    }
    fn download_update(&self) -> BoxFuture<'static, anyhow::Result<Option<String>>> {
        let app = self.0.clone();
        Box::pin(async move { updates::download(&app).await })
    }
    fn restart_to_update(&self) {
        updates::restart(&self.0)
    }
}

fn event(app: &AppHandle, name: &str) {
    if let Some(service) = app.try_state::<Service>() {
        service.send(app, json!({"event":name}));
    }
}

// The renderer can only request schema-checked calendar operations. In particular it cannot
// post a native reply, invoke a Keychain operation or submit a file path for import.
#[tauri::command]
async fn calendar(
    service: State<'_, Service>,
    name: String,
    args: Vec<Value>,
    missing: Vec<usize>,
) -> Answer {
    let result = service.backend.dispatch(&name, args, missing).await;
    Ok(match result {
        Ok(value) => {
            let mut answer = json!({"ok":true});
            // json! would copy each event of the view.
            answer["value"] = value;
            answer
        }
        Err(error) => mycal::backend::failure(&name, error),
    })
}

#[tauri::command]
fn flushed(window: tauri::WebviewWindow) {
    // Stop reads before disposing the database. Destroyed acknowledges the flush.
    if window.state::<Service>().backend.flushing() && window.close().is_err() {
        event(window.app_handle(), "flushed");
    }
}

fn safe_external(url: &tauri::Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "mailto")
}

fn external(app: &AppHandle, url: &tauri::Url, settings: bool) -> bool {
    if app.state::<Service>().testing
        || !(safe_external(url) || (settings && url.scheme() == "x-apple.systempreferences"))
    {
        return false;
    }
    let opened = Command::new("/usr/bin/open")
        .arg(url.as_str())
        .status()
        .is_ok_and(|status| status.success());
    if !opened {
        app.state::<Service>().backend.problem("Not opened: a link");
    }
    opened
}

// The plugin tracks normal bounds across maximization in physical pixels,
// including the .window-state.json produced by a one-time profile copy.
#[derive(serde::Deserialize)]
struct SavedWindow {
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    prev_x: i32,
    prev_y: i32,
    maximized: bool,
    #[serde(rename = "visible")]
    _visible: bool,
    #[serde(rename = "decorated")]
    _decorated: bool,
    #[serde(rename = "fullscreen")]
    _fullscreen: bool,
}

impl SavedWindow {
    fn load(file: &std::path::Path) -> anyhow::Result<Option<Self>> {
        let bytes = match std::fs::read(file) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            result => result?,
        };
        let mut states: HashMap<String, Self> = serde_json::from_slice(&bytes)?;
        let state = states.remove("main");
        if let Some(state) = &state {
            // Reject corrupt dimensions before the plugin applies them to AppKit.
            anyhow::ensure!(
                (1..=65536).contains(&state.width) && (1..=65536).contains(&state.height),
                "Invalid window size"
            );
        }
        Ok(state)
    }

    fn visible(
        &self,
        area: tauri::PhysicalPosition<i32>,
        size: tauri::PhysicalSize<u32>,
        scale: f64,
    ) -> bool {
        let (x, y) = if self.maximized {
            (self.prev_x, self.prev_y)
        } else {
            (self.x, self.y)
        };
        let enough = |a: i32, width: u32, b: i32, span: u32| {
            let end = (i64::from(a) + i64::from(width)).min(i64::from(b) + i64::from(span));
            (end - i64::from(a.max(b))) as f64 >= 100.0 * scale
        };
        enough(x, self.width, area.x, size.width) && enough(y, self.height, area.y, size.height)
    }
}

fn restore_window(win: &tauri::WebviewWindow, testing: bool) -> tauri::Result<()> {
    let file = win.path().app_config_dir()?.join(DEFAULT_FILENAME);
    let saved = match SavedWindow::load(&file) {
        // A background-only run can leave an empty map. Initialize the
        // plugin's normal bounds before maximizing the first window.
        Ok(None) => {
            win.restore_state(geometry_flags())?;
            None
        }
        Ok(saved) => saved,
        Err(_) => {
            win.state::<Service>()
                .backend
                .problem("Not read: the window size");
            None
        }
    };
    if let Some(state) = &saved {
        let visible = win.available_monitors()?.iter().any(|monitor| {
            let area = monitor.work_area();
            state.visible(area.position, area.size, monitor.scale_factor())
        });
        if visible {
            win.restore_state(StateFlags::SIZE | StateFlags::POSITION)?;
        } else {
            win.restore_state(StateFlags::SIZE)?;
            win.center()?;
        }
    }
    if !testing && saved.is_none_or(|state| state.maximized) {
        win.maximize()?;
    }
    Ok(())
}

fn geometry_flags() -> StateFlags {
    StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED
}

// The plugin normally saves only on process exit. A window may be closed for
// days before then. Serialize saves with close and reopen on the main queue.
fn save_geometry(app: &AppHandle, closing: bool) {
    let revision = app
        .state::<Service>()
        .geometry_revision
        .fetch_add(1, Ordering::Relaxed)
        + 1;
    let app = app.clone();
    let save = move || {
        let service = app.state::<Service>();
        if service.geometry_revision.load(Ordering::Relaxed) == revision
            && app.save_window_state(geometry_flags()).is_err()
        {
            service.backend.problem("Not saved: the window size");
        }
    };
    if closing {
        save();
    } else {
        let when = std::time::Duration::from_millis(500).try_into().unwrap();
        let _ = DispatchQueue::main().after(when, save);
    }
}

/// The first language of macOS, without the region that `calendar_use_region` adds for WebKit.
struct Language(String);

fn open_window(app: &AppHandle) -> tauri::Result<()> {
    let testing = app.state::<Service>().testing;
    let win = match app.get_webview_window("main") {
        Some(win) => win,
        None => {
            let links = app.clone();
            let navigation = app.clone();
            let mut builder = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?;
            builder = builder.initialization_script(format!(
                "window.calendarLanguage = {}",
                json!(app.state::<Language>().0)
            ));
            let preferences = app.path().app_data_dir()?.join("window-import.json");
            if preferences.exists() {
                let values: HashMap<String, String> =
                    serde_json::from_slice(&std::fs::read(preferences)?)?;
                let entries = serde_json::to_string(&values.into_iter().collect::<Vec<_>>())?;
                builder = builder.initialization_script(format!(
                    "if (location.protocol === 'tauri:' && location.hostname === 'localhost' && !localStorage.getItem('profile-transferred')) {{
                        for (const [k,v] of {entries}) localStorage.setItem(k,v);
                        localStorage.setItem('profile-transferred','yes');
                    }}"
                ));
            }
            #[cfg(debug_assertions)]
            let builder = if testing {
                builder
                    .initialization_script("window.mycalTest = true")
                    .background_throttling(
                        tauri::utils::config::BackgroundThrottlingPolicy::Disabled,
                    )
            } else {
                builder
            };
            #[cfg(debug_assertions)]
            let builder = match probe() {
                Some(script) => builder.initialization_script(std::fs::read_to_string(script)?),
                None => builder,
            };
            let win = builder
                .incognito(testing)
                .on_new_window(move |url, _| {
                    external(&links, &url, false);
                    NewWindowResponse::Deny
                })
                .on_navigation(move |url| {
                    if url.scheme() == "tauri"
                        && url.host_str() == Some("localhost")
                        && matches!(url.path(), "/" | "/index.html")
                    {
                        return true;
                    }
                    external(&navigation, url, false);
                    false
                })
                .build()?;
            win.with_webview(|webview| unsafe { calendar_full_frame_rate(webview.inner()) })?;
            // Matches the page background so there is no white flash in dark mode.
            win.set_background_color(Some(if win.theme()? == Theme::Dark {
                Color(0x19, 0x19, 0x19, 0xff)
            } else {
                Color(0xff, 0xff, 0xff, 0xff)
            }))?;
            if restore_window(&win, testing).is_err() {
                app.state::<Service>()
                    .backend
                    .problem("Not restored: the window size");
            }
            win
        }
    };
    if !testing {
        if app.set_dock_visibility(true).is_err() {
            app.state::<Service>()
                .backend
                .problem("Not shown: the Dock icon");
        }
        if win.is_minimized()? {
            win.unminimize()?;
        }
        win.show()?;
        win.set_focus()?;
    }
    #[cfg(debug_assertions)]
    if probe().is_some() {
        // WebKit pauses a covered window, and a window that takes no focus opens behind the active app.
        win.set_always_on_top(true)?;
        win.show()?;
    }
    Ok(())
}

/// The script of scripts/measure, which times what the window shows.
#[cfg(debug_assertions)]
fn probe() -> Option<std::ffi::OsString> {
    std::env::var_os("MYCAL_E2E_PROBE")
}

fn show(app: &AppHandle) {
    // The private pipe already has a window. A native one would consume the same link.
    #[cfg(debug_assertions)]
    if app.state::<Service>().playwright {
        return;
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Err(error) = open_window(&handle) {
            eprintln!("Window: {error}");
        }
    });
}

fn background(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.close();
    }
    if !app.state::<Service>().testing {
        let _ = app.set_dock_visibility(false);
    }
}

fn finish(app: &AppHandle) {
    let service = app.state::<Service>();
    if service.exiting.swap(true, Ordering::SeqCst) {
        return;
    }
    service.backend.stop();
    updates::install(app);
    let handle = app.clone();
    if app
        .run_on_main_thread(move || {
            if !mycal::native::finish_termination() {
                handle.exit(0);
            }
        })
        .is_err()
    {
        app.exit(0);
    }
}

fn emit(app: &AppHandle, payload: &Value) -> tauri::Result<()> {
    #[cfg(debug_assertions)]
    if app.state::<Service>().playwright {
        println!("{}", json!({"event":payload}));
        return Ok(());
    }
    app.emit_to("main", "calendar", payload)
}

fn native(app: &AppHandle, message: Value) {
    let service = app.state::<Service>();
    let id = &message["id"];
    let value = &message["value"];
    let text = value.as_str().unwrap_or_default();
    let op = message["op"].as_str().unwrap_or_default();
    match op {
        #[cfg(debug_assertions)]
        "ready" if service.testing && std::env::args().any(|arg| arg == "--background") => {
            println!("MYCAL_TEST background");
        }
        "theme" => {
            app.set_theme(match text {
                "light" => Some(Theme::Light),
                "dark" => Some(Theme::Dark),
                _ => None,
            });
        }
        "menu" => {
            if let Err(error) = menu::install(app, value) {
                eprintln!("Menu: {error}");
            }
        }
        #[cfg(debug_assertions)]
        "choose" if service.playwright => {
            let path = app.path().app_data_dir().unwrap().join("picked.ics");
            service.send(app, json!({"event":"reply","id":id,"value":path}));
        }
        "login" if cfg!(debug_assertions) => (),
        "copy" | "choose" | "notification" | "tray" | "dock" | "login" | "locate" | "places"
        | "update"
            if !service.testing =>
        {
            let _ = app.run_on_main_thread(move || mycal::native::send(&message));
        }
        _ if id.is_number() => service.send(
            app,
            json!({"event":"reply", "id":id, "error":"Native action unavailable"}),
        ),
        _ => {}
    }
}

fn refuse(message: &str, background: bool) -> ! {
    eprintln!("{message}");
    if !background {
        mycal::native::refuse(message);
    }
    std::process::exit(1)
}

fn start(app: AppHandle, testing: bool, background: bool) {
    // A copy can take seconds. Links and files opened meanwhile wait in Starting.
    std::thread::spawn(move || {
        let copied = import(&app, testing);
        DispatchQueue::main().exec_async(move || {
            let started = copied.and_then(|signed_in| {
                start_service(&app, testing, background)?;
                if !signed_in {
                    app.state::<Service>()
                        .backend
                        .problem("Not copied: a sign-in of the other MyCal");
                }
                Ok(())
            });
            if let Err(error) = started {
                refuse(&format!("{error:#}"), background || testing)
            }
        });
    });
}

/// Copies the Electron app's profile, once. False when an account needs a new sign-in.
fn import(app: &AppHandle, testing: bool) -> anyhow::Result<bool> {
    let target = app.path().app_data_dir()?;
    let source = if testing {
        match std::env::var_os("MYCAL_E2E_IMPORT") {
            Some(source) => source.into(),
            None => return Ok(true),
        }
    } else if cfg!(debug_assertions) {
        return Ok(true);
    } else {
        app.path().data_dir()?.join("MyCal")
    };
    let key = OnceLock::new();
    let open = |secret: &str| {
        if testing {
            return Some(secret.to_owned());
        }
        key.get_or_init(electron_key).as_ref()?.open(secret)
    };
    let seal = |plain: &str| {
        if testing {
            return Ok(plain.to_owned());
        }
        mycal::secrets::process(true, plain)
            .map_err(|()| anyhow::anyhow!("MyCal could not use the Keychain."))
    };
    let monitors = app.available_monitors()?;
    let scale = |bounds: Bounds| {
        let shown = |monitor: &&tauri::Monitor| {
            let factor = monitor.scale_factor();
            let at = monitor.position().to_logical::<f64>(factor);
            let size = monitor.size().to_logical::<f64>(factor);
            (at.x..at.x + size.width).contains(&(bounds.x + bounds.width / 2.0))
                && (at.y..at.y + size.height).contains(&(bounds.y + bounds.height / 2.0))
        };
        monitors
            .iter()
            .find(shown)
            .or(monitors.first())
            .map_or(1.0, tauri::Monitor::scale_factor)
    };
    let import = Import {
        source,
        target,
        open: &open,
        seal: &seal,
        scale: &scale,
    };
    if !import.needed() {
        return Ok(true);
    }
    import
        .run()
        .context("MyCal Next could not copy your data from MyCal. Nothing in MyCal was changed. Open MyCal Next again to retry.")
}

fn electron_key() -> Option<ElectronKey> {
    let helper = std::env::current_exe().ok()?.with_file_name("profile-key");
    let answer = Command::new(helper).output().ok()?;
    if !answer.status.success() {
        eprint!("{}", String::from_utf8_lossy(&answer.stderr));
        return None;
    }
    Some(ElectronKey::new(&answer.stdout))
}

fn start_service(app: &AppHandle, testing: bool, background: bool) -> anyhow::Result<()> {
    // The plugin reads the geometry when it starts, so not before the import has written it.
    app.plugin(
        tauri_plugin_window_state::Builder::default()
            .skip_initial_state("main")
            .with_state_flags(geometry_flags())
            .build(),
    )?;
    let backend = Arc::new(Backend::new(
        Arc::new(Desktop(app.clone())),
        tauri::async_runtime::handle().inner().clone(),
        app.path().app_data_dir()?,
        testing,
    )?);
    app.manage(Service {
        backend: backend.clone(),
        geometry_revision: AtomicU64::new(0),
        exiting: AtomicBool::new(false),
        testing,
        playwright: testing && std::env::args().any(|arg| arg == "--playwright"),
    });
    let handle = app.clone();
    mycal::native::listen(move |message| {
        if message["event"] == "show" {
            show(&handle);
        } else {
            handle.state::<Service>().send(&handle, message);
        }
    });
    let launch = app.state::<Starting>().lock().unwrap().take().unwrap();
    let foreground = launch.foreground(background);
    backend.start(launch);
    if !mycal::native::install_menus(testing) {
        eprintln!("Could not install Dock actions");
    }
    if !testing {
        mycal::native::start();
    }
    menu::install(app, &Value::Null)?;
    #[cfg(debug_assertions)]
    if app.state::<Service>().playwright {
        playwright::start(app.clone());
        return Ok(());
    }
    if foreground {
        open_window(app)?;
    }
    Ok(())
}

#[cfg(debug_assertions)]
#[tauri::command]
fn test_shortcut(app: AppHandle, key: String) -> Result<(), String> {
    extern "C" {
        fn calendar_shortcut(key: *const c_char) -> bool;
    }
    if !app.state::<Service>().testing {
        return Err("Not a test window".to_owned());
    }
    let key = CString::new(key).map_err(|error| error.to_string())?;
    if unsafe { calendar_shortcut(key.as_ptr()) } {
        Ok(())
    } else {
        Err("Shortcut not registered".to_owned())
    }
}

#[cfg(debug_assertions)]
#[tauri::command]
fn test_resize(window: tauri::WebviewWindow, width: f64) -> Result<(), String> {
    if !window.state::<Service>().testing {
        return Err("Not a test window".to_owned());
    }
    window.unmaximize().map_err(|e| e.to_string())?;
    window
        .set_size(tauri::LogicalSize::new(width, 650.0))
        .map_err(|e| e.to_string())
}

#[cfg(debug_assertions)]
#[tauri::command]
fn test_result(app: AppHandle, result: String) {
    if app.state::<Service>().testing {
        println!("MYCAL_TEST {result}");
        event(&app, "quit");
    }
}

fn main() {
    let testing = std::env::var("MYCAL_E2E").as_deref() == Ok("1");
    if cfg!(feature = "e2e") && !testing {
        eprintln!("This test build requires an isolated MyCal profile.");
        std::process::exit(1)
    }
    assert!(
        !testing || cfg!(debug_assertions),
        "Test mode requires a development build"
    );
    if std::env::args().nth(1).as_deref() == Some("--cli") {
        return mycal::cli::main();
    }
    if !testing && !cfg!(debug_assertions) {
        if let Err(error) = updates::wait_for_previous() {
            refuse(
                &error.to_string(),
                std::env::args().any(|a| a == "--background"),
            )
        }
    }
    let language = unsafe { CString::from_raw(calendar_use_region()) };
    let mut context = tauri::generate_context!();
    // Tao activates before setup knows whether this was a login. Leave other
    // apps alone until an explicit open_window focuses ours.
    let mut builder = tauri::Builder::default()
        .activate_ignoring_other_apps(false)
        .manage(Starting::new(Some(Launch::default())));
    if testing {
        #[cfg(debug_assertions)]
        if let Some(feed) = playwright::update_feed() {
            let updater = context.config_mut().plugins.0.get_mut("updater").unwrap();
            updater["endpoints"] = json!([feed]);
            updater["dangerousInsecureTransportProtocol"] = json!(true);
        }
        // The state plugin must never read or write the installed app's window geometry.
        let temp = std::env::temp_dir()
            .canonicalize()
            .expect("temporary directory");
        let profile = std::path::PathBuf::from(
            std::env::var_os("MYCAL_E2E_USER_DATA").expect("test profile"),
        )
        .canonicalize()
        .expect("test directory");
        assert!(profile != temp && profile.starts_with(temp));
        context.config_mut().app.app_directories_override =
            Some(tauri::utils::config::AppDirectoriesOverride::Root(profile));
    } else {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            request_window(app, None);
        }));
    }
    let builder = builder.invoke_handler(tauri::generate_handler![calendar, flushed]);
    #[cfg(debug_assertions)]
    let builder = if testing {
        builder.invoke_handler(tauri::generate_handler![
            calendar,
            flushed,
            test_result,
            test_shortcut,
            test_resize
        ])
    } else {
        builder
    };
    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Pending::default())
        .manage(Language(language.to_string_lossy().into_owned()))
        .setup(move |app| {
            // Capture the login Apple Event during didFinishLaunching, but never
            // run a modal inside Tao's callback lock. A nested Opened would
            // deadlock. run_on_main_thread can run inline here; GCD cannot.
            let background = std::env::args().any(|arg| arg == "--background")
                || (!cfg!(debug_assertions) && mycal::native::launched_at_login());
            let app = app.handle().clone();
            DispatchQueue::main().exec_async(move || start(app, testing, background));
            Ok(())
        })
        .on_menu_event(|app, action| {
            if app.try_state::<Service>().is_some() {
                menu::handle(app, action.id().as_ref());
            }
        })
        .on_window_event(|win, action| match action {
            WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
                save_geometry(win.app_handle(), false)
            }
            WindowEvent::CloseRequested { .. } => save_geometry(win.app_handle(), true),
            WindowEvent::Focused(true) => event(win.app_handle(), "focus"),
            WindowEvent::Destroyed => {
                event(win.app_handle(), "flushed");
                #[cfg(debug_assertions)]
                if let Some(service) = win.try_state::<Service>() {
                    if service.testing && !service.backend.flushing() {
                        println!("MYCAL_TEST background");
                    }
                }
            }
            _ => {}
        })
        .build(context)
        .expect("start MyCal")
        .run(|app, action| match action {
            RunEvent::Reopen { .. } => request_window(app, None),
            RunEvent::Opened { urls } => {
                for url in urls {
                    request_window(app, Some(url));
                }
            }
            RunEvent::ExitRequested { api, code, .. } => {
                if app
                    .try_state::<Service>()
                    .is_some_and(|s| !s.exiting.load(Ordering::SeqCst))
                {
                    api.prevent_exit();
                    if code.is_some() {
                        event(app, "quit");
                    }
                }
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn window_state_keeps_normal_bounds_only_if_visible_on_a_work_area() {
        let saved = json!({"main": {
            "width": 960, "height": 720, "x": 120, "y": 80,
            "prev_x": -960, "prev_y": 80, "maximized": false,
            "visible": false, "decorated": true, "fullscreen": false
        }});
        let file = tempfile::NamedTempFile::new().unwrap();
        std::fs::write(file.path(), saved.to_string()).unwrap();
        let mut state = SavedWindow::load(file.path()).unwrap().unwrap();
        let display = tauri::PhysicalSize::new(2560, 1440);
        assert!(state.visible((0, 0).into(), display, 1.0));
        assert_eq!((state.width, state.height), (960, 720));
        assert!(state.visible((980, 700).into(), display, 1.0)); // 100 x 100
        assert!(!state.visible((981, 700).into(), display, 1.0));
        assert!(!state.visible((980, 701).into(), display, 1.0));
        assert!(!state.visible((980, 700).into(), display, 2.0));
        state.maximized = true;
        assert!(!state.visible((0, 0).into(), display, 1.0));
        assert!(state.visible((-2560, 0).into(), display, 2.0));
    }

    #[test]
    fn unreadable_and_incomplete_window_state_use_first_launch_defaults() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join(DEFAULT_FILENAME);
        assert!(SavedWindow::load(&file).unwrap().is_none());
        std::fs::write(&file, "{}").unwrap();
        assert!(SavedWindow::load(&file).unwrap().is_none());
        for bytes in ["{", "null", r#"{"main":{"maximized":false}}"#] {
            std::fs::write(&file, bytes).unwrap();
            assert!(SavedWindow::load(&file).is_err());
        }
    }

    #[test]
    fn invitations_cannot_launch_files_or_custom_protocols() {
        for url in [
            "file:///tmp/file",
            "javascript:alert(1)",
            "mycal-next://event",
            "x-apple.systempreferences:privacy",
        ] {
            assert!(!safe_external(&url.parse().unwrap()));
        }
        for url in [
            "https://example.org",
            "http://example.org",
            "mailto:a@example.org",
        ] {
            assert!(safe_external(&url.parse().unwrap()));
        }
    }
}
