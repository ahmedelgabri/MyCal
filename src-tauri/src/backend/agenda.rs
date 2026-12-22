use super::*;
use chrono::{Days, TimeZone};
use mycal::blocks::{Key, Tag};
use tokio::sync::Notify;

const MINUTE: i64 = 60_000;
const LATE: i64 = 5 * MINUTE;
const HORIZON: i64 = 10 * MINUTE;

#[derive(Default)]
pub(super) struct Agenda {
    pub redraw: Notify,
    tray: Mutex<Vec<Value>>,
    notices: Mutex<HashMap<u64, Value>>,
}

fn clock(at: i64, prefs: &Value) -> String {
    Local
        .timestamp_millis_opt(at)
        .single()
        .map(|t| {
            t.format(if prefs["use24Hour"] == false {
                "%-I:%M %p"
            } else {
                "%H:%M"
            })
            .to_string()
        })
        .unwrap_or_default()
}

fn tray(events: &[Value], at: i64, prefs: &Value) -> Result<(Value, Vec<Value>)> {
    let today = Local
        .timestamp_millis_opt(at)
        .single()
        .context("Invalid time")?
        .date_naive();
    let count = prefs["days"].as_u64().unwrap_or(1).clamp(1, 7);
    let shown = commands::listed(
        events
            .iter()
            .filter(|e| {
                (prefs["allDay"] == true || e["allDay"] != true)
                    && !items(&prefs["hidden"]).contains(&e["sourceId"])
                    && time(text(e, "end")).is_ok_and(|end| end > at)
            })
            .cloned()
            .collect(),
    );
    let mut days = vec![];
    let mut selected = vec![];
    let mut title = String::new();
    for index in 0..count {
        let date = today + Days::new(index);
        let range = Range::parse(&date.to_string(), &(date + Days::new(1)).to_string())?;
        let mut rows = vec![];
        for event in &shown {
            if !range.overlaps(event) {
                continue;
            }
            let start = time(text(event, "start"))?;
            let all_day = event["allDay"] == true;
            if index > 0 && !all_day && start < range.start {
                continue;
            }
            let name = text(event, "title");
            if index == 0 && !all_day && start > at && title.is_empty() {
                let short = if name.chars().count() > 24 {
                    format!("{}…", name.chars().take(23).collect::<String>().trim_end())
                } else {
                    name.to_string()
                };
                title = format!("{short} {}", crate::cli::starts_in(start - at, true));
            }
            let label = if all_day {
                name.to_string()
            } else {
                format!("{} {name}", clock(start, prefs))
            };
            rows.push(json!({"label":label,"index":selected.len()}));
            selected.push(event.clone());
        }
        if rows.is_empty() {
            continue;
        }
        let mut day = json!({"items":rows});
        if count > 1 {
            day["heading"] = json!(match index {
                0 => "Today".to_string(),
                1 => "Tomorrow".to_string(),
                _ => date.format("%A, %-d %B").to_string(),
            })
        }
        days.push(day)
    }
    Ok((json!({"days":days,"title":title}), selected))
}

fn audible(event: &Value, prefs: &Value) -> bool {
    prefs["enabled"] != false
        && !items(&prefs["muted"]).contains(&event["sourceId"])
        && event["pending"] != true
        && event["response"] != "declined"
        && event["blockOf"].is_null()
        && event["workingLocation"].is_null()
        && event["cancelled"] != true
        && event["missing"] != true
        && !Key::from(event)
            .ok()
            .is_some_and(|key| Tag::read(&key, event).is_some())
}

type Alert = (Key, i64, i64);

fn due(events: &[Value], prefs: &Value, from: i64, at: i64) -> HashMap<Alert, Value> {
    let mut result = HashMap::new();
    for event in events {
        if !audible(event, prefs) {
            continue;
        }
        let (Ok(key), Ok(start)) = (Key::from(event), time(text(event, "start"))) else {
            continue;
        };
        if start <= at - LATE {
            continue;
        }
        let mut minutes = items(&event["reminders"])
            .iter()
            .filter_map(Value::as_i64)
            .collect::<Vec<_>>();
        let in_window = |when| when > from && when <= at + HORIZON;
        if event["allDay"] != true
            && in_window(start - MINUTE)
            && commands::meeting(event).is_some()
        {
            minutes.push(1)
        }
        for lead in minutes {
            if !(0..=40320).contains(&lead) {
                continue;
            }
            let when = start - lead * MINUTE;
            if in_window(when) {
                result.insert((key.clone(), start, when), event.clone());
            }
        }
    }
    result
}

fn notice(event: &Value, prefs: &Value, at: i64, start: i64) -> Value {
    let minutes = (start - at + 30000) / MINUTE;
    let mut body = if event["allDay"] == true {
        "All day".into()
    } else if minutes <= 0 {
        "Starts now".into()
    } else if minutes >= 60 {
        format!("Starts at {}", clock(start, prefs))
    } else {
        format!(
            "In {minutes} minute{}, at {}",
            if minutes == 1 { "" } else { "s" },
            clock(start, prefs)
        )
    };
    let place = text(event, "location");
    if !place.is_empty() && url::Url::parse(place).is_err() {
        body.push_str(" · ");
        body.push_str(place);
    }
    let mut value = json!({"title":event["title"],"body":body});
    if commands::meeting(event).is_some() {
        value["action"] = json!("Join meeting")
    }
    value
}

impl Backend {
    fn select(&self, event: Value) {
        *self.selected.lock().unwrap() = event;
        show(&self.app);
        self.notify("notifications:show-event", Value::Null);
    }

    pub(super) fn choose_event(&self, index: &Value) {
        let event = index
            .as_u64()
            .and_then(|i| self.agenda.tray.lock().unwrap().get(i as usize).cloned());
        if let Some(event) = event {
            self.select(event)
        }
    }

