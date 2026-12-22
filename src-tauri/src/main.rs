mod backend;
mod channel;
mod cli;
mod menu;
#[cfg(debug_assertions)]
mod playwright;
use mycal::secrets;
mod updates;

use serde_json::{json, Value};
use std::{
    collections::HashMap,
    ffi::{c_char, CStr, CString},
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex, OnceLock,
    },
};
use tauri::{
    webview::NewWindowResponse, AppHandle, Emitter, Manager, RunEvent, State, Theme,
    WebviewWindowBuilder, WindowEvent,
};
use tokio::sync::oneshot;

extern "C" {
    fn calendar_menus(testing: bool) -> bool;
    fn calendar_start(icon: *const u8, len: usize);
    fn calendar_native(json: *const c_char);
    fn calendar_login() -> bool;
    fn calendar_at_login() -> bool;
}

static APP: OnceLock<AppHandle> = OnceLock::new();
const ICON: &[u8] = include_bytes!("../../resources/brand/trayTemplate@2x.png");
type Answer = Result<Value, String>;

struct Service {
    backend: Arc<backend::Backend>,
    pending: Mutex<HashMap<u64, oneshot::Sender<Answer>>>,
    next_id: AtomicU64,
    opened: AtomicBool,
    flushing: AtomicBool,
    exiting: AtomicBool,
    testing: bool,
    playwright: bool,
}

impl Service {
    fn send(&self, message: Value) {
        if message["event"] == "reply" {
            if let Some(reply) = message["id"]
                .as_u64()
                .and_then(|id| self.pending.lock().unwrap().remove(&id))
            {
                let result = if let Some(error) = message["error"].as_str() {
                    Err(error.to_owned())
                } else {
                    Ok(message["value"].clone())
                };
                let _ = reply.send(result);
            }
            return;
        }
        let app = &self.backend.app;
        match mycal::text(&message, "event") {
            "quit" => {
                if !self.flushing.swap(true, Ordering::SeqCst) {
                    native(app, json!({"op":"flush","value":"app:quit"}));
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                        finish(&handle, 0);
                    });
                }
            }
            "flushed" if self.flushing.load(Ordering::SeqCst) => {
                let backend = self.backend.clone();
                tauri::async_runtime::spawn(async move {
                    backend.flush_writes().await;
                    finish(&backend.app, 0);
                });
            }
            _ => self.backend.event(message),
        }
    }
}

fn event(app: &AppHandle, name: &str) {
    if let Some(service) = app.try_state::<Service>() {
        service.send(json!({"event":name}));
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
        Ok(value) => json!({"ok":true,"value":value}),
        Err(error) => backend::failure(&name, error),
    })
}

#[tauri::command]
fn flushed(window: tauri::WebviewWindow) {
    // Stop reads before disposing the database. Destroyed acknowledges the flush.
    if window.state::<Service>().flushing.load(Ordering::SeqCst) && window.close().is_err() {
        event(window.app_handle(), "flushed");
    }
}

#[no_mangle]
extern "C" fn calendar_event(raw: *const c_char) {
    // AppKit passes a borrowed UTF-8 string which lives only for this call.
    let bytes = unsafe { CStr::from_ptr(raw) }.to_bytes();
    if let (Some(app), Ok(message)) = (APP.get(), serde_json::from_slice::<Value>(bytes)) {
        if message["event"] == "show" {
            show(app);
        } else {
            app.state::<Service>().send(message);
        }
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
    Command::new("/usr/bin/open")
        .arg(url.as_str())
        .status()
        .is_ok_and(|status| status.success())
}

fn open_window(app: &AppHandle) -> tauri::Result<()> {
    let testing = app.state::<Service>().testing;
    let win = match app.get_webview_window("main") {
        Some(win) => win,
        None => {
            let links = app.clone();
            let navigation = app.clone();
            // The state plugin maximizes a saved window but does not unmaximize it.
            let first = !app.state::<Service>().opened.swap(true, Ordering::SeqCst)
                && !app
                    .path()
                    .app_config_dir()?
                    .join(tauri_plugin_window_state::DEFAULT_FILENAME)
                    .exists();
            let mut builder = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .maximized(first && !testing);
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
            builder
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
                .build()?
        }
    };
    if !testing {
        app.set_dock_visibility(true)?;
        win.unminimize()?;
        win.show()?;
        win.set_focus()?;
    }
    Ok(())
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

fn finish(app: &AppHandle, code: i32) {
    let service = app.state::<Service>();
    if service.exiting.swap(true, Ordering::SeqCst) {
        return;
    }
    service.pending.lock().unwrap().clear();
    service.backend.stop();
    if code == 0 {
        updates::install(app);
    }
    app.exit(code);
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
        "flush" => {
            service.flushing.store(true, Ordering::SeqCst);
            if (!service.playwright && app.get_webview_window("main").is_none())
                || emit(app, &json!({"channel":value})).is_err()
            {
                event(app, "flushed");
            }
        }
        #[cfg(debug_assertions)]
        "ready" if service.testing && std::env::args().any(|arg| arg == "--background") => {
            println!("MYCAL_TEST background");
        }
        "exit" => finish(app, 0),
        "failed" => finish(app, 1),
        "show" => show(app),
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
            service.send(json!({"event":"reply","id":id,"value":path}));
        }
        "restart" if !service.testing => updates::restart(app),
        "copy" | "choose" | "notification" | "tray" | "dock" | "login" | "locate" | "places"
        | "update"
            if !service.testing =>
        {
            let payload = CString::new(message.to_string()).unwrap();
            let _ = app.run_on_main_thread(move || unsafe { calendar_native(payload.as_ptr()) });
        }
        _ if id.is_number() => {
            service.send(json!({"event":"reply", "id":id, "error":"Native action unavailable"}))
        }
        _ => {}
    }
}

