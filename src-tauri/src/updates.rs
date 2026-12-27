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
        && app
            .config()
            .plugins
            .0
            .get("updater")
            .and_then(|updater| updater["pubkey"].as_str())
            .is_some_and(|key| !key.trim().is_empty())
}

pub async fn download(app: &AppHandle) -> anyhow::Result<Option<String>> {
    let updater = app.updater()?;
    let Some(update) = updater.check().await? else {
        return Ok(None);
    };
    anyhow::ensure!(!cfg!(debug_assertions), "Unexpected update");
    // Tauri offers only a higher version, and verifies its signature here, before any window hears of it.
    // A rule about the version or the file name would stay in installed copies and could cut them off.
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

fn relaunch(app: &AppHandle) -> anyhow::Result<()> {
    mycal::launch::again(&tauri::process::current_binary(&app.env())?)
}

pub fn install(app: &AppHandle) {
    let state = app.state::<Pending>();
    let staged = state.staged.lock().unwrap().take();
    if let Some((update, bytes)) = staged {
        if let Err(error) = update.install(bytes) {
            app.state::<super::Service>()
                .backend
                .problem("MyCal could not install the update.");
            eprintln!("Update failed: {error}");
        } else if state.restart.load(Ordering::SeqCst) {
            if let Err(error) = relaunch(app) {
                app.state::<super::Service>()
                    .backend
                    .problem("MyCal could not restart to install the update.");
                eprintln!("Update installed. Reopen MyCal Next: {error}");
            }
        }
    }
}
