use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::{
    sync::watch,
    time::{timeout_at, Instant},
};

const FAILED: &str = "MyCal could not download the update.";
const TIMED_OUT: &str = "Update check timed out.";
type Outcome = Result<Option<String>, &'static str>;
type Check = (Instant, watch::Receiver<Option<Outcome>>);

#[derive(Default)]
pub struct Checks(Mutex<Option<Check>>);

impl Checks {
    // One staged download, including when a renderer goes away. A deadline releases
    // all waiters but not the download: a late verified release still gets announced.
    pub async fn check(
        &self,
        limit: std::time::Duration,
        download: impl std::future::Future<Output = anyhow::Result<Option<String>>> + Send + 'static,
    ) -> anyhow::Result<Option<String>> {
        let (deadline, mut answer) = {
            let mut slot = self.0.lock().unwrap();
            if let Some((deadline, reply)) = slot
                .as_ref()
                .filter(|(_, reply)| reply.has_changed().is_ok() && reply.borrow().is_none())
            {
                (*deadline, reply.clone())
            } else {
                let (send, reply) = watch::channel(None);
                tokio::spawn(async move {
                    let _ = send.send(Some(download.await.map_err(|_| FAILED)));
                });
                let deadline = Instant::now() + limit;
                *slot = Some((deadline, reply.clone()));
                (deadline, reply)
            }
        };
        timeout_at(deadline, answer.changed())
            .await
            .map_err(|_| anyhow::anyhow!(TIMED_OUT))?
            .map_err(|_| anyhow::anyhow!(FAILED))?;
        let result = answer.borrow().clone().unwrap_or(Err(FAILED));
        result.map_err(anyhow::Error::msg)
    }
}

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

fn eligible(current: &str, version: &str, url: &str) -> bool {
    let (Ok(from), Ok(to)) = (
        semver::Version::parse(current),
        semver::Version::parse(version),
    ) else {
        return false;
    };
    let preview = to
        .pre
        .strip_prefix("next.")
        .is_some_and(|n| n.parse::<u64>().is_ok());
    to > from && preview && to.build.is_empty()
        && url == format!("https://github.com/ahmedelgabri/MyCal/releases/download/v{version}/MyCal-Next-{version}-arm64.app.tar.gz")
}

pub async fn download(app: &AppHandle) -> anyhow::Result<Option<String>> {
    let updater = app.updater()?;
    let Some(update) = updater.check().await? else {
        return Ok(None);
    };
    anyhow::ensure!(
        !cfg!(debug_assertions)
            && eligible(
                &update.current_version,
                &update.version,
                update.download_url.as_str()
            ),
        "Unexpected update"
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
    #[tokio::test]
    async fn concurrent_checks_share_failures_and_allow_a_retry() -> anyhow::Result<()> {
        let checks = Checks::default();
        let limit = std::time::Duration::from_secs(2);
        let (first, second) = tokio::join!(
            biased;
            checks.check(limit, async { anyhow::bail!("offline") }),
            checks.check(limit, async { panic!("duplicate download") })
        );
        assert_eq!(first.unwrap_err().to_string(), FAILED);
        assert_eq!(second.unwrap_err().to_string(), FAILED);
        assert_eq!(checks.check(limit, async { Ok(None) }).await?, None);
        Ok(())
    }

    #[tokio::test]
    async fn late_download_outlives_the_deadline_and_is_not_duplicated() {
        let checks = Checks::default();
        let (send, wait) = tokio::sync::oneshot::channel();
        let (finish, done) = tokio::sync::oneshot::channel();
        let first = checks
            .check(std::time::Duration::ZERO, async move {
                wait.await?;
                finish.send(()).unwrap();
                Ok(Some("0.6.1".into()))
            })
            .await;
        assert_eq!(first.unwrap_err().to_string(), TIMED_OUT);
        let second = checks
            .check(std::time::Duration::from_secs(1), async { Ok(None) })
            .await;
        assert_eq!(second.unwrap_err().to_string(), TIMED_OUT);
        send.send(()).unwrap();
        done.await.unwrap();
    }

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

    #[test]
    fn only_a_newer_arm_release_from_its_own_page_is_eligible() {
        let version = "0.6.0-next.10";
        let url = "https://github.com/ahmedelgabri/MyCal/releases/download/v0.6.0-next.10/MyCal-Next-0.6.0-next.10-arm64.app.tar.gz";
        assert!(eligible("0.5.1", version, url));
        assert!(!eligible(version, version, url));
        assert!(eligible("0.6.0-next.9", version, url));
        assert!(!eligible("0.6.0-next.11", version, url));
        // Stable's own releases and other previews are not for this app.
        for other in ["0.6.0", "0.6.0-beta.10", "0.6.0-next.x"] {
            assert!(!eligible("0.5.1", other, &url.replace(version, other)));
        }
        assert!(!eligible("0.5.1", version, &url.replace("arm64", "x64")));
        assert!(!eligible(
            "0.5.1",
            version,
            &url.replace("MyCal-Next", "MyCal")
        ));
    }
}
