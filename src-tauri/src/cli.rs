use crate::commands::{midnight, timestamp};
use anyhow::{anyhow, ensure, Result};
use chrono::{DateTime, Local, NaiveDate, SecondsFormat};
use clap::Parser;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    env,
    io::{self, IsTerminal, Write},
    path::{Path, PathBuf},
    process::Stdio,
    sync::LazyLock,
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::UnixStream,
    process::Command,
};

/// The texts are written for one app. Another host has its own name and command.
fn named(text: &str) -> String {
    text.replace("mycal-next:", &format!("{}:", crate::SCHEME))
        .replace("mycal-next", crate::COMMAND)
        .replace("MyCal Next", crate::NAME)
}

fn variable(name: &str) -> String {
    format!("{}_{name}", crate::COMMAND.replace('-', "_").to_uppercase())
}

const HELP: &str = r#"Usage: mycal-next <command> [options]

  events [--from DATE] [--to DATE] [--json]   Events from one day to another; today by default
  next [--json]                               The next event of today, as the menu bar shows it
  calendars [--json]                          The calendars, with their IDs and colors
  open <mycal-next://event link>              Opens MyCal Next on that event
  skill show                                  A guide to MyCal Next for an AI agent, as Markdown

  DATE is today, tomorrow, YYYY-MM-DD or a time such as 2026-11-28T14:00.

  --calendar ID       Only the events of this calendar; give it again for more. `calendars` lists the IDs
  --skip-calendar ID  Not the events of this calendar; give it again for more
  --json              Prints JSON, and only JSON
  --refresh           Asks the accounts for changes first
  --timeout S         How long to wait for MyCal Next, in seconds (10)
  --version           Prints the version of MyCal Next
  --help              Prints this text
"#;

#[derive(Parser)]
#[command(
    name = "mycal-next",
    disable_help_flag = true,
    disable_version_flag = true,
    args_override_self = true
)]
struct Options {
    command: Option<String>,
    argument: Option<String>,
    #[arg(short, long)]
    version: bool,
    #[arg(short, long)]
    help: bool,
    #[arg(long)]
    json: bool,
    #[arg(long)]
    refresh: bool,
    #[arg(long)]
    from: Option<String>,
    #[arg(long)]
    to: Option<String>,
    #[arg(long)]
    calendar: Vec<String>,
    #[arg(long)]
    skip_calendar: Vec<String>,
    #[arg(long, default_value = "10")]
    timeout: String,
}

fn instant(s: &str, today: NaiveDate, end: bool) -> Option<DateTime<Local>> {
    let day = match s {
        "today" => today,
        "tomorrow" => today.succ_opt()?,
        _ => {
            if let Ok(day) = s.parse::<NaiveDate>() {
                day
            } else {
                return timestamp(s);
            }
        }
    };
    midnight(if end { day.succ_opt()? } else { day })
}

const NO_ANSWER: &str = "MyCal Next answered with something that is no answer.";
const TIMED_OUT: &str =
    "MyCal Next did not answer. It needs you to be logged in to this Mac, with its Keychain.";

// Decode the same public fields as CommandAnswerSchema, never forwarding arbitrary
// socket data to scripts. Struct field order also keeps --json stable for readers.
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    title: String,
    start: String,
    end: String,
    all_day: bool,
    calendar: String,
    color: String,
    calendar_color: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    location: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    meeting: Option<String>,
    link: String,
    calendar_id: String,
    id: String,
}

