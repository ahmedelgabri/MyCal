use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, SecondsFormat};
use clap::Parser;
use regex::Regex;
use serde_json::{json, Value};
use std::{
    env,
    io::{self, BufRead, BufReader, IsTerminal, Write},
    os::unix::net::UnixStream,
    path::PathBuf,
    process::Command,
    sync::LazyLock,
    time::{Duration, Instant},
};

const HELP: &str = r#"Usage: mycal-next <command> [options]

  events [--from DATE] [--to DATE] [--json]   Events from one day to another; today by default
  next [--json]                               The next event of today, as the menu bar shows it
  calendars [--json]                          The calendars, with their IDs and colors
  open <mycal-next://event link>                   Opens MyCal Next on that event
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
#[command(name="mycal-next",override_help=HELP, disable_version_flag=true)]
struct Options {
    command: Option<String>,
    argument: Option<String>,
    #[arg(short, long)]
    version: bool,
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
    timeout: f64,
}

fn midnight(day: NaiveDate) -> Option<DateTime<Local>> {
    day.and_hms_opt(0, 0, 0)?
        .and_local_timezone(Local)
        .earliest()
}
fn instant(s: &str, today: NaiveDate, end: bool) -> Option<DateTime<Local>> {
    let day = match s {
        "today" => today,
        "tomorrow" => today.succ_opt()?,
        _ => {
            if let Ok(day) = s.parse::<NaiveDate>() {
                day
            } else if let Ok(at) = DateTime::parse_from_rfc3339(s) {
                return Some(at.with_timezone(&Local));
            } else {
                return ["%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S%.f"]
                    .iter()
                    .find_map(|fmt| NaiveDateTime::parse_from_str(s, fmt).ok())?
                    .and_local_timezone(Local)
                    .earliest();
            }
        }
    };
    midnight(if end { day.succ_opt()? } else { day })
}

fn send(request: &Value, timeout: Duration) -> anyhow::Result<Value> {
    let testing = cfg!(debug_assertions) && env::var("MYCAL_E2E").as_deref() == Ok("1");
    let socket = if testing {
        let root = PathBuf::from(env::var("MYCAL_E2E_USER_DATA")?).canonicalize()?;
        let temp = env::temp_dir().canonicalize()?;
        anyhow::ensure!(
            root != temp && root.starts_with(temp),
            "Expected a temporary command profile"
        );
        root.join("mycal-next.sock")
    } else {
        crate::channel::check(true, None)?;
        env::var_os("MYCAL_NEXT_SOCKET")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                PathBuf::from(env::var_os("HOME").unwrap_or_default()).join(
                    "Library/Application Support/com.ahmedelgabri.mycal.tauri/mycal-next.sock",
                )
            })
    };
    let deadline = Instant::now()
        .checked_add(timeout)
        .ok_or_else(|| anyhow::anyhow!("Invalid timeout"))?;
    let mut started = false;
    let mut stream = loop {
        if Instant::now() >= deadline {
            anyhow::bail!("MyCal Next did not answer. It needs you to be logged in to this Mac, with its Keychain.")
        }
        match UnixStream::connect(&socket) {
            Ok(s) => break s,
            Err(e) if !started => {
                let Some(app) = env::var_os("MYCAL_NEXT_APP")
                    .filter(|_| env::var("MYCAL_E2E").as_deref() != Ok("1"))
                else {
                    anyhow::bail!("MyCal Next is not running ({e}).")
                };
                anyhow::ensure!(
                    Command::new("/usr/bin/open")
                        .args(["-g", "-j", "-a"])
                        .arg(app)
                        .args(["--args", "--background"])
                        .status()?
                        .success(),
                    "macOS did not start MyCal Next."
                );
                started = true;
            }
            Err(_) => std::thread::sleep(Duration::from_millis(200)),
        }
    };
    stream.set_write_timeout(Some(deadline.saturating_duration_since(Instant::now())))?;
    writeln!(stream, "{request}")?;
    stream.set_read_timeout(Some(deadline.saturating_duration_since(Instant::now())))?;
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line)?;
    Ok(serde_json::from_str(&line)?)
}

fn clean(s: &str) -> String {
    static ESC: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]").unwrap()
    });
    static SPACE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\r\n\t]+").unwrap());
    SPACE.replace_all(&ESC.replace_all(s, ""), " ").into_owned()
}

