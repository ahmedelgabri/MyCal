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

// LaunchServices can start our replacement before the kernel releases both
// the single-instance socket. Wait before the probe.
pub fn wait_for_previous() -> anyhow::Result<()> {
    let Some(pid) = std::env::args()
        .nth(1)
        .and_then(|s| s.strip_prefix("--after-update=")?.parse::<i32>().ok())
        .filter(|p| *p > 0)
    else {
        return Ok(());
    };
    wait_for_exit(pid, 200)
}

fn wait_for_exit(pid: i32, attempts: usize) -> anyhow::Result<()> {
    extern "C" {
        fn kill(pid: i32, signal: i32) -> i32;
    }
    for _ in 0..attempts {
        // Signal zero checks existence only; never signal or stop another app.
        if unsafe { kill(pid, 0) } != 0
            && std::io::Error::last_os_error().kind() != std::io::ErrorKind::PermissionDenied
        {
            return Ok(());
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    anyhow::bail!("The previous MyCal Next is still closing. Reopen MyCal Next after it quits.")
}

fn relaunch(app: &AppHandle) -> anyhow::Result<()> {
    let binary = tauri::process::current_binary(&app.env())?;
    let bundle = binary
        .ancestors()
        .nth(3)
        .filter(|p| p.extension().is_some_and(|ext| ext == "app"))
        .ok_or_else(|| anyhow::anyhow!("Not an installed application"))?;
    // Do not wait on LaunchServices here: its child is waiting on this process.
    use std::{os::unix::process::CommandExt, process::Stdio};
    std::process::Command::new("/usr/bin/open")
        .arg("-n")
        .arg(bundle)
        .arg("--args")
        .arg(format!("--after-update={}", std::process::id()))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()?;
    Ok(())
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restart_waits_for_the_previous_process_but_has_a_deadline() -> anyhow::Result<()> {
        assert!(wait_for_exit(std::process::id() as i32, 1).is_err());
        let mut previous = std::process::Command::new("/bin/sleep")
            .arg("0.1")
            .spawn()?;
        let pid = previous.id() as i32;
        let reaper = std::thread::spawn(move || previous.wait());
        wait_for_exit(pid, 100)?;
        assert!(reaper.join().unwrap()?.success());
        Ok(())
    }
}
