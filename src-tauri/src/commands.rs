use crate::{digest, text, time, Range, COMMAND};
use anyhow::{bail, ensure, Context, Result};
use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, SecondsFormat, TimeZone};
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    fs,
    future::Future,
    os::unix::fs::{FileTypeExt, PermissionsExt},
    path::Path,
    sync::LazyLock,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{UnixListener, UnixStream},
};
use url::Url;

// A misdirected command must fail even when a socket override points at the Electron app.
#[derive(Deserialize, Debug)]
#[serde(tag = "nextCommand", rename_all = "lowercase")]
pub enum Request {
    Open {
        link: String,
    },
    Calendars,
    Events {
        from: String,
        to: String,
        refresh: bool,
        #[serde(flatten)]
        filter: Filter,
    },
    Next {
        refresh: bool,
        #[serde(flatten)]
        filter: Filter,
    },
}

#[derive(Default, Deserialize, Debug)]
#[serde(default)]
pub struct Filter {
    calendars: Vec<String>,
    skip: Vec<String>,
}

pub fn bind(path: &Path) -> Result<UnixListener> {
    if let Ok(meta) = path.symlink_metadata() {
        ensure!(
            meta.file_type().is_socket(),
            "The command path is not a socket."
        );
        match std::os::unix::net::UnixStream::connect(path) {
            Err(e) if e.kind() == std::io::ErrorKind::ConnectionRefused => fs::remove_file(path)?,
            _ => bail!("The command socket is already in use."),
        }
    }
    let listener = UnixListener::bind(path)?;
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    Ok(listener)
}

async fn read(stream: &mut UnixStream, timeout: Duration) -> Result<Request> {
    let mut buffer = vec![];
    let mut reader = BufReader::new(stream.take(65537));
    tokio::time::timeout(timeout, reader.read_until(b'\n', &mut buffer))
        .await
        .context("The request timed out.")??;
    if buffer.last() == Some(&b'\n') {
        buffer.pop();
    }
    ensure!(buffer.len() <= 65536, "The request is too long.");
    let request = serde_json::from_slice(&buffer)
        .map_err(|_| anyhow::anyhow!("MyCal does not know this request."))?;
    if let Request::Open { link } = &request {
        ensure!(valid_link(link), "This is no link to an event in MyCal.");
    }
    Ok(request)
}

pub async fn listen<F, Fut>(listener: UnixListener, answer: F) -> Result<()>
where
    F: Fn(Request) -> Fut + Clone + Send + 'static,
    Fut: Future<Output = Result<Value>> + Send + 'static,
{
    loop {
        let (mut socket, _) = match listener.accept().await {
            Ok(client) => client,
            Err(error) => {
                // An aborted connection or a temporary resource limit must not stop the service.
                eprintln!("The socket for {} failed: {error}", crate::COMMAND);
                tokio::time::sleep(Duration::from_millis(200)).await;
                continue;
            }
        };
        let answer = answer.clone();
        tokio::spawn(async move {
            let reply = match read(&mut socket, Duration::from_secs(10)).await {
                Ok(request) => answer(request).await,
                Err(error) => Err(error),
            }
            .unwrap_or_else(|e| json!({"ok":false,"error":e.to_string()}));
            let _ = socket.write_all(format!("{reply}\n").as_bytes()).await;
        });
    }
}

pub fn valid_link(link: &str) -> bool {
    let Ok(url) = Url::parse(link) else {
        return false;
    };
    // URLSearchParams.get in the window reads the first occurrence, not the last.
    let param = |name: &str| url.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v);
    url.scheme() == COMMAND
        && url.host_str() == Some("event")
        && ["source", "id"]
            .iter()
            .all(|key| param(key).is_some_and(|s| !s.is_empty()))
        && param("start").is_some_and(|s| time(&s).is_ok() || timestamp(&s).is_some())
}

pub fn link(event: &Value) -> String {
    let mut url = Url::parse(&format!("{COMMAND}://event")).unwrap();
    url.query_pairs_mut()
        .append_pair("source", text(event, "sourceId"))
        .append_pair("id", text(event, "id"))
        .append_pair("start", text(event, "start"));
    url.into()
}

fn secure_url(s: &str) -> Option<Url> {
    Url::parse(s)
        .ok()
        .filter(|u| u.scheme() == "https" && u.username().is_empty() && u.password().is_none())
}

