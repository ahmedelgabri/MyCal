use crate::{iso, items, repeat::wall_shift, text, time, Range};
use anyhow::{ensure, Context, Result};
use chrono::{DateTime, Local};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    process::{Output, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Weak,
    },
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::{Mutex, OnceCell},
    time::{sleep, timeout},
};

#[derive(Default)]
struct EventCache {
    version: u64,
    ranges: Vec<(Range, Vec<Value>)>,
}

type Access = OnceCell<Result<Value, HelperError>>;

pub struct Helper {
    path: PathBuf,
    cache: Mutex<EventCache>,
    access: Mutex<Weak<Access>>,
    watching: AtomicBool,
}

// A dropped watcher (including cancellation) must never leave a usable cache behind.
struct Watching<'a>(&'a AtomicBool);
impl Drop for Watching<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Clone, Debug)]
pub struct HelperError {
    pub command: String,
    pub timed_out: bool,
    pub message: String,
}
impl std::fmt::Display for HelperError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for HelperError {}

fn deadline(command: &str) -> Duration {
    Duration::from_secs(match command {
        "location" | "places" => 30,
        "request-access" | "contacts-request" => 0,
        _ => 15,
    })
}

pub fn failed(command: &str, error: anyhow::Error) -> anyhow::Error {
    let timed_out = error.is::<tokio::time::error::Elapsed>();
    let message = if timed_out {
        format!(
            "The helper's {command} took longer than {} ms.",
            deadline(command).as_millis()
        )
    } else {
        error.to_string()
    };
    HelperError {
        command: command.to_owned(),
        timed_out,
        message,
    }
    .into()
}

fn check_exit(output: &Output) -> Result<()> {
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let reason = stderr.trim();
        ensure!(
            !reason.is_empty(),
            "Calendar helper exited with {}.",
            output.status
        );
        anyhow::bail!("{reason}");
    }
    Ok(())
}

// Bound both streams while draining them. Returning early drops and kills the helper,
// including for permission prompts, which otherwise have no deadline.
async fn bounded(stream: impl AsyncRead + Unpin) -> std::io::Result<Vec<u8>> {
    const LIMIT: u64 = 32 * 1024 * 1024;
    let mut bytes = vec![];
    stream.take(LIMIT + 1).read_to_end(&mut bytes).await?;
    if bytes.len() as u64 > LIMIT {
        return Err(std::io::Error::other("Helper output too large"));
    }
    Ok(bytes)
}

fn optional(value: &Value, key: &str, check: fn(&Value) -> bool) -> bool {
    value.get(key).is_none_or(check)
}

fn list(value: &Value, check: fn(&Value) -> bool) -> bool {
    value.as_array().is_some_and(|rows| rows.iter().all(check))
}

fn response(value: &Value) -> bool {
    matches!(
        value.as_str(),
        Some("pending" | "accepted" | "declined" | "maybe")
    )
}

fn contact(value: &Value) -> bool {
    value["email"].is_string() && optional(value, "name", Value::is_string)
}

fn helper_event(value: &Value) -> bool {
    !text(value, "id").is_empty()
        && ["title", "start", "end", "calendarId"]
            .iter()
            .all(|key| value[*key].is_string())
        && ["busy", "allDay", "recurring", "editable"]
            .iter()
            .all(|key| value[*key].is_boolean())
        && ["uid", "notes", "location", "url"]
            .iter()
            .all(|key| optional(value, key, Value::is_string))
        && optional(value, "response", response)
        && optional(value, "reminders", |v| list(v, Value::is_number))
        && optional(value, "guests", |guests| {
            list(guests, |g| {
                contact(g)
                    && response(&g["response"])
                    && optional(g, "self", Value::is_boolean)
                    && optional(g, "organizer", Value::is_boolean)
            })
        })
}

fn rule(value: &Value) -> bool {
    matches!(text(value, "unit"), "day" | "week" | "month" | "year")
        && value["interval"].is_number()
        && optional(value, "weekdays", |v| list(v, Value::is_number))
        && optional(value, "monthly", |v| {
            v["week"].is_number() && v["weekday"].is_number()
        })
        && optional(value, "until", Value::is_string)
        && optional(value, "count", Value::is_number)
}

