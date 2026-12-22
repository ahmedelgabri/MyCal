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

fn eligible(current: &str, version: &str, url: &str) -> bool {
    let (Ok(from), Ok(to)) = (
        semver::Version::parse(current),
        semver::Version::parse(version),
    ) else {
        return false;
    };
    let Some(sequence) = to.pre.as_str().strip_prefix("next.") else {
        return false;
    };
    to>from && to.build.is_empty() && sequence.parse::<u64>().is_ok_and(|n| n>0)
        && url == format!("https://github.com/ahmedelgabri/MyCal/releases/download/v{version}/MyCal-Next-{version}-arm64.app.tar.gz")
}

pub async fn download(app: &AppHandle) -> anyhow::Result<Option<String>> {
    let updater = app.updater()?;
    let Some(update) = updater.check().await? else {
        return Ok(None);
    };
    anyhow::ensure!(
        eligible(
            &update.current_version,
            &update.version,
            update.download_url.as_str()
        ),
        "Unexpected Next update"
    );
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_newer_arm_preview_from_its_own_release_is_eligible() {
        let version = "0.6.0-next.10";
        let url = "https://github.com/ahmedelgabri/MyCal/releases/download/v0.6.0-next.10/MyCal-Next-0.6.0-next.10-arm64.app.tar.gz";
        assert!(eligible("0.6.0-next.9", version, url));
        assert!(!eligible(version, version, url));
        assert!(!eligible("0.6.1-next.1", version, url));
        assert!(!eligible(version, "0.6.0", &url.replace(version, "0.6.0")));
        assert!(!eligible(
            "0.6.0-next.1",
            version,
            &url.replace("arm64", "x64")
        ));
        assert!(!eligible(
            "0.6.0-next.1",
            version,
            &url.replace("MyCal-Next", "MyCal")
        ));
    }
}
