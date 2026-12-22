use serde_json::{json, Value};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem as Standard, Submenu},
    AppHandle,
};

pub fn install(app: &AppHandle, keys: &Value) -> tauri::Result<()> {
    let item = |id: &str, title: &str, default: &str| {
        let key = keys.get(id).and_then(Value::as_str).unwrap_or(default);
        let key = key.replace("Cmd+", "Super+").replace("Plus", "=");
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
        "MyCal Next",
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
            &item("zoom-in", "Zoom In", "Cmd+Plus")?,
            &item("zoom-out", "Zoom Out", "Cmd+-")?,
            &item("zoom-reset", "Actual Size", "Cmd+0")?,
            &sep()?,
            &Standard::fullscreen(app, None)?,
        ],
    )?;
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
    Ok(())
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
        "background" => return super::background(app),
        "quit" | "debug" | "report" => return super::event(app, id),
        _ => return,
    };
    let _ = super::emit(app, &json!({"channel":channel, "value":step}));
}