fn decode(command: &str, bytes: &[u8]) -> Result<Value> {
    let reply: Value = serde_json::from_slice(bytes)?;
    let valid = match command {
        "status" | "request-access" | "contacts-request" | "contacts-status" | "location" => {
            matches!(
                text(&reply, "status"),
                "granted" | "notDetermined" | "writeOnly" | "denied" | "unsupported"
            ) && (command != "location"
                || (optional(&reply, "latitude", Value::is_number)
                    && optional(&reply, "longitude", Value::is_number)))
        }
        "calendars" => list(&reply, |c| {
            ["id", "title", "source", "color"]
                .iter()
                .all(|key| c[*key].is_string())
                && c["writable"].is_boolean()
        }),
        "contacts" => list(&reply, contact),
        "places" => list(&reply, |p| {
            p["title"].is_string() && p["subtitle"].is_string()
        }),
        "events" => list(&reply, helper_event),
        "create" | "update" | "move" => helper_event(&reply),
        "rule" => reply["other"].is_boolean() && optional(&reply, "rule", rule),
        _ => true,
    };
    ensure!(valid, "Unexpected fields.");
    Ok(reply)
}

fn fields(mut value: Value, previous: Option<&Value>) -> Result<Value> {
    let data = value.as_object_mut().context("Missing fields")?;
    let notes = data.remove("description");
    if previous.is_none() || previous.and_then(|v| v.get("description")) != notes.as_ref() {
        data.insert("notes".into(), notes.unwrap_or(json!("")));
    }
    if data.get("repeat") == Some(&Value::Null) {
        data.remove("repeat");
        data.insert("stopRepeating".into(), json!(true));
    }
    Ok(value)
}

fn normalize(mut event: Value) -> Result<Value> {
    let start = time(text(&event, "start"))?;
    let end = time(text(&event, "end"))?;
    if event["allDay"] == true {
        let date = |t| {
            DateTime::from_timestamp_millis(t)
                .map(|d| d.with_timezone(&Local).date_naive())
                .context("Invalid day")
        };
        event["start"] = json!(date(start)?.to_string());
        event["end"] = json!(date(end - 1000)?
            .succ_opt()
            .context("Invalid end")?
            .to_string());
    } else {
        event["start"] = json!(iso(start)?);
        event["end"] = json!(iso(end)?);
    }
    if text(&event, "title").is_empty() {
        event["title"] = json!("(no title)")
    }
    event["sourceId"] = json!(format!("mac:{}", text(&event, "calendarId")));
    let data = event.as_object_mut().context("Invalid helper reply")?;
    data.remove("calendarId");
    if let Some(notes) = data.remove("notes") {
        data.insert("description".into(), notes);
    }
    data.retain(|key, v| {
        matches!(
            key.as_str(),
            "id" | "uid"
                | "sourceId"
                | "title"
                | "start"
                | "end"
                | "allDay"
                | "busy"
                | "response"
                | "guests"
                | "reminders"
                | "recurring"
                | "editable"
                | "location"
                | "description"
                | "url"
        ) && !v.is_null()
            && !v.as_str().is_some_and(str::is_empty)
            && !v.as_array().is_some_and(Vec::is_empty)
    });
    Ok(event)
}

pub fn identifier(id: &str) -> Result<&str> {
    id.rsplit_once('@')
        .map(|(key, _)| key)
        .filter(|s| !s.is_empty())
        .context("Missing EventKit identifier")
}