pub fn starts_in(ms: i64, menu: bool) -> String {
    let mins = ((ms + 59999) / 60000).max(1);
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

fn table(items: &[Value], kind: &str, days: &[NaiveDate], colored: bool) -> String {
    let rows: Vec<Vec<String>> = items
        .iter()
        .map(|e| {
            let get = |key: &str| clean(e[key].as_str().unwrap_or_default());
            if kind == "calendars" {
                return vec![get("title"), get("account"), get("calendarId")];
            }
            let time = |key: &str| e[key].as_str().and_then(|v| v.get(11..16)).unwrap_or("");
            let hours = if e["allDay"] == true {
                "All day".into()
            } else {
                format!("{}–{}", time("start"), time("end"))
            };
            let mut row = vec![get("calendar"), hours, get("title"), get("location")];
            if kind == "next" {
                if let Ok(at) = DateTime::parse_from_rfc3339(&get("start")) {
                    row.insert(
                        2,
                        starts_in(
                            at.timestamp_millis() - Local::now().timestamp_millis(),
                            false,
                        ),
                    );
                }
            }
            row
        })
        .collect();
    let widths: Vec<_> = (0..5)
        .map(|i| {
            rows.iter()
                .filter_map(|r| r.get(i))
                .map(|s| s.chars().count())
                .max()
                .unwrap_or_default()
        })
        .collect();
    let line = |i: usize| {
        let mut cells = rows[i]
            .iter()
            .enumerate()
            .map(|(n, s)| format!("{s:width$}", width = widths[n]))
            .collect::<Vec<_>>();
        let key = if kind == "calendars" {
            "color"
        } else {
            "calendarColor"
        };
        if colored {
            cells[0] = badge(&cells[0], items[i][key].as_str().unwrap_or_default())
        }
        format!("{}\n", cells.join("  ").trim_end())
    };
    if kind != "events" {
        return (0..rows.len()).map(line).collect();
    }
    let mut result = String::new();
    for day in days {
        if days.len() > 1 {
            if !result.is_empty() {
                result.push('\n')
            }
            result.push_str(&format!("{}\n", day.format("%A, %B %-d")));
        }
        let key = day.to_string();
        let before = result.len();
        for (i, event) in items.iter().enumerate() {
            let start = event["start"].as_str().unwrap_or_default();
            if if event["allDay"] == true {
                start <= key.as_str() && event["end"].as_str().unwrap_or_default() > key.as_str()
            } else {
                start.starts_with(&key)
            } {
                result.push_str(&line(i));
            }
        }
        if before == result.len() {
            result.push_str("No events\n")
        }
    }
    result
}

fn run(o: Options) -> Result<String, (i32, String)> {
    if o.version {
        return Ok(format!("mycal-next {}\n", env!("CARGO_PKG_VERSION")));
    }
    let Some(name) = o.command.as_deref() else {
        return Ok(HELP.into());
    };
    let usage = |s: &str| (1, format!("{s}\n\n{HELP}"));
    let timeout = Duration::try_from_secs_f64(o.timeout)
        .ok()
        .filter(|d| !d.is_zero())
        .ok_or_else(|| usage("--timeout takes a number of seconds."))?;
    let mut request = json!({"nextCommand":name});
    let mut days = vec![];
    match name {
        "skill" if o.argument.as_deref() == Some("show") => {
            return Ok(include_str!("../../src/shared/skill.md").replace("mycal", "mycal-next"))
        }
        "skill" => return Err(usage("skill takes one word: show.")),
        "open" => {
            request["link"] = json!(o
                .argument
                .filter(|s| mycal::commands::valid_link(s))
                .ok_or_else(|| usage("open takes a mycal-next://event link."))?)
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
                request["from"] = json!(from.to_rfc3339_opts(SecondsFormat::Millis, true));
                request["to"] = json!(to.to_rfc3339_opts(SecondsFormat::Millis, true));
                if !o.json {
                    let mut day = from.date_naive();
                    while day < to.date_naive()
                        || (day == to.date_naive() && to.time() != chrono::NaiveTime::MIN)
                    {
                        days.push(day);
                        day = day.succ_opt().ok_or_else(invalid)?;
                    }
                }
            }
        }
        _ => return Err(usage(&format!("Unknown command: {name}"))),
    }
    let reply = send(&request, timeout).map_err(|e| (2, e.to_string()))?;
    if let Some(error) = reply["error"].as_str() {
        return Err((1, clean(error)));
    }
    if reply["ok"] != true {
        return Err((
            2,
            "MyCal Next answered with something that is no answer.".into(),
        ));
    }
    if !o.json
        && io::stdin().is_terminal()
        && io::stdout().is_terminal()
        && io::stderr().is_terminal()
    {
        if let Some(v) = reply["updateVersion"].as_str() {
            eprintln!(
                "MyCal Next {} is ready. Choose Restart to Update in the menu bar.",
                clean(v)
            )
        }
    }
    if name == "open" {
        return Ok(String::new());
    }
    if o.json {
        return Ok(format!("{:#}\n", json!({"version":2,(name):reply[name]})));
    }
    let items = match &reply[name] {
        Value::Array(a) => a.as_slice(),
        Value::Null => &[],
        one => std::slice::from_ref(one),
    };
    Ok(table(
        items,
        name,
        &days,
        io::stdout().is_terminal() && env::var_os("NO_COLOR").is_none(),
    ))
}

pub fn main() {
    let opts = Options::try_parse_from(env::args_os().skip(1)).unwrap_or_else(|e| {
        let _ = e.print();
        std::process::exit(i32::from(e.use_stderr()))
    });
    match run(opts) {
        Ok(text) => {
            let _ = io::stdout().write_all(text.as_bytes());
        }
        Err((code, message)) => {
            eprintln!("{message}");
            std::process::exit(code)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tables_keep_all_day_spans_but_not_terminal_controls() {
        let days = ["2026-03-28".parse().unwrap(), "2026-03-29".parse().unwrap()];
        let event = json!({"start":"2026-03-28","end":"2026-03-30","allDay":true,"title":"\x1b[31mTrip\naway","calendar":"Home"});
        assert_eq!(
            table(&[event], "events", &days, false)
                .matches("Home  All day  Trip away")
                .count(),
            2
        );
        assert_eq!(starts_in(3600000, false), "in 1 h");
        assert_eq!(starts_in(3600000, true), "in 1 h 00 min");
    }
}
