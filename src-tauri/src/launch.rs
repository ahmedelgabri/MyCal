use anyhow::Context;
use std::path::{Path, PathBuf};

// macOS delivers files and links before Ready. The singleton listener can
// also receive a second launch while the first is still copying a profile.
// Keep the latest of each kind, as Electron's handOver does, until the window
// can take them. The mutex also covers the switch to live delivery.
#[derive(Default)]
pub struct Launch {
    pub reopen: bool,
    pub link: Option<String>,
    pub file: Option<PathBuf>,
}

impl Launch {
    pub fn receive(&mut self, url: url::Url) {
        // Apple Events belong to the renderer, including links it needs to
        // diagnose. CLI requests are validated separately before delivery.
        if url.scheme() == crate::COMMAND {
            self.link = Some(url.into());
        } else if let Ok(path) = url.to_file_path() {
            if path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("ics"))
            {
                self.file = Some(path);
            }
        }
    }

    pub fn foreground(&self, background: bool) -> bool {
        !background || self.reopen || self.link.is_some() || self.file.is_some()
    }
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
    anyhow::bail!(
        "The previous {0} is still closing. Reopen {0} after it quits.",
        crate::NAME
    )
}

/// The app that a program is in.
pub fn bundle(binary: &Path) -> anyhow::Result<&Path> {
    binary
        .ancestors()
        .nth(3)
        .filter(|p| p.extension().is_some_and(|ext| ext == "app"))
        .context("Not an installed application")
}

/// Starts the app again, which waits until this one has ended.
pub fn again(binary: &Path) -> anyhow::Result<()> {
    // Do not wait on LaunchServices here: its child is waiting on this process.
    use std::{os::unix::process::CommandExt, process::Stdio};
    std::process::Command::new("/usr/bin/open")
        .arg("-n")
        .arg(bundle(binary)?)
        .arg("--args")
        .arg(format!("--after-update={}", std::process::id()))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cold_open_keeps_one_of_each_kind_until_the_service_is_ready() {
        let mut launch = Launch::default();
        assert!(!launch.foreground(true));
        assert!(launch.foreground(false));
        launch.receive("file:///tmp/other.txt".parse().unwrap());
        launch.receive(
            "mycal://event?source=a&id=b&start=2026-01-02"
                .parse()
                .unwrap(),
        );
        assert!(!launch.foreground(true));
        let link = format!("{}://event?source=a&id=b&start=2026-01-02", crate::COMMAND);
        launch.receive(link.parse().unwrap());
        launch.receive("file:///tmp/old.ics".parse().unwrap());
        launch.receive("file:///tmp/Calendar%20file.ICS".parse().unwrap());
        assert!(launch.foreground(true));
        assert_eq!(launch.link, Some(link));
        assert_eq!(
            launch.file.unwrap(),
            std::path::Path::new("/tmp/Calendar file.ICS")
        );
        assert!(Launch {
            reopen: true,
            ..Launch::default()
        }
        .foreground(true));
    }

    #[test]
    fn apple_events_deliver_invalid_own_links_but_the_cli_rejects_them() {
        let mut launch = Launch::default();
        for malformed in [
            "//event",
            "//other",
            "//event?source=a&id=b&start=bad",
            "broken",
        ] {
            let malformed = format!("{}:{malformed}", crate::COMMAND);
            assert!(!crate::commands::valid_link(&malformed));
            launch.receive(malformed.parse().unwrap());
            launch.receive("mycal://event".parse().unwrap());
            launch.receive("https://example.org/other.ics".parse().unwrap());
            assert!(launch.foreground(true));
            assert_eq!(launch.link, Some(malformed));
            assert!(launch.file.is_none());
        }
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
}