impl Helper {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            cache: Mutex::default(),
            access: Mutex::default(),
            watching: AtomicBool::new(false),
        }
    }

    async fn run(&self, args: &[&str], input: Option<Value>) -> Result<Value> {
        let mut child = Command::new(&self.path)
            .args(args)
            .stdin(if input.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        let stdin = child.stdin.take();
        let write = async move {
            if let (Some(mut pipe), Some(value)) = (stdin, input) {
                if let Err(error) = pipe.write_all(value.to_string().as_bytes()).await {
                    if error.kind() != std::io::ErrorKind::BrokenPipe {
                        return Err(error);
                    }
                }
            }
            Ok::<_, std::io::Error>(())
        };
        // If the helper refuses a write before reading stdin, keep its reason, not Broken pipe.
        let stdout = child.stdout.take().context("Missing helper output")?;
        let stderr = child.stderr.take().context("Missing helper diagnostics")?;
        let (_, status, stdout, stderr) =
            tokio::try_join!(write, child.wait(), bounded(stdout), bounded(stderr))?;
        let output = Output {
            status,
            stdout,
            stderr,
        };
        check_exit(&output)?;
        let command = args.first().copied().unwrap_or_default();
        decode(command, &output.stdout)
            .map_err(|error| anyhow::anyhow!("MyCal cannot read the helper's {command}: {error}"))
    }

    async fn call(&self, args: &[&str], input: Option<Value>) -> Result<Value> {
        let command = *args.first().context("Missing helper command")?;
        let run = self.run(args, input);
        let limit = deadline(command);
        let result = if limit.is_zero() {
            run.await
        } else {
            timeout(limit, run).await.unwrap_or_else(|e| Err(e.into()))
        };
        result.map_err(|e| failed(command, e))
    }

    pub async fn read(&self, args: &[&str]) -> Result<Value> {
        self.call(args, None).await
    }

    pub async fn contacts(&self, query: &str, limit: usize) -> Result<Value> {
        self.call(&["contacts"], Some(json!({"text":query,"limit":limit})))
            .await
    }

    // The test locator uses the same protocol as Electron's fake helper. The real one
    // must use the app process, not the helper's Location Services identity.
    pub async fn place(&self, ask: bool) -> Result<Value> {
        let found = self
            .read(&["location", if ask { "ask" } else { "read" }])
            .await?;
        let mut place = json!({"access":found["status"]});
        for key in ["latitude", "longitude"] {
            if let Some(value) = found.get(key) {
                place[key] = value.clone();
            }
        }
        Ok(place)
    }

    // Share only a currently running probe. Never serve a cached range on the
    // strength of an earlier launch's permission or a probe before a prompt.
    async fn status(&self) -> Result<Value> {
        let probe = {
            let mut active = self.access.lock().await;
            match active.upgrade() {
                Some(cell) if cell.get().is_none() => cell,
                _ => {
                    let cell = Arc::new(OnceCell::new());
                    *active = Arc::downgrade(&cell);
                    cell
                }
            }
        };
        probe
            .get_or_init(|| async {
                self.read(&["status"]).await.map_err(|e| HelperError {
                    command: "status".into(),
                    timed_out: e.downcast_ref::<HelperError>().is_some_and(|e| e.timed_out),
                    message: e.to_string(),
                })
            })
            .await
            .clone()
            .map_err(Into::into)
    }

    pub async fn calendars(&self, ask: bool) -> Result<Value> {
        if ask {
            self.clear().await;
            self.read(&["request-access"]).await?;
            *self.access.lock().await = Weak::new();
        }
        let status = self.status().await?;
        let mut list = vec![];
        if status["status"] == "granted" {
            for c in items(&self.read(&["calendars"]).await?) {
                list.push(json!({"id":format!("mac:{}",text(c,"id")),"title":c["title"],"account":c["source"],"color":c["color"],"writable":c["writable"]}));
            }
        } else {
            self.clear().await;
        }
        Ok(json!({"access":status["status"],"calendars":list}))
    }

    pub async fn clear(&self) {
        let mut cache = self.cache.lock().await;
        cache.version += 1;
        cache.ranges.clear();
    }

    pub async fn events(&self, range: Range) -> Result<Vec<Value>> {
        if self.status().await?["status"] != "granted" {
            self.clear().await;
            return Ok(vec![]);
        }
        let version = {
            let cache = self.cache.lock().await;
            if self.watching.load(Ordering::Acquire) {
                if let Some((held, events)) = cache
                    .ranges
                    .iter()
                    .rev()
                    .find(|(held, _)| held.start <= range.start && held.end >= range.end)
                {
                    if *held == range {
                        return Ok(events.clone());
                    }
                    return Ok(events
                        .iter()
                        .filter(|e| range.overlaps(e))
                        .cloned()
                        .collect());
                }
            }
            cache.version
        };
        let raw = self
            .read(&["events", &iso(range.start)?, &iso(range.end)?])
            .await?;
        let events = items(&raw)
            .iter()
            .cloned()
            .map(normalize)
            .collect::<Result<Vec<_>>>()
            .map_err(|e| failed("events", e))?;
        let mut cache = self.cache.lock().await;
        if self.watching.load(Ordering::Acquire) && cache.version == version {
            cache
                .ranges
                .retain(|(old, _)| old.start < range.start || old.end > range.end);
            if cache.ranges.len() >= 8 {
                cache.ranges.remove(0);
            }
            cache.ranges.push((range, events.clone()));
        }
        Ok(events)
    }

    async fn watch_once(&self, changed: &impl Fn()) -> Result<()> {
        let mut child = Command::new(&self.path)
            .arg("watch")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        let mut lines = BufReader::new(child.stdout.take().context("Missing watcher")?).lines();
        self.clear().await;
        self.watching.store(true, Ordering::Release);
        let _watching = Watching(&self.watching);
        // Waiting normally closes stdin, which tells the helper to quit. Hold it open
        // while draining diagnostics alongside the change notifications.
        let _stdin = child.stdin.take();
        let notifications = async {
            let mut pending = false;
            loop {
                tokio::select! {
                    line = lines.next_line() => {
                        if line?.is_none() { break; }
                        self.clear().await;
                        pending = true;
                    }
                    _ = sleep(Duration::from_millis(300)), if pending => {
                        changed();
                        pending = false;
                    }
                }
            }
            Ok::<_, std::io::Error>(())
        };
        let (_, output) = tokio::try_join!(notifications, child.wait_with_output())?;
        check_exit(&output)
    }

    pub async fn watch(&self, changed: impl Fn(), problem: impl Fn(&str)) -> Result<()> {
        self.watch_with_delay(Duration::from_secs(5), changed, problem)
            .await
    }

    async fn watch_with_delay(
        &self,
        delay: Duration,
        changed: impl Fn(),
        problem: impl Fn(&str),
    ) -> Result<()> {
        let mut retrying_early_exit = false;
        loop {
            let started = tokio::time::Instant::now();
            if let Err(e) = self.watch_once(&changed).await {
                problem(&e.to_string());
            }
            self.clear().await;
            changed();
            // Retry one early crash with confirmed permission, but don't get stuck
            // respawning a helper that exits immediately. A later calendars() can retry.
            let early = started.elapsed() < Duration::from_secs(5);
            if early && retrying_early_exit {
                return Ok(());
            }
            retrying_early_exit = early;
            loop {
                sleep(delay).await;
                match self.status().await {
                    Ok(status) if status["status"] == "granted" => break,
                    Ok(_) => return Ok(()),
                    Err(e) => problem(&e.to_string()),
                }
            }
        }
    }

    async fn write(&self, name: &str, request: Value) -> Result<Value> {
        let result = self.call(&[name], Some(request)).await;
        // Even a lost reply can follow a successful write.
        self.clear().await;
        result
    }

    pub async fn create(&self, source: &str, data: Value) -> Result<Value> {
        let request = json!({"calendarId":source.strip_prefix("mac:").context("Missing calendar")?,"fields":fields(data,None)?});
        normalize(self.write("create", request).await?).map_err(|e| failed("create", e))
    }

    pub async fn update(&self, change: &Value) -> Result<Value> {
        let previous = &change["previous"];
        let next = &change["fields"];
        let shift = |name| {
            if change["scope"] == "all" {
                wall_shift(previous, next, name)
            } else {
                Ok(0)
            }
        };
        self.write("update",json!({"eventId":identifier(text(change,"id"))?,"occurrenceStart":previous["start"],"scope":change["scope"],"fields":fields(next.clone(),Some(previous))?,"startShift":shift("start")?,"endShift":shift("end")?})).await
    }

    pub async fn delete(&self, id: &str, start: &str, scope: &str) -> Result<Value> {
        self.write(
            "delete",
            json!({"eventId":identifier(id)?,"occurrenceStart":start,"scope":scope}),
        )
        .await
    }

    pub async fn move_event(&self, id: &str, start: &str, source: &str) -> Result<Value> {
        self.write("move",json!({"eventId":identifier(id)?,"occurrenceStart":start,"calendarId":source.strip_prefix("mac:").context("Missing calendar")?})).await
    }

    pub async fn color(&self, source: &str, color: &str) -> Result<Value> {
        self.write("set-color",json!({"calendarId":source.strip_prefix("mac:").context("Missing calendar")?,"color":color})).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt};

    fn fixture(script: &str) -> Result<(tempfile::TempDir, Helper)> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("helper");
        fs::write(
            &path,
            format!("#!/bin/sh\ncd \"${{0%/*}}\" || exit 1\n{script}\n"),
        )?;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700))?;
        Ok((dir, Helper::new(path)))
    }

    #[tokio::test]
    async fn broken_pipe_is_harmless_on_success_but_bad_replies_fail_with_the_command() -> Result<()>
    {
        let (_dir, helper) = fixture("echo '[]'")?;
        assert_eq!(
            helper.contacts(&"x".repeat(4 * 1024 * 1024), 8).await?,
            json!([])
        );
        let (_dir, helper) = fixture(r#"echo '{"status":"later"}'"#)?;
        let error = helper.calendars(false).await.unwrap_err();
        let failure = error.downcast_ref::<HelperError>().unwrap();
        assert_eq!(failure.command, "status");
        assert!(failure.message.contains("MyCal cannot read"));
        for (command, invalid) in [
            ("events", json!([{"id":"a@1"}])),
            ("contacts", json!([{"email":false}])),
            ("calendars", json!([{"id":"x"}])),
            ("rule", json!({"other":false,"rule":{"unit":"day"}})),
            ("places", json!([{"title":"A"}])),
        ] {
            assert!(decode(command, &serde_json::to_vec(&invalid)?).is_err());
        }
        Ok(())
    }

    #[tokio::test]
    async fn location_has_a_deadline_and_preserves_a_fake_fix_only_when_supplied() -> Result<()> {
        let (_dir, helper) = fixture(
            r#"
case "$2" in
   ask) echo '{"status":"granted","latitude":1.2,"longitude":3.4}' ;;
   read) echo '{"status":"notDetermined"}' ;;
esac"#,
        )?;
        assert_eq!(
            helper.place(false).await?,
            json!({"access":"notDetermined"})
        );
        assert_eq!(
            helper.place(true).await?,
            json!({"access":"granted","latitude":1.2,"longitude":3.4})
        );
        assert_eq!(deadline("location"), Duration::from_secs(30));
        assert_eq!(deadline("places"), Duration::from_secs(30));
        assert_eq!(deadline("events"), Duration::from_secs(15));
        assert!(deadline("contacts-request").is_zero());
        assert!(deadline("request-access").is_zero());
        Ok(())
    }

    #[test]
    fn normalizes_both_mac_all_day_endings_and_drops_empty_optional_fields() -> Result<()> {
        let start = iso(time("2026-11-20")?)?;
        let midnight = time("2026-11-21")?;
        for end in [midnight - 1000, midnight] {
            let event = normalize(json!({
                "id":"one@123", "calendarId":"home", "title":"", "start":start, "end":iso(end)?,
                "allDay":true,"busy":false,"recurring":false,"editable":true,"notes":"details",
                "uid":"", "location":"", "guests":[], "reminders":[], "extra":true
            }))?;
            assert_eq!(
                event,
                json!({
                    "id":"one@123", "sourceId":"mac:home", "title":"(no title)", "start":"2026-11-20", "end":"2026-11-21",
                    "allDay":true,"busy":false,"recurring":false,"editable":true,"description":"details"
                })
            );
        }
        Ok(())
    }

    #[tokio::test]
    async fn concurrent_callers_share_a_status_probe_not_a_stale_grant() -> Result<()> {
        let (dir, helper) = fixture(
            r#"
case "$1" in
  status) echo probe >> calls; sleep 0.05; echo '{"status":"denied"}' ;;
  *) exit 1 ;;
