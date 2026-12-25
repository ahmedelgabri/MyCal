use serde_json::{json, Value};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem as Standard, Submenu},
    AppHandle,
};

// AppKit borrows these embedded images only during startup.
#[no_mangle]
extern "C" fn calendar_dock_icon(dark: bool, len: &mut usize) -> *const u8 {
    let png: &[u8] = if dark {
        include_bytes!("../../resources/brand/dock-icon-dark.png")
    } else {
        include_bytes!("../../resources/brand/dock-icon-light.png")
    };
    *len = png.len();
    png.as_ptr()
}

#[no_mangle]
extern "C" fn calendar_tray_icon(len: &mut usize) -> *const u8 {
    let png = include_bytes!("../../resources/brand/trayTemplate.png");
    *len = png.len();
    png.as_ptr()
}

const ZOOM_DEFAULT: &str = "Cmd+Plus";

fn accelerator(key: &str) -> String {
    key.split('+')
        .map(|part| match part {
            "Cmd" => "Super",
            "Plus" => "Shift+=",
            "Up" => "ArrowUp",
            "Down" => "ArrowDown",
            "Left" => "ArrowLeft",
            "Right" => "ArrowRight",
            other => other,
        })
        .collect::<Vec<_>>()
        .join("+")
}

pub fn install(app: &AppHandle, keys: &Value) -> tauri::Result<()> {
    let item = |id: &str, title: &str, default: &str| {
        let key = keys.get(id).and_then(Value::as_str).unwrap_or(default);
        let key = accelerator(key);
        MenuItem::with_id(
            app,
            id,
            title,
            true,
            (!key.is_empty()).then_some(key.as_str()),
        )
    };
    let sep = || Standard::separator(app);
    let application = Submenu::with_items(
        app,
        "MyCal Tauri",
        true,
        &[
            &Standard::about(app, None, None)?,
            &item("check-for-updates", "Check for Updates…", "")?,
            &sep()?,
            &item("settings", "Settings…", "Cmd+,")?,
            &sep()?,
            &Standard::services(app, None)?,
            &sep()?,
            &Standard::hide(app, None)?,
            &Standard::hide_others(app, None)?,
            &Standard::show_all(app, None)?,
            &sep()?,
            &item("background", "Close to Menu Bar", "Cmd+Q")?,
            &item("quit", "Quit MyCal Completely", "")?,
        ],
    )?;
    let file = Submenu::with_items(app, "File", true, &[&item("import", "Import…", "")?])?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &Standard::undo(app, None)?,
            &Standard::redo(app, None)?,
            &sep()?,
            &Standard::cut(app, None)?,
            &Standard::copy(app, None)?,
            &Standard::paste(app, None)?,
            &Standard::select_all(app, None)?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &item("command-menu", "Command Menu…", "Cmd+K")?,
            &sep()?,
            &item("toggle-sidebar", "Toggle Sidebar", "Cmd+\\")?,
            &item("refresh", "Refresh", "Cmd+R")?,
            &sep()?,
            &item("zoom-in", "Zoom In", ZOOM_DEFAULT)?,
            &item("zoom-out", "Zoom Out", "Cmd+-")?,
            &item("zoom-reset", "Actual Size", "Cmd+0")?,
            &sep()?,
            &Standard::fullscreen(app, None)?,
        ],
    )?;
    #[cfg(debug_assertions)]
    view.append_items(&[
        &sep()?,
        &item("reload", "Reload", "Cmd+Shift+R")?,
        &item("devtools", "Toggle Developer Tools", "Cmd+Alt+I")?,
    ])?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &Standard::minimize(app, None)?,
            &Standard::maximize(app, None)?,
            &Standard::close_window(app, None)?,
        ],
    )?;
    let help = Submenu::with_items(
        app,
        "Help",
        true,
        &[
            &item("debug", "Copy Debug Info", "")?,
            &item("report", "Report a Problem…", "")?,
        ],
    )?;
    app.set_menu(Menu::with_items(
        app,
        &[&application, &file, &edit, &view, &window, &help],
    )?)?;
    let zoom_alias = keys["zoom-in"].as_str().unwrap_or(ZOOM_DEFAULT) == ZOOM_DEFAULT;
    app.run_on_main_thread(move || {
        extern "C" {
            fn calendar_menu_roles(zoom_alias: bool);
        }
        unsafe { calendar_menu_roles(zoom_alias) };
    })
}

pub fn handle(app: &AppHandle, id: &str) {
    let (channel, step) = match id {
        "settings" => ("menu:open-settings", 0),
        "check-for-updates" => ("menu:check-for-updates", 0),
        "import" => ("menu:import", 0),
        "command-menu" => ("menu:open-command-menu", 0),
        "toggle-sidebar" => ("menu:toggle-sidebar", 0),
        "refresh" => ("menu:refresh", 0),
        "zoom-in" => ("menu:zoom", 1),
        "zoom-out" => ("menu:zoom", -1),
        "zoom-reset" => ("menu:zoom", 0),
        #[cfg(debug_assertions)]
        "reload" | "devtools" => {
            use tauri::Manager;
            if let Some(window) = app.get_webview_window("main") {
                if id == "reload" {
                    let _ = window.reload();
                } else if window.is_devtools_open() {
                    window.close_devtools();
                } else {
                    window.open_devtools();
                }
            }
            return;
        }
        "background" | "to-menu-bar" => return super::background(app),
        "quit-completely" => return super::event(app, "quit"),
        "copy-debug-info" => return super::event(app, "debug"),
        "report-problem" => return super::event(app, "report"),
        "quit" | "debug" | "report" => return super::event(app, id),
        _ => return,
    };
    let _ = super::emit(app, &json!({"channel":channel, "value":step}));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn menu_shortcuts_distinguish_plus_from_equal_and_respect_unbound_keys() {
        assert_eq!(accelerator(ZOOM_DEFAULT), "Super+Shift+=");
        assert_eq!(accelerator("Cmd+="), "Super+=");
        assert_eq!(accelerator("Cmd+Alt+Left"), "Super+Alt+ArrowLeft");
        assert_eq!(accelerator(""), "");
    }
}