// A missing optional string is allowed, an explicit null is not.
fn present<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    String::deserialize(d).map(Some)
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Calendar {
    calendar_id: String,
    title: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    account: Option<String>,
    color: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Data {
    Calendars(Vec<Calendar>),
    Events(Vec<Event>),
    Next(Option<Box<Event>>),
    Opened(bool),
    Error(String),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Answer {
    ok: bool,
    #[serde(default, deserialize_with = "present")]
    update_version: Option<String>,
    #[serde(flatten)]
    data: Data,
}

fn read_answer(name: &str, bytes: &[u8]) -> Result<Answer> {
    let answer: Answer = serde_json::from_slice(bytes).map_err(|_| anyhow!(NO_ANSWER))?;
    ensure!(
        matches!(
            (name, answer.ok, &answer.data),
            (_, false, Data::Error(_))
                | ("events", true, Data::Events(_))
                | ("next", true, Data::Next(_))
                | ("calendars", true, Data::Calendars(_))
                | ("open", true, Data::Opened(true))
        ),
        NO_ANSWER
    );
    Ok(answer)
}

async fn start(app: PathBuf) -> Result<()> {
    let own = env::current_exe()?.canonicalize()?;
    let name = own.file_name().unwrap_or_default();
    ensure!(
        app.join("Contents/MacOS").join(name).canonicalize()? == own,
        "This is not the app that supplied mycal-next."
    );
    let status = Command::new("/usr/bin/open")
        .args(["-g", "-j", "-a"])
        .arg(app)
        .args(["--args", "--background"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .status()
        .await?;
    ensure!(status.success(), "macOS did not start MyCal Next.");
    Ok(())
}

async fn send(socket: &Path, app: Option<PathBuf>, request: &Value) -> Result<Answer> {
    let mut stream = match UnixStream::connect(socket).await {
        Ok(stream) => stream,
        Err(error) => {
            let Some(app) = app else {
                anyhow::bail!("MyCal Next is not running ({error}).")
            };
            start(app).await?;
            loop {
                if let Ok(stream) = UnixStream::connect(socket).await {
                    break stream;
                }
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        }
    };
    // Never replay open or refresh after a successful connection. The app closes
    // its end after replying; reject trailing data instead of accepting a prefix.
    stream.write_all(format!("{request}\n").as_bytes()).await?;
    let mut bytes = vec![];
    stream.read_to_end(&mut bytes).await?;
    read_answer(crate::text(request, "nextCommand"), &bytes)
}

fn ask(request: &Value, timeout: Duration) -> Result<Answer> {
    let testing = cfg!(debug_assertions) && env::var("MYCAL_E2E").as_deref() == Ok("1");
    let socket = if testing {
        let root = PathBuf::from(env::var("MYCAL_E2E_USER_DATA")?).canonicalize()?;
        let temp = env::temp_dir().canonicalize()?;
        anyhow::ensure!(
            root != temp && root.starts_with(temp),
            "Expected a temporary command profile"
        );
        root.join(crate::SOCKET)
    } else {
        env::var_os(variable("SOCKET"))
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                PathBuf::from(env::var_os("HOME").unwrap_or_default())
                    .join("Library/Application Support")
                    .join(crate::BUNDLE_ID)
                    .join(crate::SOCKET)
            })
    };
    let app = if testing {
        None
    } else {
        env::var_os(variable("APP")).map(PathBuf::from)
    };
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?
        .block_on(async {
            // One deadline across startup, retries, writing, and the entire reply.
            tokio::time::timeout(timeout, send(&socket, app, request))
                .await
                .map_err(|_| anyhow!(TIMED_OUT))?
        })
}

fn clean(s: &str) -> String {
    static ESC: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])").unwrap()
    });
    static SPACE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\r\n\t]+").unwrap());
    static CONTROLS: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]").unwrap());
    let without_escapes = ESC.replace_all(s, "");
    CONTROLS
        .replace_all(&SPACE.replace_all(&without_escapes, " "), "")
        .into_owned()
}

pub fn starts_in(ms: i64, menu: bool) -> String {
    let mins = (ms.saturating_add(59999) / 60000).max(1);
    let (h, m) = (mins / 60, mins % 60);
    let hours = if h > 0 {
        format!("{h} h ")
    } else {
        String::new()
    };
    if !menu && m == 0 {
        return format!("in {h} h");
    }
    format!(
        "in {hours}{m:0width$} min",
        width = if menu { 2 } else { 1 }
    )
}

fn badge(value: &str, color: &str) -> String {
    let Some(rgb) = color
        .strip_prefix('#')
        .and_then(|v| v.get(..6))
        .filter(|s| s.bytes().all(|c| c.is_ascii_hexdigit()))
        .and_then(|s| u32::from_str_radix(s, 16).ok())
    else {
        return value.into();
    };
    let (r, g, b) = (rgb >> 16, (rgb >> 8) & 255, rgb & 255);
    let text = if 299 * r + 587 * g + 114 * b > 150000 {
        30
    } else {
        97
    };
    format!("\x1b[48;2;{r};{g};{b};{text}m {value} \x1b[0m")
}