    pub(super) fn send_notice(&self, event: Value, value: Value) {
        if self.testing {
            return;
        }
        let id = self
            .app
            .state::<Service>()
            .next_id
            .fetch_add(1, Ordering::Relaxed);
        self.agenda.notices.lock().unwrap().insert(id, event);
        native(
            &self.app,
            json!({"op":"notification","id":id,"value":value}),
        );
    }

    pub(super) fn clicked(&self, message: &Value) {
        let Some(id) = message["id"].as_u64() else {
            return;
        };
        let event = self.agenda.notices.lock().unwrap().remove(&id);
        if let Some(event) = event {
            match text(message, "value") {
                "click" => self.select(event),
                "action" => {
                    if let Some(link) = commands::meeting(&event) {
                        if let Err(e) = self.browse(&link) {
                            self.problem(&e.to_string())
                        }
                    }
                }
                _ => (),
            }
        }
    }

    async fn alert(self: Arc<Self>, (key, start, when): Alert, held: Value) -> Result<()> {
        let delay = |ms: i64| Duration::from_millis((ms - now()).max(0) as u64);
        sleep(delay(when - 20000)).await;
        let deadline = if when <= now() { now() + 2000 } else { when };
        let fresh = if key.remote() {
            tokio::time::timeout(delay(deadline), self.fact(&key))
                .await
                .ok()
                .and_then(Result::ok)
        } else {
            None
        };
        sleep(delay(deadline)).await;
        let prefs: Value = self.profile.read("notifications.json")?.unwrap_or_default();
        let event = fresh.unwrap_or(held);
        let at = now();
        if self.running.load(Ordering::Acquire)
            && start > at - LATE
            && audible(&event, &prefs)
            && time(text(&event, "start"))? == start
        {
            self.send_notice(event.clone(), notice(&event, &prefs, at, start));
        }
        Ok(())
    }

    fn preferences(&self, file: &str) -> Value {
        match self.profile.read(file) {
            Ok(Some(prefs)) => prefs,
            Ok(None) => Value::Null,
            Err(e) => {
                self.problem(&e.to_string());
                Value::Null
            }
        }
    }

    pub(super) async fn agenda_loop(self: Arc<Self>) -> Result<()> {
        let mut from = now();
        let mut timers: HashMap<Alert, tokio::task::JoinHandle<()>> = HashMap::new();
        let mut events = vec![];
        let mut reload = true;
        let mut last = 0;
        while self.running.load(Ordering::Acquire) {
            let at = now();
            let today = commands::today()?;
            if reload || at - last >= 5 * MINUTE || last < today.start {
                match self
                    .held(Some(Range {
                        start: today.start.min(from),
                        end: at + 28 * 86400000 + HORIZON,
                    }))
                    .await
                {
                    Ok(rows) => {
                        events = rows;
                        last = at;
                    }
                    Err(e) => self.problem(&e.to_string()),
                }
            }
            let menu = self.preferences("menu-bar.json");
            let (view, selected) = tray(&events, at, &menu)?;
            *self.agenda.tray.lock().unwrap() = selected;
            native(&self.app, json!({"op":"tray","value":view}));
            let prefs = self.preferences("notifications.json");
            let plan = due(&events, &prefs, from, at);
            timers.retain(|key, task| {
                if key.2 > at && !plan.contains_key(key) {
                    task.abort();
                    return false;
                }
                key.2 > at - 86400000
            });
            for (key, event) in plan {
                timers.entry(key.clone()).or_insert_with(|| {
                    let this = self.clone();
                    tokio::spawn(async move {
                        if let Err(e) = this.clone().alert(key, event).await {
                            this.problem(&e.to_string())
                        }
                    })
                });
            }
            from = at;
            reload = tokio::select! {
                _=self.agenda.redraw.notified()=>true,
                _=sleep(Duration::from_millis((MINUTE-now()%MINUTE)as u64))=>false,
            };
        }
        for task in timers.values() {
            task.abort()
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn upcoming_calls_and_reminders_only_alert_once_and_respect_muting() -> Result<()> {
        let event = json!({"id":"1","sourceId":"work","start":"2026-03-01T10:00:00Z","reminders":[1,5],"videoUrl":"https://meet.google.com/test"});
        let at = time("2026-03-01T09:55:00Z")?;
        assert_eq!(due(&[event.clone()], &Value::Null, at - 1, at).len(), 2);
        assert_eq!(due(&[event.clone()], &Value::Null, at, at).len(), 1);
        assert!(due(&[event.clone()], &json!({"muted":["work"]}), at - 1, at).is_empty());
        for changes in [
            json!({"pending":true}),
            json!({"response":"declined"}),
            json!({"blockOf":{}}),
        ] {
            let mut row = event.clone();
            row.as_object_mut()
                .unwrap()
                .extend(changes.as_object().unwrap().clone());
            assert!(due(&[row], &Value::Null, at - 1, at).is_empty());
        }
        Ok(())
    }
    #[test]
    fn tray_keeps_current_events_but_counts_down_to_the_next_visible_one() -> Result<()> {
        let at = time("2026-03-01")? + 9 * 3600000;
        let make = |id: &str, offset: i64| json!({"sourceId":id,"id":id,"title":id,"start":mycal::iso(at+offset*MINUTE).unwrap(),"end":mycal::iso(at+90*MINUTE).unwrap()});
        let (view, items) = tray(
            &[make("hidden", 1), make("now", -5), make("next", 60)],
            at,
            &json!({"hidden":["hidden"]}),
        )?;
        assert_eq!(items.len(), 2);
        assert_eq!(view["title"], "next in 1 h 00 min");
        assert_eq!(items[0]["id"], "now");
        Ok(())
    }
}