pub fn meeting_app(url: &str) -> Option<&'static str> {
    let parsed = secure_url(url)?;
    let host = parsed.host_str()?;
    if ["support.", "status.", "docs.", "blog.", "help."]
        .iter()
        .any(|prefix| host.starts_with(prefix))
    {
        return None;
    }
    [
        ("meet.google.com", "Google Meet"),
        ("zoom.us", "Zoom"),
        ("zoom.com", "Zoom"),
        ("teams.microsoft.com", "Microsoft Teams"),
        ("teams.live.com", "Microsoft Teams"),
        ("webex.com", "Webex"),
        ("whereby.com", "Whereby"),
        ("facetime.apple.com", "FaceTime"),
    ]
    .into_iter()
    .find_map(|(known, name)| {
        let prefix = host.strip_suffix(known)?;
        (prefix.is_empty() || prefix.ends_with('.')).then_some(name)
    })
}

pub fn meeting(event: &Value) -> Option<String> {
    static LINKS: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"(?i)https://[^\s<>"')\]}]+"#).unwrap());
    if let Some(attached) = secure_url(text(event, "videoUrl").trim()) {
        return Some(attached.into());
    }
    let invite = format!("{} {}", text(event, "location"), text(event, "description"));
    LINKS.find_iter(&invite).find_map(|m| {
        let decoded = m.as_str().replace("&amp;", "&");
        let url = decoded.trim_end_matches(['.', ',', ';', ':', '!', '?']);
        meeting_app(url).map(|_| url.to_owned())
    })
}

pub fn listed(mut events: Vec<Value>) -> Vec<Value> {
    events.retain(|e| {
        e["response"] != "declined" && e["workingLocation"].is_null() && e["blockOf"].is_null()
    });
    events.sort_by_cached_key(|e| {
        (
            e["allDay"] != true,
            time(text(e, "start")).unwrap_or_default(),
        )
    });
    let mut positions = HashMap::new();
    let mut result = vec![];
    for e in events {
        let key = if let Some(uid) = e["uid"].as_str() {
            format!("uid:{uid}|{}|{}", text(&e, "start"), text(&e, "end"))
        } else {
            format!("id:{}/{}", text(&e, "sourceId"), text(&e, "id"))
        };
        let pos = *positions.entry(key).or_insert(result.len());
        if pos == result.len() {
            result.push(e)
        } else {
            result[pos] = e
        }
    }
    result
}

fn short(source: &str) -> String {
    digest(source)[..10].into()
}

pub fn calendars(saved: &[Value]) -> Value {
    // Match the window's map: last value, first position. Never emit private source metadata.
    let mut rows = vec![];
    let mut positions = HashMap::new();
    for calendar in saved {
        let Some(source) = calendar["sourceId"].as_str() else {
            continue;
        };
        let mut row =
            json!({"calendarId":short(source),"title":calendar["title"],"color":calendar["color"]});
        if let Some(account) = calendar["account"].as_str() {
            row["account"] = json!(account);
        }
        let pos = *positions.entry(source).or_insert(rows.len());
        if pos == rows.len() {
            rows.push(row);
        } else {
            rows[pos] = row;
        }
    }
    json!({"ok":true,"calendars":rows})
}

fn command_event(event: &Value, calendar: &Value) -> Result<Value> {
    let local = |key: &str| -> Result<String> {
        let value = text(event, key);
        if event["allDay"] == true {
            return Ok(value.to_owned());
        }
        Ok(timestamp(value)
            .context("Invalid event time")?
            .to_rfc3339_opts(SecondsFormat::Secs, false))
    };
    let color = calendar["color"].as_str().unwrap_or("#8e8e93");
    let mut row = json!({
        "id":event["id"], "title":event["title"], "calendar":text(calendar,"title"),
        "calendarId":short(text(event,"sourceId")), "calendarColor":color,
        "color":event["color"].as_str().unwrap_or(color), "allDay":event["allDay"],
        "start":local("start")?, "end":local("end")?, "link":link(event)
    });
    if let Some(url) = meeting(event) {
        row["meeting"] = json!(url)
    }
    if !text(event, "location").is_empty() {
        row["location"] = event["location"].clone()
    }
    Ok(row)
}

