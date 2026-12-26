use super::*;
use std::{io::Write, path::Path, sync::LazyLock};
use tokio::process::Command;

const LIMIT: usize = 50;

#[derive(Default)]
pub(super) struct ProblemLog {
    lines: Option<Vec<String>>,
    last: String,
}

fn one_line(message: &str, mut remaining: usize) -> String {
    static ADDRESS: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new(r#"[^\s"'<>/:]+(?:@|%40)[^\s"'<>/:]+"#).unwrap());
    static HOME: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new(r#"/Users/[^/\s"'<>]+"#).unwrap());
    let clean = ADDRESS.replace_all(message, "<address>");
    HOME.replace_all(&clean, "/Users/<user>")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take_while(|c| {
            if c.len_utf16() > remaining {
                return false;
            }
            remaining -= c.len_utf16();
            true
        })
        .collect()
}

impl ProblemLog {
    fn lines(&mut self, file: &Path) -> &mut Vec<String> {
        self.lines.get_or_insert_with(|| {
            let old = if file.symlink_metadata().is_ok_and(|m| m.is_file()) {
                fs::read_to_string(file).unwrap_or_default()
            } else {
                String::new()
            };
            let mut lines: Vec<_> = old
                .lines()
                .filter(|s| !s.is_empty())
                .rev()
                .take(LIMIT)
                .map(|s| one_line(s, 525))
                .collect();
            lines.reverse();
            lines
        })
    }

    fn add(&mut self, file: &Path, message: &str) {
        let line = one_line(message, 500);
        if line == self.last {
            return;
        }
        let entry = format!(
            "{} {line}",
            Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
        );
        self.last = line;
        let lines = self.lines(file);
        if lines.len() == LIMIT {
            lines.remove(0);
        }
        lines.push(entry);
        // Replace rather than truncate, with owner-only permissions even on upgrade.
        // A failed write must not erase the in-memory report or log recursively.
        let save = || -> Result<()> {
            let mut temp =
                tempfile::NamedTempFile::new_in(file.parent().context("Missing profile")?)?;
            writeln!(temp, "{}", lines.join("\n"))?;
            temp.persist(file)?;
            Ok(())
        };
        let _ = save();
    }

    fn report(&mut self, file: &Path) -> String {
        let lines = self.lines(file);
        if lines.is_empty() {
            "Recent problems: none".into()
        } else {
            format!("Recent problems:\n  {}", lines.join("\n  "))
        }
    }
}

fn command_failure(stderr: &[u8]) -> anyhow::Error {
    let stderr = String::from_utf8_lossy(stderr);
    let message = match stderr.trim() {
        text if text.contains("(-128)") => "The password was cancelled.",
        "" => "Could not change the command.",
        text => text,
    };
    anyhow::anyhow!("{message}")
}

fn ready(version: &str) -> Value {
    json!({"version":version,"url":format!("https://github.com/ahmedelgabri/MyCal/releases/tag/v{version}")})
}

impl Backend {
    pub(super) async fn ask(&self, op: &str, value: Value) -> Result<Value> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (send, receive) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, send);
        self.host.native(json!({"op":op,"id":id,"value":value}));
        let result = tokio::time::timeout(
            Duration::from_secs(if op == "choose" { 600 } else { 30 }),
            receive,
        )
        .await;
        self.pending.lock().unwrap().remove(&id);
        let answer = result
            .map_err(anyhow::Error::from)
            .and_then(|r| r.map_err(anyhow::Error::from))
            .and_then(|reply| reply.map_err(anyhow::Error::msg));
        if op != "locate" {
            return answer;
        }
        answer.map_err(|error| crate::eventkit::failed("location", error))
    }

    pub(super) fn browse(&self, url: &str) -> Result<()> {
        if !self.testing {
            ensure!(self.host.open(&url.parse()?), "Cannot open link");
        }
        Ok(())
    }

    pub fn problem(&self, message: &str) {
        self.problems
            .lock()
            .unwrap()
            .add(&self.profile.root.join("problems.log"), message);
    }

    pub(super) async fn copy(&self, value: &str) -> Result<()> {
        if self.testing {
            fs::write(self.profile.root.join("clipboard.txt"), value)?
        } else {
            self.ask("copy", json!(value)).await?;
        }
        Ok(())
    }

    pub(super) async fn debug(&self) -> Result<()> {
        let accounts = self.profile.accounts()?;
        let client = if self.profile.client()?.is_some() {
            "saved"
        } else if self.google.credentials()?.is_some() {
            "built-in"
        } else {
            "none"
        };
        let (framework, version) = self.host.framework();
        let mut report = format!(
            "{}: {}\nCommit: {}\n{framework}: {version}\nPackaged: {}\nmacOS: {}\nChip: {}\nGoogle client: {client}\n",
            crate::NAME,
            env!("CARGO_PKG_VERSION"),
            option_env!("MAIN_VITE_COMMIT").unwrap_or("local build"),
            !cfg!(debug_assertions),
            crate::native::system_version(),
            env::consts::ARCH
        );
        for provider in ["google", "icloud"] {
            let mut count = 0;
            let mut calendars = 0;
            for a in accounts.iter().filter(|a| a.provider == provider) {
                count += 1;
                calendars += self.sources(&a.id)?.len();
            }
            let provider = if provider == "google" {
                "Google"
            } else {
                "iCloud"
            };
            report.push_str(&format!(
                "{provider} accounts: {count}\n{provider} calendars: {calendars}\n"
            ));
        }
        let mac = self.mac.calendars(false).await?;
        let sync = self.state.lock().unwrap().clone();
        let waiting = self.db().pending()?.len();
        let problems = self
            .problems
            .lock()
            .unwrap()
            .report(&self.profile.root.join("problems.log"));
        let last = sync["lastSuccess"]
            .as_i64()
            .map(crate::iso)
            .transpose()?
            .unwrap_or_else(|| "none".into());
        report.push_str(&format!(
            "Mac calendar access: {}\nMac calendars: {}\nSync: {}\nLast answer from an account: {last}\nChanges waiting to be sent: {waiting}\nOpened at login: {}\n\n{problems}",
            text(&mac,"access"), items(&mac["calendars"]).len(), text(&sync,"state"), self.login.load(Ordering::Acquire)
        ));
        self.copy(&report).await?;
        self.notify(
            "notice",
            json!("Debug info copied. It holds no events, calendar names or addresses."),
        );
        Ok(())
    }

    pub(super) async fn command_line(&self, name: &str) -> Result<Value> {
        let dir = "/usr/local/bin";
        let result = |state: &str| json!({"state":state,"dir":dir});
        if self.testing || cfg!(debug_assertions) {
            return Ok(result("unavailable"));
        }
        let own = env::current_exe()?
            .ancestors()
            .nth(2)
            .context("Not an installed application")?
            .join("Resources/bin")
            .join(crate::COMMAND)
            .canonicalize()?;
        let link = PathBuf::from(dir).join(crate::COMMAND);
        let points_to = |file: &std::path::Path| file.canonicalize().is_ok_and(|p| p == own);
        if points_to(&std::path::Path::new("/opt/homebrew/bin").join(crate::COMMAND)) {
            return Ok(result("homebrew"));
        }
        let installed = points_to(&link);
        let command = match (name, installed) {
            ("installCommandLine", false) => {
                ensure!(
                    link.symlink_metadata().is_err(),
                    "Another {} is in {dir}; MyCal leaves it as it is.",
                    crate::COMMAND
                );
                format!(
                    "mkdir -p {dir} && ln -s '{}' {}",
                    own.to_string_lossy().replace('\'', "'\\''"),
                    link.display()
                )
            }
            ("removeCommandLine", true) if link.is_symlink() => format!("rm {}", link.display()),
            _ => return Ok(result(if installed { "installed" } else { "none" })),
        };
        let code =
            "on run argv\n do shell script (item 1 of argv) with administrator privileges\nend run";
        let output = Command::new("/usr/bin/osascript")
            .args(["-e", code, "--", &command])
            .kill_on_drop(true)
            .output()
            .await?;
        if !output.status.success() {
            return Err(command_failure(&output.stderr));
        }
        Ok(result(if points_to(&link) {
            "installed"
        } else {
            "none"
        }))
    }

    pub(super) fn automatic(self: &Arc<Self>, enabled: bool, source: &str) -> Result<Value> {
        let mut old = self.automatic.lock().unwrap();
        if let Some(value) = *old {
            if source == "startup" || value == enabled {
                return Ok(json!(value));
            }
        }
        self.db()
            .save_setting("automatic-updates", &enabled.to_string())?;
        *old = Some(enabled);
        if enabled {
            self.background(|this| async move {
                this.check_updates().await?;
                Ok(())
            })
        }
        Ok(json!(enabled))
    }

    pub(super) fn ready_update(&self) -> Value {
        self.host
            .update_ready()
            .as_deref()
            .map(ready)
            .unwrap_or_default()
    }

    pub(super) async fn check_updates(self: &Arc<Self>) -> Result<Value> {
        if !self.host.updates_enabled() {
            return Ok(json!("unavailable"));
        }
        let this = self.clone();
        let result = self
            .checking
            .check(Duration::from_secs(120), async move {
                if let Some(version) = this.host.update_ready() {
                    return Ok(Some(version));
                }
                let result = this.host.download_update().await?;
                if let Some(version) = &result {
                    this.host.native(json!({"op":"update","value":version}));
                    this.notify("updates:downloaded", Value::Null);
                }
                Ok(result)
            })
            .await?;
        Ok(result.as_deref().map(ready).unwrap_or_default())
    }

    pub(super) fn restart(&self) {
        if !self.testing && self.host.update_ready().is_some() {
            self.host.restart_to_update();
            self.host.quit()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn problems_are_private_bounded_deduplicated_and_persist_across_launches() -> Result<()> {
        assert_eq!(one_line("x🗓", 2), "x");
        let dir = tempfile::tempdir()?;
        let file = dir.path().join("problems.log");
        let mut log = ProblemLog::default();
        assert_eq!(log.report(&file), "Recent problems: none");
        for n in 0..LIMIT {
            log.add(&file, &format!("error {n}"));
        }
        let problem =
            "Calendar x@example.test/work%40example.test: not found\n  at /Users/fixture/app";
        log.add(&file, problem);
        log.add(&file, problem);
        log.add(&file, &"x".repeat(600));
        let lines = log.lines(&file);
        assert_eq!(lines.len(), LIMIT);
        assert!(lines[0].ends_with(" error 2"));
        assert!(lines[LIMIT - 2]
            .ends_with(" Calendar <address>/<address>: not found at /Users/<user>/app"));
        assert_eq!(lines.last().unwrap().len(), 525);
        assert_eq!(file.metadata()?.mode() & 0o777, 0o600);
        assert_eq!(ProblemLog::default().report(&file), log.report(&file));
        Ok(())
    }

    #[test]
    fn report_survives_a_failed_log_write() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let file = dir.path().join("absent/problems.log");
        let mut log = ProblemLog::default();
        log.add(&file, "offline");
        assert!(log.report(&file).ends_with(" offline"));
        Ok(())
    }

    #[test]
    fn command_cancellation_is_a_desktop_error_and_other_diagnostics_survive() {
        let cancelled = command_failure(b"execution error: User canceled. (-128)\n");
        let error = failure("installCommandLine", cancelled);
        assert_eq!(error["error"]["tag"], "DesktopFailed");
        assert_eq!(
            error["error"]["fields"]["message"],
            "The password was cancelled."
        );
        let denied = failure("removeCommandLine", command_failure(b"Permission denied\n"));
        assert_eq!(denied["error"]["tag"], "DesktopFailed");
        assert_eq!(denied["error"]["fields"]["message"], "Permission denied");
        assert!(!command_failure(b"").to_string().is_empty());
    }

    #[test]
    fn helper_errors_keep_the_command_even_on_shared_ipc_methods() {
        for (timed_out, tag) in [(false, "HelperFailed"), (true, "HelperTimedOut")] {
            let error = crate::eventkit::HelperError {
                command: "move".into(),
                timed_out,
                message: "Could not move event.".into(),
            };
            assert_eq!(
                failure("moveEvent", error.into()),
                json!({
                    "ok": false, "error": {"tag":tag,"fields":{"command":"move","message":"Could not move event."}}
                })
            );
        }
    }
}
