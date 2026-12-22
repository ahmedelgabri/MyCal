use crate::{iso, items, repeat::wall_shift, text, time, Range};
use anyhow::{ensure, Context, Result};
use chrono::{DateTime, Local};
use serde_json::{json, Value};
use std::{path::PathBuf, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::Mutex,
    time::{sleep, timeout},
};

pub struct Helper {
    path: PathBuf,
    cache: Mutex<Vec<(Range, Vec<Value>)>>,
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
    if text(&event, "title").trim().is_empty() {
        event["title"] = json!("(no title)")
    }
    event["sourceId"] = json!(format!("mac:{}", text(&event, "calendarId")));
    let data = event.as_object_mut().context("Invalid helper reply")?;
    data.remove("calendarId");
    if let Some(notes) = data.remove("notes") {
        data.insert("description".into(), notes);
    }
    data.retain(|_, v| {
        !v.is_null()
            && !v.as_str().is_some_and(|s| s.trim().is_empty())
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
        if let Some(value) = input {
            let mut pipe = child.stdin.take().context("Missing helper pipe")?;
            pipe.write_all(value.to_string().as_bytes()).await?;
        }
        let output = child.wait_with_output().await?;
        ensure!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr).trim()
        );
        ensure!(
            output.stdout.len() <= 32 * 1024 * 1024,
            "Helper output too large"
        );
        Ok(serde_json::from_slice(&output.stdout)?)
    }

    pub async fn read(&self, args: &[&str]) -> Result<Value> {
        if matches!(args.first(), Some(&"request-access" | &"contacts-request")) {
            return self.run(args, None).await;
        }
        timeout(Duration::from_secs(15), self.run(args, None)).await?
    }

    pub async fn contacts(&self, query: &str, limit: usize) -> Result<Value> {
        timeout(
            Duration::from_secs(15),
            self.run(&["contacts"], Some(json!({"text":query,"limit":limit}))),
        )
        .await?
    }

    pub async fn calendars(&self, ask: bool) -> Result<Value> {
        if ask {
            self.read(&["request-access"]).await?;
            self.clear().await;
        }
        let status = self.read(&["status"]).await?;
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
        self.cache.lock().await.clear()
    }

    pub async fn events(&self, range: Range) -> Result<Vec<Value>> {
        let mut cache = self.cache.lock().await;
        if let Some((_, events)) = cache
            .iter()
            .rev()
            .find(|(held, _)| held.start <= range.start && held.end >= range.end)
        {
            return Ok(events
                .iter()
                .filter(|e| range.overlaps(e))
                .cloned()
                .collect());
        }
        if self.read(&["status"]).await?["status"] != "granted" {
            return Ok(vec![]);
        }
        let raw = self
            .read(&["events", &iso(range.start)?, &iso(range.end)?])
            .await?;
        let events = items(&raw)
            .iter()
            .cloned()
            .map(normalize)
            .collect::<Result<Vec<_>>>()?;
        if cache.len() >= 4 {
            cache.remove(0);
        }
        cache.push((range, events.clone()));
        Ok(events)
    }

    pub async fn watch(&self, changed: impl Fn()) -> Result<()> {
        loop {
            let mut child = Command::new(&self.path)
                .arg("watch")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .kill_on_drop(true)
                .spawn()?;
            let mut lines = BufReader::new(child.stdout.take().context("Missing watcher")?).lines();
            while lines.next_line().await?.is_some() {
                sleep(Duration::from_millis(300)).await;
                self.clear().await;
                changed();
            }
            child.wait().await?;
            sleep(Duration::from_secs(5)).await;
            if self.read(&["status"]).await?["status"] != "granted" {
                return Ok(());
            }
        }
    }

    async fn write(&self, name: &str, request: Value) -> Result<Value> {
        let result = timeout(Duration::from_secs(15), self.run(&[name], Some(request))).await??;
        self.clear().await;
        Ok(result)
    }

    pub async fn create(&self, source: &str, data: Value) -> Result<Value> {
        let request = json!({"calendarId":source.strip_prefix("mac:").context("Missing calendar")?,"fields":fields(data,None)?});
        normalize(self.write("create", request).await?)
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