// A repeated wall clock time means its first occurrence. A skipped one advances by
// the length of the gap, as Date does, including when a transition is at midnight.
pub fn wall_time<T: TimeZone>(zone: &T, at: NaiveDateTime) -> Option<DateTime<T>> {
    zone.from_local_datetime(&at).earliest().or_else(|| {
        let previous = zone
            .from_local_datetime(&at.checked_sub_days(chrono::Days::new(1))?)
            .earliest()?;
        previous.checked_add_signed(chrono::TimeDelta::days(1))
    })
}

pub fn midnight(day: NaiveDate) -> Option<DateTime<Local>> {
    wall_time(&Local, day.and_hms_opt(0, 0, 0)?)
}

pub fn timestamp(s: &str) -> Option<DateTime<Local>> {
    if let Ok(at) = DateTime::parse_from_rfc3339(s) {
        return Some(at.with_timezone(&Local));
    }
    // ISO also permits minute precision and compact offsets; no offset means local time.
    let mut normalized = s.to_owned();
    if matches!(s.as_bytes().get(10), Some(b' ' | b't')) {
        normalized.replace_range(10..11, "T");
    }
    if s.as_bytes()
        .get(16)
        .is_some_and(|c| matches!(c, b'Z' | b'z' | b'+' | b'-'))
        && normalized.is_char_boundary(16)
    {
        normalized.insert_str(16, ":00");
    }
    if let Ok(at) = DateTime::parse_from_str(&normalized, "%Y-%m-%dT%H:%M:%S%.f%#z") {
        return Some(at.with_timezone(&Local));
    }
    let local = ["%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S%.f"]
        .iter()
        .find_map(|fmt| NaiveDateTime::parse_from_str(&normalized, fmt).ok())?;
    wall_time(&Local, local)
}

pub fn today() -> Result<Range> {
    let day = Local::now().date_naive();
    Ok(Range {
        start: midnight(day).context("Invalid day")?.timestamp_millis(),
        end: day
            .succ_opt()
            .and_then(midnight)
            .context("Invalid day")?
            .timestamp_millis(),
    })
}

