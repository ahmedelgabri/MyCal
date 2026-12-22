use crate::{digest, text, time, Range};
use anyhow::{bail, ensure, Context, Result};
use chrono::{DateTime, Local, SecondsFormat};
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

// A misdirected command must fail even when a socket override points at Stable.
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

async fn read(stream: &mut UnixStream) -> Result<Request> {
    let mut buffer = vec![];
    let mut reader = BufReader::new(stream.take(65537));
    tokio::time::timeout(
        Duration::from_secs(10),
        reader.read_until(b'\n', &mut buffer),
    )
    .await
    .context("The request timed out.")??;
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
        let (mut socket, _) = listener.accept().await?;
        let answer = answer.clone();
        tokio::spawn(async move {
            let reply = match read(&mut socket).await {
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
    let params: HashMap<_, _> = url.query_pairs().collect();
    url.scheme() == "mycal-next"
        && url.host_str() == Some("event")
        && ["source", "id"]
            .iter()
            .all(|&key| params.get(key).is_some_and(|s| !s.is_empty()))
        && params.get("start").is_some_and(|s| time(s).is_ok())
}

pub fn link(event: &Value) -> String {
    let mut url = Url::parse("mycal-next://event").unwrap();
    url.query_pairs_mut()
        .append_pair("source", text(event, "sourceId"))
        .append_pair("id", text(event, "id"))
        .append_pair("start", text(event, "start"));
    url.into()
}

pub fn meeting(event: &Value) -> Option<String> {
    static LINKS: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"(?i)https://[^\s<>"')\]}]+"#).unwrap());
    let secure = |s: &str| {
        Url::parse(s)
            .ok()
            .filter(|u| u.scheme() == "https" && u.username().is_empty() && u.password().is_none())
    };
    if let Some(attached) = secure(text(event, "videoUrl").trim()) {
        return Some(attached.into());
    }
    let invite = format!("{} {}", text(event, "location"), text(event, "description"));
    LINKS.find_iter(&invite).find_map(|m| {
        let s = m
            .as_str()
            .trim_end_matches(['.', ',', ';', ':', '!', '?'])
            .replace("&amp;", "&");
        let u = secure(&s)?;
        let host = u.host_str()?;
        if ["support.", "status.", "docs.", "blog.", "help."]
            .iter()
            .any(|prefix| host.starts_with(prefix))
        {
            return None;
        }
        [
            "meet.google.com",
            "zoom.us",
            "zoom.com",
            "teams.microsoft.com",
            "teams.live.com",
            "webex.com",
            "whereby.com",
            "facetime.apple.com",
        ]
        .iter()
        .any(|known| host == *known || host.ends_with(&format!(".{known}")))
        .then_some(s)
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
    let mut rows = saved.to_vec();
    for row in &mut rows {
        row["calendarId"] = json!(short(text(row, "sourceId")));
        if let Some(obj) = row.as_object_mut() {
            obj.remove("sourceId");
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
        Ok(DateTime::parse_from_rfc3339(value)?
            .with_timezone(&Local)
            .to_rfc3339_opts(SecondsFormat::Secs, false))
    };
    let color = calendar["color"].as_str().unwrap_or("#8e8e93");
    let mut row = json!({"id":event["id"],"title":event["title"],"calendar":text(calendar,"title"),"calendarId":short(text(event,"sourceId")),"calendarColor":color,"color":event["color"].as_str().unwrap_or(color),"allDay":event["allDay"],"start":local("start")?,"end":local("end")?,"link":link(event)});
    if let Some(url) = meeting(event) {
        row["meeting"] = json!(url)
    }
    if !text(event, "location").is_empty() {
        row["location"] = event["location"].clone()
    }
    Ok(row)
}

pub fn today() -> Result<Range> {
    let day = Local::now().date_naive();
    Range::parse(
        &day.to_string(),
        &day.succ_opt().context("Invalid day")?.to_string(),
    )
}

impl Filter {
    pub fn events(
        &self,
        events: Vec<Value>,
        saved: &[Value],
        next: Option<i64>,
        hidden: &[Value],
    ) -> Result<Value> {
        let known: HashMap<_, _> = saved.iter().map(|c| (text(c, "sourceId"), c)).collect();
        let mut ids = HashMap::new();
        for &source in known.keys() {
            ids.insert(source.to_owned(), source);
            ids.insert(short(source), source);
        }
        let resolve = |selected: &[String]| -> Result<HashSet<&str>> {
            selected
                .iter()
                .map(|id| {
                    ids.get(id).copied().with_context(|| {
                        format!("No calendar has the ID {id}. `mycal-next calendars` lists them.")
                    })
                })
                .collect()
        };
        let only = resolve(&self.calendars)?;
        let skip = resolve(&self.skip)?;
        let mut rows = vec![];
        let permitted = events
            .into_iter()
            .filter(|e| {
                let id = text(e, "sourceId");
                !skip.contains(id)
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
                if event["allDay"] != true && time(text(&event, "start"))? > now {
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
        let event = json!({"sourceId":"first","id":"a&b","uid":"meeting","title":"Call","allDay":false,"start":"2026-03-01T10:00:00Z","end":"2026-03-01T11:00:00Z","description":"https://help.zoom.us/bad https://us02.zoom.us/j/1234."});
        let mut copy = event.clone();
        copy["sourceId"] = json!("second");
        let filter = Filter {
            calendars: vec![short("first")],
            skip: vec![],
        };
        let result = filter.events(vec![event, copy], &calendars, Some(0), &[json!("first")])?;
        assert_eq!(result["next"]["calendar"], "Home");
        assert_eq!(result["next"]["meeting"], "https://us02.zoom.us/j/1234");
        let link = text(&result["next"], "link");
        assert!(link.contains("id=a%26b") && valid_link(link));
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
        for (request, ok) in [
            (json!({"_tag":"calendars"}), false),
            (json!({"nextCommand":"calendars"}), true),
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