esac"#,
        )?;
        let range = Range::parse("2026-01-01", "2026-01-02")?;
        let (events, calendars) = tokio::join!(helper.events(range), helper.calendars(false));
        assert!(events?.is_empty());
        assert_eq!(calendars?, json!({"access":"denied", "calendars":[]}));
        assert_eq!(fs::read_to_string(dir.path().join("calls"))?, "probe\n");
        helper.events(range).await?;
        assert_eq!(
            fs::read_to_string(dir.path().join("calls"))?,
            "probe\nprobe\n"
        );
        Ok(())
    }

    #[tokio::test]
    async fn watcher_reports_only_after_a_burst_settles() -> Result<()> {
        let (_dir, helper) = fixture("echo changed; echo changed; echo changed; read -r line")?;
        let (send, mut receive) = tokio::sync::mpsc::unbounded_channel();
        let changed = || {
            send.send(()).unwrap();
        };
        tokio::select! {
            _ = helper.watch_once(&changed) => panic!("watcher stopped"),
            _ = async {
                assert_eq!(timeout(Duration::from_secs(3), receive.recv()).await.unwrap(), Some(()));
                assert!(timeout(Duration::from_millis(450), receive.recv()).await.is_err());
            } => ()
        }
        Ok(())
    }

    #[tokio::test]
    async fn a_refusal_before_reading_stdin_preserves_the_reason_and_command() -> Result<()> {
        let (_dir, helper) = fixture("echo 'No calendar access' >&2; exit 1")?;
        let error = helper
            .write("create", json!({"notes":"x".repeat(1024 * 1024)}))
            .await
            .unwrap_err();
        let failure = error.downcast_ref::<HelperError>().unwrap();
        assert_eq!(failure.command, "create");
        assert!(!failure.timed_out);
        assert_eq!(failure.message, "No calendar access");
        let (_dir, helper) = fixture("echo '{}'")?;
        assert!(helper
            .read(&["events"])
            .await
            .unwrap_err()
            .is::<HelperError>());
        Ok(())
    }

    #[tokio::test]
    async fn watcher_does_not_loop_forever_on_an_early_exit() -> Result<()> {
        let (dir, helper) = fixture(
            r#"
case "$1" in
   status) echo '{"status":"granted"}' ;;
   watch) echo watch >> calls; exit 1 ;;