fn columns(rows: Vec<(Vec<String>, &str)>, colored: bool) -> Vec<String> {
    // The Electron app pads by JavaScript string length (UTF-16 code units).
    let mut widths = [0; 5];
    for (row, _) in &rows {
        for (i, cell) in row.iter().enumerate() {
            widths[i] = widths[i].max(cell.encode_utf16().count());
        }
    }
    rows.into_iter()
        .map(|(mut row, color)| {
            for (i, cell) in row.iter_mut().enumerate() {
                cell.push_str(&" ".repeat(widths[i] - cell.encode_utf16().count()));
            }
            if colored {
                row[0] = badge(&row[0], color);
            }
            format!("{}\n", row.join("  ").trim_end())
        })
        .collect()
}

fn event_row(event: &Event, next: bool) -> (Vec<String>, &str) {
    let clock = |s: &str| clean(s.get(11..16).unwrap_or_default());
    let time = if event.all_day {
        "All day".into()
    } else {
        format!("{}–{}", clock(&event.start), clock(&event.end))
    };
    let mut row = vec![clean(&event.calendar), time];
    if next {
        if let Some(at) = timestamp(&event.start) {
            row.push(starts_in(
                at.timestamp_millis() - Local::now().timestamp_millis(),
                false,
            ));
        }
    }
    row.push(clean(&event.title));
    row.push(clean(event.location.as_deref().unwrap_or_default()));
    (row, &event.calendar_color)
}

fn table(data: &Data, days: &[NaiveDate], colored: bool) -> String {
    let events = match data {
        Data::Next(Some(event)) => return columns(vec![event_row(event, true)], colored).concat(),
        Data::Calendars(calendars) => {
            let rows = calendars
                .iter()
                .map(|c| {
                    (
                        vec![
                            clean(&c.title),
                            clean(c.account.as_deref().unwrap_or_default()),
                            clean(&c.calendar_id),
                        ],
                        c.color.as_str(),
                    )
                })
                .collect();
            return columns(rows, colored).concat();
        }
        Data::Events(events) => events,
        _ => return String::new(),
    };
    let lines = columns(
        events.iter().map(|e| event_row(e, false)).collect(),
        colored,
    );
    let mut result = String::new();
    for day in days {
        if days.len() > 1 {
            if !result.is_empty() {
                result.push('\n')
            }
            if let Some(at) = midnight(*day) {
                result.push_str(&crate::native::local_label(
                    at.timestamp_millis(),
                    true,
                    false,
                ));
                result.push('\n');
            }
        }
        let key = day.to_string();
        let before = result.len();
        for (event, line) in events.iter().zip(&lines) {
            if if event.all_day {
                event.start <= key && event.end > key
            } else {
                event.start.starts_with(&key)
            } {
                result.push_str(line);
            }
        }
        if before == result.len() {
            result.push_str("No events\n")
        }
    }
    result
}

fn update_hint(version: Option<&str>, json: bool, terminals: [bool; 3]) -> Option<String> {
    if json || !terminals.into_iter().all(|v| v) {
        return None;
    }
    Some(format!(
        "MyCal Next {} is ready. Choose Restart to Update in the menu bar.",
        clean(version?)
    ))
}

/// The guide to MyCal for an AI agent, with the name of this app's shell command.
pub fn guide() -> String {
    Regex::new(r"\bmycal\b")
        .unwrap()
        .replace_all(include_str!("../../src/shared/skill.md"), crate::COMMAND)
        .into_owned()
}

fn usage(message: &str) -> (i32, String) {
    (1, format!("{}\n\n{HELP}", clean(message)))
}

fn output_json(data: Data) -> Result<String, (i32, String)> {
    #[derive(Serialize)]
    struct Output {
        version: u8,
        #[serde(flatten)]
        data: Data,
    }
    let output = Output { version: 2, data };
    serde_json::to_string_pretty(&output)
        .map(|s| format!("{s}\n"))
        .map_err(|_| (2, NO_ANSWER.into()))
}

// The last millisecond belongs to the range, even when the end is midnight.
fn calendar_days(from: DateTime<Local>, to: DateTime<Local>) -> Vec<NaiveDate> {
    let last = DateTime::from_timestamp_millis(to.timestamp_millis() - 1)
        .map(|at| at.with_timezone(&Local).date_naive())
        .unwrap_or_else(|| from.date_naive());
    from.date_naive()
        .iter_days()
        .take_while(|day| *day <= last)
        .collect()
}