fn start(app: &AppHandle, testing: bool) -> Result<(), Box<dyn std::error::Error>> {
    let dev = cfg!(debug_assertions);
    let backend = Arc::new(backend::Backend::new(app.clone(), testing)?);
    app.manage(Service {
        backend: backend.clone(),
        pending: Mutex::default(),
        next_id: AtomicU64::new(1),
        opened: AtomicBool::new(false),
        flushing: AtomicBool::new(false),
        exiting: AtomicBool::new(false),
        testing,
        playwright: testing && std::env::args().any(|arg| arg == "--playwright"),
    });
    APP.set(app.clone()).expect("one desktop");
    backend.start();
    if !unsafe { calendar_menus(testing) } {
        eprintln!("Could not install Dock actions");
    }
    if !testing {
        unsafe { calendar_start(ICON.as_ptr(), ICON.len()) };
    }
    menu::install(app, &Value::Null)?;
    #[cfg(debug_assertions)]
    if app.state::<Service>().playwright {
        playwright::start(app.clone());
        return Ok(());
    }
    if std::env::args().any(|arg| arg == "--background") || (!dev && unsafe { calendar_at_login() })
    {
        if !testing {
            app.set_dock_visibility(false)?;
        }
    } else {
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
        return cli::main();
    }
    // The opt-in profile transfer uses the destination app's own Keychain identity.
    if std::env::args().nth(1).as_deref() == Some("--seal-import") {
        assert!(!testing, "Profile transfer is not available during tests");
        let encrypted = std::io::read_to_string(std::io::stdin())
            .ok()
            .and_then(|plain| secrets::process(true, &plain).ok());
        match encrypted {
            Some(data) => println!("{data}"),
            None => std::process::exit(1),
        }
        return;
    }
    if !testing && !cfg!(debug_assertions) {
        if let Err(error) = channel::prepare() {
            channel::refuse(&error.to_string())
        }
    }
    let mut context = tauri::generate_context!();
    let mut builder = tauri::Builder::default();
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
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)));
    }
    // The single-instance plugin handles a second Next launch before any service opens.
    let builder = builder.plugin(
        tauri::plugin::Builder::<_, ()>::new("channel")
            .setup(move |app, _| {
                let profile = if testing {
                    Some(app.path().app_data_dir()?)
                } else {
                    None
                };
                if let Err(message) = channel::check(false, profile.as_deref()) {
                    eprintln!("{message}");
                    std::process::exit(1);
                }
                Ok(())
            })
            .build(),
    );
    let builder = builder.plugin(
        tauri_plugin_window_state::Builder::default()
            .with_state_flags(
                tauri_plugin_window_state::StateFlags::all()
                    - tauri_plugin_window_state::StateFlags::VISIBLE,
            )
            .build(),
    );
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
        .setup(move |app| start(app.handle(), testing))
        .on_menu_event(|app, action| menu::handle(app, action.id().as_ref()))
        .on_window_event(|win, action| match action {
            WindowEvent::Focused(focus) => {
                event(win.app_handle(), if *focus { "focus" } else { "blur" })
            }
            WindowEvent::Destroyed => {
                event(win.app_handle(), "flushed");
                #[cfg(debug_assertions)]
                if let Some(service) = win.try_state::<Service>() {
                    if service.testing && !service.flushing.load(Ordering::SeqCst) {
                        println!("MYCAL_TEST background");
                    }
                }
            }
            _ => {}
        })
        .build(context)
        .expect("start MyCal")
        .run(|app, action| match action {
            RunEvent::Reopen { .. } => show(app),
            RunEvent::Opened { urls } => {
                for url in urls {
                    let service = app.state::<Service>();
                    if url.scheme() == "mycal-next" {
                        service.send(json!({"event":"link", "value":url.as_str()}));
                    } else if let Ok(path) = url.to_file_path() {
                        if path
                            .extension()
                            .is_some_and(|ext| ext.eq_ignore_ascii_case("ics"))
                        {
                            service.send(json!({"event":"file", "value":path}));
                        }
                    }
                }
            }
            RunEvent::ExitRequested { api, code, .. } => {
                if !app.state::<Service>().exiting.load(Ordering::SeqCst) {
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
