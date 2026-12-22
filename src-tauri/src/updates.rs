use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct Pending {
    staged: Mutex<Option<(Update, Vec<u8>)>>,
    restart: AtomicBool,
}

pub fn enabled(app: &AppHandle) -> bool {
    #[cfg(debug_assertions)]
    if std::env::var("MYCAL_E2E").as_deref() == Ok("1") {
        return super::playwright::update_feed().is_some();
    }
    !cfg!(debug_assertions)
        && app.config().plugins.0["updater"]["pubkey"]
            .as_str()
            .is_some_and(|key| !key.is_empty())
}

pub async fn download(app: &AppHandle) -> tauri_plugin_updater::Result<Option<String>> {
    let updater = app.updater()?;
    let Some(update) = updater.check().await? else {
        return Ok(None);
    };
    // Tauri verifies the release signature before the calendar advertises it to any window.
    let bytes = update.download(|_, _| {}, || {}).await?;
    let version = update.version.clone();
    app.state::<Pending>()
        .staged
        .lock()
        .unwrap()
        .replace((update, bytes));
    Ok(Some(version))
}

pub fn version(app: &AppHandle) -> Option<String> {
    app.state::<Pending>()
        .staged
        .lock()
        .unwrap()
        .as_ref()
        .map(|(update, _)| update.version.clone())
}

pub fn restart(app: &AppHandle) {
    app.state::<Pending>().restart.store(true, Ordering::SeqCst);
}

pub fn install(app: &AppHandle) {
    let state = app.state::<Pending>();
    let staged = state.staged.lock().unwrap().take();
    if let Some((update, bytes)) = staged {
        if let Err(error) = update.install(bytes) {
            eprintln!("Update failed: {error}");
        } else if state.restart.load(Ordering::SeqCst) {
            app.restart();
        }
    }
}