fn run(o: Options) -> Result<String, (i32, String)> {
    if o.version {
        return Ok(format!(
            "{} {}\n",
            crate::COMMAND,
            env!("CARGO_PKG_VERSION")
        ));
    }
    let Some(name) = o.command.as_deref().filter(|_| !o.help) else {
        return Ok(named(HELP));
    };
    if !matches!(name, "skill" | "open" | "calendars" | "next" | "events") {
        return Err(usage(&format!("Unknown command: {name}")));
    }
    let timeout = o
        .timeout
        .trim()
        .parse::<f64>()
        .ok()
        .and_then(|s| Duration::try_from_secs_f64(s).ok())
        .filter(|d| !d.is_zero())
        .ok_or_else(|| usage("--timeout takes a number of seconds."))?;
    let mut request = json!({"nextCommand":name});
    let mut range = None;
    match name {
        "skill" if o.argument.as_deref() == Some("show") => return Ok(guide()),
        "skill" => return Err(usage("skill takes one word: show.")),
        "open" => {
            request["link"] = json!(o
                .argument
                .filter(|s| crate::commands::valid_link(s))
                .ok_or_else(|| usage("This is no link to an event in MyCal."))?)
        }
        "calendars" => (),
        "next" | "events" => {
            request["refresh"] = json!(o.refresh);
            request["calendars"] = json!(o.calendar);
            request["skip"] = json!(o.skip_calendar);
            if name == "events" {
                let invalid = || usage("--from and --to take a date, YYYY-MM-DD, or a time.");
                let today = Local::now().date_naive();
                let from = instant(o.from.as_deref().unwrap_or("today"), today, false)
                    .ok_or_else(invalid)?;
                let to = match o.to {
                    Some(s) => instant(&s, today, true),
                    None => from.date_naive().succ_opt().and_then(midnight),
                }
                .ok_or_else(invalid)?;
                request["from"] = json!(from.to_utc().to_rfc3339_opts(SecondsFormat::Millis, true));
                request["to"] = json!(to.to_utc().to_rfc3339_opts(SecondsFormat::Millis, true));
                range = Some((from, to));
            }
        }
        _ => return Err(usage(&format!("Unknown command: {name}"))),
    }
    let reply = ask(&request, timeout).map_err(|e| (2, clean(&e.to_string())))?;
    if let Data::Error(error) = &reply.data {
        return Err((1, clean(error)));
    }
    if let Some(hint) = update_hint(
        reply.update_version.as_deref(),
        o.json,
        [
            io::stdin().is_terminal(),
            io::stdout().is_terminal(),
            io::stderr().is_terminal(),
        ],
    ) {
        eprintln!("{}", named(&hint));
    }
    if name == "open" {
        return Ok(String::new());
    }
    if o.json {
        return output_json(reply.data);
    }
    let days = range
        .map(|(from, to)| calendar_days(from, to))
        .unwrap_or_default();
    Ok(table(
        &reply.data,
        &days,
        io::stdout().is_terminal() && env::var_os("NO_COLOR").is_none(),
    ))
}

