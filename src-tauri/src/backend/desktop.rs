use super::*;
use std::process::Command;

fn ready(version: &str) -> Value {
    json!({"version":version,"url":format!("https://github.com/ahmedelgabri/MyCal/releases/tag/v{version}")})
}

impl Backend {
    pub(super) async fn ask(&self, op: &str, value: Value) -> Result<Value> {
        let service = self.app.state::<Service>();
        let id = service.next_id.fetch_add(1, Ordering::Relaxed);
        let (send, receive) = tokio::sync::oneshot::channel();
        service.pending.lock().unwrap().insert(id, send);
        native(&self.app, json!({"op":op,"id":id,"value":value}));
        let result = tokio::time::timeout(
            Duration::from_secs(if op == "choose" { 600 } else { 30 }),
            receive,
        )
        .await;
        service.pending.lock().unwrap().remove(&id);
        result??.map_err(anyhow::Error::msg)
    }

    pub(super) fn browse(&self, url: &str) -> Result<()> {
        ensure!(external(&self.app, &url.parse()?, true), "Cannot open link");
        Ok(())
    }

    pub(super) fn problem(&self, message: &str) {
        static WRITER: Mutex<()> = Mutex::new(());
        let _lock = WRITER.lock().unwrap();
        let clean = regex::Regex::new(r#"[^\s"'<>/:]+(?:@|%40)[^\s"'<>/:]+"#)
            .unwrap()
            .replace_all(message, "<address>");
        let clean = regex::Regex::new(r#"/Users/[^/\s"'<>]+"#)
            .unwrap()
            .replace_all(&clean, "/Users/<user>");
        let line: String = clean
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(500)
            .collect();
        let file = self.profile.root.join("problems.log");
        let old = fs::read_to_string(&file).unwrap_or_default();
        let mut lines: Vec<_> = old.lines().rev().take(49).collect();
        lines.reverse();
        let entry = format!("{} {line}", Utc::now().to_rfc3339());
        lines.push(&entry);
        if let Err(e) = fs::write(file, format!("{}\n", lines.join("\n"))) {
            eprintln!("Cannot record problem: {e}")
        }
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
        let mut report = format!(
            "MyCal Next: {}\nCommit: {}\nTauri: {}\nPackaged: {}\nChip: {}\n",
            env!("CARGO_PKG_VERSION"),
            option_env!("MAIN_VITE_COMMIT").unwrap_or("local build"),
            tauri::VERSION,
            !cfg!(debug_assertions),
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
        let problems =
            fs::read_to_string(self.profile.root.join("problems.log")).unwrap_or_default();
        report.push_str(&format!("Mac calendar access: {}\nMac calendars: {}\nSync: {}\nChanges waiting to be sent: {waiting}\nOpened at login: {}\n\nRecent problems\n{problems}",text(&mac,"access"),items(&mac["calendars"]).len(),text(&sync,"state"),self.login.load(Ordering::Acquire)));
        self.copy(&report).await?;
        self.notify(
            "notice",
            json!("Debug info copied. It holds no events, calendar names or addresses."),
        );
        Ok(())
    }

    pub(super) fn command_line(&self, name: &str) -> Result<Value> {
        let dir = "/usr/local/bin";
        let result = |state: &str| json!({"state":state,"dir":dir});
        if self.testing || cfg!(debug_assertions) {
            return Ok(result("unavailable"));
        }
        let own = self
            .app
            .path()
            .resource_dir()?
            .join("bin/mycal-next")
            .canonicalize()?;
        let link = PathBuf::from(dir).join("mycal-next");
        let points_to = |file: &std::path::Path| file.canonicalize().is_ok_and(|p| p == own);
        if points_to(std::path::Path::new("/opt/homebrew/bin/mycal-next")) {
            return Ok(result("homebrew"));
        }
        let installed = points_to(&link);
        let command = match (name, installed) {
            ("installCommandLine", false) => {
                ensure!(
                    link.symlink_metadata().is_err(),
                    "Another mycal-next is in {dir}; MyCal leaves it as it is."
                );
                format!(
                    "mkdir -p {dir} && ln -s '{}' {dir}/mycal-next",
                    own.to_string_lossy().replace('\'', "'\\''")
                )
            }
            ("removeCommandLine", true) if link.is_symlink() => format!("rm {dir}/mycal-next"),
            _ => return Ok(result(if installed { "installed" } else { "none" })),
        };
        let code =
            "on run argv\n do shell script (item 1 of argv) with administrator privileges\nend run";
        ensure!(
            Command::new("/usr/bin/osascript")
                .args(["-e", code, "--", &command])
                .status()?
                .success(),
            "Could not change the command."
        );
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
        updates::version(&self.app)
            .as_deref()
            .map(ready)
            .unwrap_or_default()
    }

    pub(super) async fn check_updates(&self) -> Result<Value> {
        if !updates::enabled(&self.app) {
            return Ok(json!("unavailable"));
        }
        let _one = self.checking.lock().await;
        if let Some(version) = updates::version(&self.app) {
            return Ok(ready(&version));
        }
        let result = tokio::time::timeout(Duration::from_secs(120), updates::download(&self.app))
            .await
            .context("Update check timed out.")?
            .context("MyCal could not download the update.")?;
        if let Some(version) = result {
            native(&self.app, json!({"op":"update","value":version}));
            self.notify("updates:downloaded", Value::Null);
            return Ok(ready(&version));
        }
        Ok(Value::Null)
    }

    pub(super) fn restart(&self) {
        if !self.testing && updates::version(&self.app).is_some() {
            updates::restart(&self.app);
            crate::event(&self.app, "quit")
        }
    }
}