impl Filter {
    fn resolve<'a>(&self, saved: &'a [Value]) -> Result<(HashSet<&'a str>, HashSet<&'a str>)> {
        if self.calendars.is_empty() && self.skip.is_empty() {
            return Ok(Default::default());
        }
        let mut ids = HashMap::new();
        for source in saved.iter().map(|c| text(c, "sourceId")) {
            ids.insert(source.to_owned(), source);
            ids.insert(short(source), source);
        }
        let resolve = |selected: &[String]| -> Result<HashSet<&str>> {
            selected
                .iter()
                .map(|id| {
                    ids.get(id).copied().with_context(|| {
                        format!(
                            "No calendar has the ID {id}. `{} calendars` lists them.",
                            crate::COMMAND
                        )
                    })
                })
                .collect()
        };
        let only = resolve(&self.calendars)?;
        let skip = resolve(&self.skip)?;
        Ok((only, skip))
    }

    pub fn validate(&self, saved: &[Value]) -> Result<()> {
        self.resolve(saved).map(|_| ())
    }

    pub fn events(
        &self,
        events: Vec<Value>,
        saved: &[Value],
        next: Option<i64>,
        hidden: &[Value],
    ) -> Result<Value> {
        let known: HashMap<_, _> = saved.iter().map(|c| (text(c, "sourceId"), c)).collect();
        let (only, skip) = self.resolve(saved)?;
        let next_day = next
            .and_then(DateTime::from_timestamp_millis)
            .map(|at| at.with_timezone(&Local).date_naive());
        let mut rows = vec![];
        let permitted = events
            .into_iter()
            .filter(|e| {
                let id = text(e, "sourceId");
                next.is_none_or(|now| {
                    e["allDay"] != true && time(text(e, "end")).is_ok_and(|end| end > now)
                }) && !skip.contains(id)
                    && if only.is_empty() {
                        next.is_none() || !hidden.iter().any(|v| v == id)
                    } else {
                        only.contains(id)
                    }
            })
            .collect();
        for event in listed(permitted) {
            let calendar = known
                .get(text(&event, "sourceId"))
                .copied()
                .unwrap_or(&Value::Null);
            if let Some(now) = next {
                let start = time(text(&event, "start"))?;
                if start > now
                    && DateTime::from_timestamp_millis(start)
                        .is_some_and(|at| Some(at.with_timezone(&Local).date_naive()) == next_day)
                {
                    return Ok(json!({"ok":true,"next":command_event(&event,calendar)?}));
                }
            } else {
                rows.push(command_event(&event, calendar)?);
            }
        }
        Ok(if next.is_some() {
            json!({"ok":true,"next":null})
        } else {
            json!({"ok":true,"events":rows})
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn filter_before_dedup_and_preserve_links() -> Result<()> {
        let calendars = [
            json!({"sourceId":"first","title":"Home"}),
            json!({"sourceId":"second","title":"Work"}),
        ];
        let at = timestamp("2026-03-01T10:00").unwrap();
        let event = json!({
            "sourceId":"first","id":"a&b","uid":"meeting","title":"Call","allDay":false,
            "start":at.to_rfc3339(),"end":(at + chrono::TimeDelta::hours(1)).to_rfc3339(),
            "description":"https://help.zoom.us/bad https://us02.zoom.us/j/1234."
        });
        let mut copy = event.clone();
        copy["sourceId"] = json!("second");
        let filter = Filter {
            calendars: vec![short("first")],
            skip: vec![],
        };
        let result = filter.events(
            vec![event, copy],
            &calendars,
            Some(at.timestamp_millis() - 1),
            &[json!("first")],
        )?;
        assert_eq!(result["next"]["calendar"], "Home");
        assert_eq!(result["next"]["meeting"], "https://us02.zoom.us/j/1234");
        let link = text(&result["next"], "link");
        assert!(link.contains("id=a%26b") && valid_link(link));
        Ok(())
    }

    #[test]
    fn command_rows_keep_stable_ids_and_only_public_fields() -> Result<()> {
        let source = "google:me@example.com/work";
        let work = json!({"sourceId":source,"title":"Work","account":"me@example.com","color":"#3b78e7","private":true});
        let event = json!({
            "id":"standup","sourceId":source,"title":"Standup","allDay":false,
            "start":"2026-11-18T09:00:00.000Z","end":"2026-11-18T09:30:00.000Z",
            "color":"#ff0000","location":"","videoUrl":"https://meet.google.com/abc-defg-hij"
        });
        let row = command_event(&event, &work)?;
        assert_eq!(row["calendarId"], "95764d6f61");
        assert_eq!(row["color"], "#ff0000");
        assert_eq!(row["calendarColor"], "#3b78e7");
        assert_eq!(row["meeting"], "https://meet.google.com/abc-defg-hij");
        let link = "event?source=google%3Ame%40example.com%2Fwork&id=standup&start=2026-11-18T09%3A00%3A00.000Z";
        assert_eq!(row["link"], format!("{}://{link}", crate::COMMAND));
        assert_eq!(time(text(&row, "start"))?, time(text(&event, "start"))?);
        assert_eq!(text(&row, "start").len(), 25);
        assert!(row.get("location").is_none());
        let saved = [json!({"sourceId":source,"title":"Old"}), work];
        assert_eq!(
            calendars(&saved)["calendars"],
            json!([{"title":"Work","calendarId":"95764d6f61","account":"me@example.com","color":"#3b78e7"}])
        );
        let mut filter = Filter {
            calendars: vec![source.into(), "95764d6f61".into()],
            skip: vec![source.into()],
        };
        assert_eq!(
            filter.events(vec![event], &saved, None, &[])?["events"],
            json!([])
        );
        filter.skip.push("nope".into());
        assert_eq!(
            filter.validate(&saved).unwrap_err().to_string(),
            format!(
                "No calendar has the ID nope. `{} calendars` lists them.",
                crate::COMMAND
            )
        );
        Ok(())
    }

    #[test]
    fn next_only_includes_today_and_respects_hidden_calendars() -> Result<()> {
        let at = timestamp("2026-03-01T10:00").unwrap();
        let now = at.timestamp_millis();
        let event = |hours| {
            json!({"sourceId":"work","id":"call","allDay":false,
            "start":(at + chrono::TimeDelta::hours(hours)).to_rfc3339(),
            "end":(at + chrono::TimeDelta::hours(hours + 1)).to_rfc3339()})
        };
        let next =
            |events, hidden: &[Value]| Filter::default().events(events, &[], Some(now), hidden);
        assert!(next(vec![event(0), event(24)], &[])?["next"].is_null());
        assert!(next(vec![event(1)], &[json!("work")])?["next"].is_null());
        assert_eq!(
            next(vec![event(1)], &[])?["next"]["calendarColor"],
            "#8e8e93"
        );
        Ok(())
    }

    #[test]
    fn links_follow_the_window_and_meetings_prefer_safe_attachments() {
        let valid = |query| valid_link(&format!("{}://event?{query}", crate::COMMAND));
        assert!(!valid("source=&source=x&id=a&start=2026-03-01"));
        assert!(valid("source=x&id=a&start=2026-03-01T10:00Z"));
        assert!(!valid_link("mycal://event?source=x&id=a&start=2026-03-01"));
        assert_eq!(meeting_app("https://support.zoom.us/j/1"), None);
        assert_eq!(meeting_app("https://notzoom.us/j/1"), None);
        assert_eq!(meeting_app("https://us02.zoom.us/j/1"), Some("Zoom"));
        let mut event = json!({"videoUrl":"https://user@zoom.us/","location":"https://teams.live.com/meet/123?p=1&amp;x=2!"});
        assert_eq!(
            meeting(&event).as_deref(),
            Some("https://teams.live.com/meet/123?p=1&x=2")
        );
        event["videoUrl"] = json!(" https://video.example.org ");
        assert_eq!(
            meeting(&event).as_deref(),
            Some("https://video.example.org/")
        );
    }

    #[test]
    fn iso_minute_offsets_and_clock_changes() {
        assert_eq!(
            timestamp("2026-03-29T04:30+02:00"),
            timestamp("2026-03-29T02:30:00Z")
        );
        let zone = chrono_tz::Europe::Amsterdam;
        let local = |s: &str| wall_time(&zone, s.parse().unwrap()).unwrap().to_rfc3339();
        assert_eq!(local("2026-03-29T02:30:00"), "2026-03-29T03:30:00+02:00");
        assert_eq!(local("2026-10-25T02:30:00"), "2026-10-25T02:30:00+02:00");
        // This day has no midnight, and an all-day event starts at its first hour.
        let zone = chrono_tz::Africa::Cairo;
        let day = "2026-04-24T00:00:00".parse().unwrap();
        assert_eq!(
            wall_time(&zone, day).unwrap().to_rfc3339(),
            "2026-04-24T01:00:00+03:00"
        );
    }

    #[tokio::test]
    async fn first_line_accepts_eof_and_times_out_idle_clients() -> Result<()> {
        let (mut client, mut server) = UnixStream::pair()?;
        assert_eq!(
            read(&mut server, Duration::from_millis(10))
                .await
                .unwrap_err()
                .to_string(),
            "The request timed out."
        );
        client.write_all(br#"{"nextCommand":"calendars"}"#).await?;
        client.shutdown().await?;
        assert!(matches!(
            read(&mut server, Duration::from_secs(1)).await?,
            Request::Calendars
        ));
        let (mut client, mut server) = UnixStream::pair()?;
        client
            .write_all(b"{\"nextCommand\":\"calendars\"}\nignored")
            .await?;
        assert!(matches!(
            read(&mut server, Duration::from_secs(1)).await?,
            Request::Calendars
        ));
        Ok(())
    }

    #[tokio::test]
    async fn private_socket_rejects_stable_commands_bad_links_and_oversized_requests() -> Result<()>
    {
        let tmp = tempfile::tempdir()?;
        let path = tmp.path().join("cli.sock");
        let listener = bind(&path)?;
        assert_eq!(path.metadata()?.permissions().mode() & 0o777, 0o600);
        let task = tokio::spawn(listen(listener, |_| async { Ok(json!({"ok":true})) }));
        let mut disconnected = UnixStream::connect(&path).await?;
        disconnected
            .write_all(b"{\"nextCommand\":\"next\",\"refresh\":true}\n")
            .await?;
        drop(disconnected);
        for (request, ok) in [
            (json!({"_tag":"calendars"}), false),
            (json!({"nextCommand":"calendars"}), true),
            (json!({"nextCommand":"next"}), false),
            (
                json!({"nextCommand":"next","refresh":false,"skip":[42]}),
                false,
            ),
            (json!({"nextCommand":"open","link":"file:///x"}), false),
            (
                json!({"nextCommand":"calendars","padding":"x".repeat(65535)}),
                false,
            ),
        ] {
            let mut socket = UnixStream::connect(&path).await?;
            socket.write_all(format!("{request}\n").as_bytes()).await?;
            let mut reply = String::new();
            BufReader::new(socket).read_line(&mut reply).await?;
            assert_eq!(serde_json::from_str::<Value>(&reply)?["ok"], ok);
        }
        task.abort();
        Ok(())
    }
}