esac"#,
        )?;
        timeout(
            Duration::from_secs(3),
            helper.watch_with_delay(Duration::from_millis(1), || {}, |_| {}),
        )
        .await??;
        assert_eq!(
            fs::read_to_string(dir.path().join("calls"))?,
            "watch\nwatch\n"
        );
        Ok(())
    }

    #[tokio::test]
    async fn watcher_recovers_but_cached_events_require_both_a_watcher_and_access() -> Result<()> {
        let (dir, helper) = fixture(
            r#"
case "$1" in
  watch)
    if [ ! -f crashed ]; then : > crashed; echo 'Watcher crashed' >&2; exit 1; fi
    : > ready
    read -r line ;;
  status)
    if [ -f denied ]; then echo '{"status":"denied"}'; else echo '{"status":"granted"}'; fi ;;
  events) cat events ;;
esac"#,
        )?;
        let events = dir.path().join("events");
        let denied = dir.path().join("denied");
        let range = Range::parse("2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z")?;
        let one = r#"[{"id":"a@1","calendarId":"home","title":"event","allDay":false,"busy":true,"recurring":false,"editable":true,"start":"2026-01-01T10:00:00Z","end":"2026-01-01T11:00:00Z"}]"#;
        fs::write(&events, one)?;
        let reported = AtomicBool::new(false);
        let check = async {
            while !dir.path().join("ready").exists() {
                sleep(Duration::from_millis(5)).await;
            }
            assert!(reported.load(Ordering::Acquire));
            assert_eq!(helper.events(range).await?.len(), 1);
            fs::write(&events, "[]")?;
            assert_eq!(helper.events(range).await?.len(), 1);
            fs::write(&denied, "")?;
            assert!(helper.events(range).await?.is_empty());
            fs::remove_file(denied)?;
            assert!(helper.events(range).await?.is_empty());
            Ok::<_, anyhow::Error>(())
        };
        tokio::select! {
            _ = helper.watch_with_delay(Duration::from_millis(1), || {}, |message| reported.store(message == "Watcher crashed", Ordering::Release)) => panic!("watcher stopped"),
            result = timeout(Duration::from_secs(5), check) => result??,
        }
        // Cancelling the watch must bypass the cached empty range.
        fs::write(&events, one)?;
        assert_eq!(helper.events(range).await?.len(), 1);
        fs::write(&events, "[]")?;
        assert!(helper.events(range).await?.is_empty());
        Ok(())
    }

    #[test]
    fn series_changes_preserve_rich_notes_and_occurrence_identity() -> Result<()> {
        let previous = json!({"description":"rich"});
        assert_eq!(
            fields(json!({"description":"rich","repeat":null}), Some(&previous))?,
            json!({"stopRepeating":true})
        );
        assert_eq!(fields(json!({}), Some(&previous))?, json!({"notes":""}));
        assert_eq!(identifier("user@example.test@1234")?, "user@example.test");
        Ok(())
    }
}