pub fn main() {
    let opts = Options::try_parse_from(env::args_os().skip(1)).unwrap_or_else(|e| {
        let message = e.to_string();
        let (_, text) = usage(message.lines().next().unwrap_or("Invalid arguments."));
        eprintln!("{}", named(&text));
        std::process::exit(1)
    });
    match run(opts) {
        Ok(text) => {
            let _ = io::stdout().write_all(text.as_bytes());
        }
        Err((code, message)) => {
            eprintln!("{}", named(&message));
            std::process::exit(code)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hints_only_reach_interactive_non_json_commands() {
        let version = Some("\x1b[31m0.6.1\x1b[0m");
        assert_eq!(
            update_hint(version, false, [true; 3]).unwrap(),
            "MyCal Next 0.6.1 is ready. Choose Restart to Update in the menu bar."
        );
        assert!(update_hint(None, false, [true; 3]).is_none());
        assert!(update_hint(version, true, [true; 3]).is_none());
        for pipe in 0..3 {
            let mut streams = [true; 3];
            streams[pipe] = false;
            assert!(update_hint(version, false, streams).is_none());
        }
    }

    #[test]
    fn stable_socket_schema_and_json_envelope() -> Result<()> {
        let answer = read_answer("next", br#"{"ok":true,"next":null,"updateVersion":"1"}"#)?;
        assert_eq!(answer.update_version.as_deref(), Some("1"));
        assert_eq!(table(&answer.data, &[], false), "");
        assert_eq!(
            output_json(answer.data).unwrap(),
            "{\n  \"version\": 2,\n  \"next\": null\n}\n"
        );
        let answer = read_answer("calendars",br##"{"ok":true,"calendars":[{"calendarId":"x","title":"Home","color":"#ffff00","extra":true}]}"##)?;
        assert_eq!(
            table(&answer.data, &[], true),
            "\x1b[48;2;255;255;0;30m Home \x1b[0m    x\n"
        );
        assert!(!output_json(answer.data).unwrap().contains("extra"));
        assert!(read_answer("events", br#"{"ok":false,"error":"refused"}"#).is_ok());
        for broken in [
            "no",
            r#"{"ok":true}"#,
            r#"{"ok":true,"events":[{}]}"#,
            r#"{"ok":true,"events":[],"updateVersion":null}"#,
            r#"{"ok":true,"next":null}"#,
            r#"{"ok":false,"error":1}"#,
        ] {
            assert_eq!(
                read_answer("events", broken.as_bytes())
                    .err()
                    .unwrap()
                    .to_string(),
                NO_ANSWER
            );
        }
        Ok(())
    }

    #[test]
    fn whole_local_days_and_exclusive_times() {
        let today = "2026-03-28".parse::<NaiveDate>().unwrap();
        let from = instant("2026-03-28T15:40", today, false).unwrap();
        let tomorrow = instant("tomorrow", today, false).unwrap();
        assert_eq!(instant("today", today, true), Some(tomorrow));
        assert_eq!(calendar_days(from, tomorrow), [today]);
        assert_eq!(
            calendar_days(from, instant("2026-03-29", today, true).unwrap()),
            [today, tomorrow.date_naive()]
        );
        assert!(instant("no", today, false).is_none());
    }

    #[test]
    fn argument_precedence_and_repeated_filters() {
        let opts = Options::parse_from([
            "mycal-next",
            "events",
            "--from",
            "today",
            "--from",
            "tomorrow",
            "--json",
            "--json",
            "--calendar",
            "x",
            "--calendar=y",
        ]);
        assert_eq!(opts.from.as_deref(), Some("tomorrow"));
        assert_eq!(opts.calendar, ["x", "y"]);
        assert!(opts.json);
        assert_eq!(
            run(Options::parse_from(["mycal-next", "-h", "-v"])).unwrap(),
            format!("{} {}\n", crate::COMMAND, env!("CARGO_PKG_VERSION"))
        );
        assert_eq!(
            run(Options::parse_from([
                "mycal-next",
                "--help",
                "--timeout",
                "x"
            ]))
            .unwrap(),
            named(HELP)
        );
        assert_eq!(
            run(Options::parse_from([
                "mycal-next",
                "skill",
                "show",
                "--timeout",
                "x"
            ]))
            .unwrap_err(),
            usage("--timeout takes a number of seconds.")
        );
    }

    #[tokio::test]
    async fn deadline_covers_the_entire_answer_not_just_the_first_chunk() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("wait.sock");
        let server = crate::commands::bind(&path)?;
        let (client, _) = tokio::join!(
            async {
                let request = json!({"nextCommand":"calendars"});
                tokio::time::timeout(Duration::from_millis(100), send(&path, None, &request)).await
            },
            async {
                let (mut socket, _) = server.accept().await.unwrap();
                socket.write_all(b"{\"ok\":true,").await.unwrap();
                socket
            }
        );
        assert!(client.is_err());
        Ok(())
    }

    #[test]
    fn tables_keep_all_day_spans_but_not_terminal_controls() {
        let days = ["2026-03-28".parse().unwrap(), "2026-03-29".parse().unwrap()];
        let event: Event = serde_json::from_value(json!({
            "start":"2026-03-28","end":"2026-03-30","allDay":true,
            "title":"\x1b[31mTrip\naway\x07","location":"\x1b]52;c;abc\x07Room 1",
            "calendar":"Home","calendarId":"a","id":"b","calendarColor":"#ffffff",
            "color":"#eeeeee","link":"test"
        }))
        .unwrap();
        assert_eq!(
            table(&Data::Events(vec![event]), &days, false)
                .matches("Home  All day  Trip away  Room 1")
                .count(),
            2
        );
        assert_eq!(starts_in(3600000, false), "in 1 h");
        assert_eq!(starts_in(3600000, true), "in 1 h 00 min");
    }
}
