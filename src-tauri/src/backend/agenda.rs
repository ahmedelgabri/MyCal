use super::*;
use crate::{
    blocks::{Key, Tag},
    queue::strings,
};
use chrono::{Days, NaiveDate, TimeZone};
use std::future::Future;
use tokio::sync::{watch, Notify};

const MINUTE: i64 = 60_000;
const DAY: i64 = 24 * 60 * MINUTE;
const LATE: i64 = 5 * MINUTE;
const HORIZON: i64 = 10 * MINUTE;
const REPLAN: i64 = 5 * MINUTE;
const LEAD: i64 = 20_000;
const GRACE: i64 = 2_000;

#[derive(Default)]
pub(super) struct Agenda {
    pub redraw: Notify,
    preferences: Mutex<HashMap<String, Value>>,
    saving: Mutex<()>,
    notices: Mutex<HashMap<u64, Value>>,
}

pub(super) fn valid_preferences(file: &str, prefs: &Value) -> bool {
    prefs["use24Hour"].is_boolean()
        && match file {
            "notifications.json" => prefs["enabled"].is_boolean() && strings(&prefs["muted"]),
            "menu-bar.json" => {
                prefs["days"].as_u64().is_some_and(|n| (1..=7).contains(&n))
                    && strings(&prefs["hidden"])
                    && prefs["allDay"].is_boolean()
            }
            _ => false,
        }
}

/// The settings a file holds, or `None` when they are not valid.
fn saved_preferences(file: &str, mut prefs: Value) -> Option<Value> {
    if let ("menu-bar.json", Some(menu)) = (file, prefs.as_object_mut()) {
        // MyCal wrote this file before the setting for the days existed.
        menu.entry("days").or_insert(json!(1));
    }
    valid_preferences(file, &prefs).then_some(prefs)
}

fn clock(at: i64, prefs: &Value) -> String {
    crate::native::local_label(at, false, prefs["use24Hour"] != false)
}

fn midnight(day: NaiveDate) -> Result<i64> {
    commands::midnight(day)
        .map(|date| date.timestamp_millis())
        .context("Invalid local day")
}

fn short_title(title: &str) -> String {
    if title.encode_utf16().take(25).count() <= 24 {
        return title.to_owned();
    }
    // Keep Electron's UTF-16 budget without cutting through a surrogate pair.
    let mut remaining = 23;
    let short: String = title
        .chars()
        .take_while(|c| {
            if c.len_utf16() > remaining {
                return false;
            }
            remaining -= c.len_utf16();
            true
        })
        .collect();
    format!("{}…", short.trim_end())
}

fn tray(events: &[Value], at: i64, prefs: &Value) -> Result<Value> {
    let today = Local
        .timestamp_millis_opt(at)
        .single()
        .context("Invalid time")?
        .date_naive();
    let count = prefs["days"].as_u64().unwrap_or(1).clamp(1, 7);
    let until = midnight(today + Days::new(count))?;
    let shown = commands::listed(
        events
            .iter()
            .filter(|e| {
                (prefs["allDay"] == true || e["allDay"] != true)
                    && !items(&prefs["hidden"]).contains(&e["sourceId"])
                    && time(text(e, "end")).is_ok_and(|end| end > at)
                    && time(text(e, "start")).is_ok_and(|start| start < until)
            })
            .cloned()
            .collect(),
    );
    let mut days = vec![];
    let mut title = String::new();
    for index in 0..count {
        let date = today + Days::new(index);
        let from = if index == 0 { at } else { midnight(date)? };
        let end = midnight(date + Days::new(1))?;
        let mut rows = vec![];
        for event in &shown {
            let start = time(text(event, "start"))?;
            let all_day = event["allDay"] == true;
            let include = if all_day || index == 0 {
                time(text(event, "end"))? > from
            } else {
                start >= from
            };
            if start >= end || !include {
                continue;
            }
            let name = text(event, "title");
            if index == 0 && !all_day && start > at && title.is_empty() {
                title = format!(
                    "{} {}",
                    short_title(name),
                    crate::cli::starts_in(start - at, true)
                );
            }
            let label = if all_day {
                name.to_string()
            } else {
                format!("{} {name}", clock(start, prefs))
            };
            // A menu that is already open must keep selecting the same event across redraws.
            rows.push(json!({"label":label,"event":event}));
        }
        if rows.is_empty() {
            continue;
        }
        let mut day = json!({"items":rows});
        if count > 1 {
            day["heading"] = json!(match index {
                0 => "Today".to_string(),
                1 => "Tomorrow".to_string(),
                _ => crate::native::local_label(from, true, true),
            })
        }
        days.push(day)
    }
    Ok(json!({"days":days,"title":title}))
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
        && (event["tag"].is_null()
            || !Key::from(event)
                .ok()
                .is_some_and(|key| Tag::read(&key, event).is_some()))
}

// Use the saved reminder when offline or out of time, not when the provider
// answered that the event or share is missing. Staying silent isn't evidence
// of cancellation for the block engine.
fn alert_event(held: Value, fresh: Option<Result<Value>>) -> Option<Value> {
    match fresh {
        None => Some(held),
        Some(Ok(event)) => Some(event),
        Some(Err(error)) if network::retry(&error) => Some(held),
        Some(Err(_)) => None,
    }
}

type Alert = (Key, i64, i64);

fn due(events: &[Value], prefs: &Value, from: i64, at: i64) -> Vec<(Alert, Value)> {
    let mut result = Vec::new();
    let mut seen = HashSet::new();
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
        let in_window = |when| when > from && when <= at + HORIZON;
        let own = items(&event["reminders"]);
        let call = event["allDay"] != true
            && !own.iter().any(|lead| lead == 1)
            && in_window(start - MINUTE)
            && commands::meeting(event).is_some();
        for lead in own
            .iter()
            .filter_map(Value::as_i64)
            .chain(call.then_some(1))
        {
            let when = start.saturating_sub(lead.saturating_mul(MINUTE));
            if lead < 0 || !in_window(when) {
                continue;
            }
            let alert = (key.clone(), start, when);
            if seen.insert(alert.clone()) {
                result.push((alert, event.clone()));
            }
        }
    }
    result.sort_by_key(|((_, _, when), _)| *when);
    result
}

fn still_due(event: &Value, prefs: &Value, start: i64, at: i64) -> bool {
    start > at - LATE && audible(event, prefs) && time(text(event, "start")).ok() == Some(start)
}

// Like a scoped timer, dropping this entry interrupts both sleeps and the in-flight read.
struct Timer(tokio::task::JoinHandle<()>);

impl Drop for Timer {
    fn drop(&mut self) {
        self.0.abort();
    }
}

#[derive(Default)]
struct Timers(HashMap<Alert, Timer>);

impl Timers {
    fn plan(
        &mut self,
        due: Vec<(Alert, Value)>,
        at: i64,
        mut start: impl FnMut(Alert, Value) -> Timer,
    ) {
        let keys: HashSet<_> = due.iter().map(|(key, _)| key).collect();
        self.0.retain(|key, timer| {
            // A finished timer doubles as the record of an alert already handled.
            key.2 >= at - DAY && (key.2 <= at || timer.0.is_finished() || keys.contains(key))
        });
        for (key, event) in due {
            self.0
                .entry(key.clone())
                .or_insert_with(|| start(key, event));
        }
    }
}

fn schedule(when: i64, at: i64) -> (i64, i64) {
    let reread = (when - LEAD).max(at);
    let fire = if when <= at { at + GRACE } else { when };
    (reread, fire)
}

// Tokio's monotonic clock can pause during system sleep. On resume, recompute
// both the read-ahead and the delivery wait from wall time, even mid-request.
async fn until(at: i64, wake: &mut watch::Receiver<()>) {
    loop {
        let left = at - now();
        if left <= 0 {
            return;
        }
        tokio::select! {
            _ = sleep(Duration::from_millis(left as u64)) => (),
            result = wake.changed() => if result.is_err() { return },
        }
    }
}

async fn answer_by(
    alarm: impl Future<Output = ()>,
    reread: impl Future<Output = Result<Value>>,
) -> Option<Result<Value>> {
    tokio::pin!(alarm);
    tokio::select! {
        biased;
        _ = &mut alarm => None,
        answer = reread => {
            alarm.await;
            Some(answer)
        }
    }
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
    if let Some(url) = commands::meeting(event) {
        let app = commands::meeting_app(&url).unwrap_or("meeting");
        value["action"] = json!(format!("Join {app}"));
    }
    value
}

#[derive(Debug, PartialEq)]
enum Response {
    Open(Value),
    Join(String),
}

impl Agenda {
    fn response(&self, message: &Value) -> Option<Response> {
        let id = message["id"].as_u64()?;
        let event = self.notices.lock().unwrap().remove(&id)?;
        match text(message, "value") {
            "click" => Some(Response::Open(event)),
            // Never use a URL supplied by the response, only the checked meeting on the event.
            "action" => commands::meeting(&event).map(Response::Join),
            _ => None,
        }
    }
}

impl Backend {
    fn select(&self, event: Value) {
        // A test notification opens the window without consuming a pending event.
        if !event.is_null() {
            *self.selected.lock().unwrap() = event;
        }
        self.host.show();
        self.notify("notifications:show-event", Value::Null);
    }

    pub(super) fn choose_event(&self, event: &Value) {
        if event.is_object() {
            self.select(event.clone())
        }
    }

    pub(super) fn send_notice(&self, event: Value, value: Value) {
        if self.testing || !self.running.load(Ordering::Acquire) {
            return;
        }
        // Notification Center can retain old notices across launches. Never reuse a
        // sequential request ID that could join an entirely different meeting.
        let id = uuid::Uuid::new_v4().as_u128() as u64 & i64::MAX as u64;
        self.agenda.notices.lock().unwrap().insert(id, event);
        self.host
            .native(json!({"op":"notification","id":id,"value":value}));
    }

    pub(super) fn clicked(&self, message: &Value) {
        match self.agenda.response(message) {
            Some(Response::Open(event)) => self.select(event),
            Some(Response::Join(link)) => {
                if let Err(e) = self.browse(&link) {
                    self.problem(&e.to_string())
                }
            }
            None => (),
        }
    }

    async fn reread_event(self: &Arc<Self>, key: &Key, start: i64) -> Result<Value> {
        let range = Range {
            start,
            end: start + MINUTE,
        };
        let events = if key.remote() {
            self.reread(&key.source_id, range).await?;
            self.db().events(&[&key.source_id], Some(range))?
        } else if key.source_id.starts_with("mac:") {
            self.mac.events(range).await?
        } else if key.source_id.starts_with("ics:") {
            // Recurrence expansion must not hold up the alert deadline.
            let this = self.clone();
            tokio::task::spawn_blocking(move || this.feed_events(range)).await??
        } else {
            return Ok(json!({"missing":true}));
        };
        Ok(events
            .into_iter()
            .find(|e| e["sourceId"] == key.source_id && e["id"] == key.id)
            .unwrap_or_else(|| json!({"missing":true})))
    }

    async fn alert(
        self: Arc<Self>,
        (key, start, when): Alert,
        held: Value,
        mut wake: watch::Receiver<()>,
    ) {
        // Only a newly planned late reminder gets two seconds to recheck. An
        // existing timer that wakes up late must not acquire another delay.
        let (reread, fire) = schedule(when, now());
        until(reread, &mut wake).await;
        let fresh = answer_by(until(fire, &mut wake), self.reread_event(&key, start)).await;
        let Some(event) = alert_event(held, fresh) else {
            return;
        };
        let prefs = self.agenda_preferences("notifications.json");
        let at = now();
        if still_due(&event, &prefs, start, at) {
            let value = notice(&event, &prefs, at, start);
            self.send_notice(event, value);
        }
    }

    pub(super) fn agenda_preferences(&self, file: &str) -> Value {
        let mut current = self.agenda.preferences.lock().unwrap();
        current
            .entry(file.into())
            .or_insert_with(|| match self.profile.read(file) {
                Ok(Some(prefs)) => saved_preferences(file, prefs).unwrap_or_else(|| {
                    self.problem(&format!("Invalid settings in {file}"));
                    Value::Null
                }),
                Ok(None) => Value::Null,
                Err(e) => {
                    self.problem(&e.to_string());
                    Value::Null
                }
            })
            .clone()
    }

    pub(super) fn set_agenda_preferences(self: &Arc<Self>, file: &'static str, prefs: &Value) {
        self.agenda
            .preferences
            .lock()
            .unwrap()
            .insert(file.into(), prefs.clone());
        self.agenda.redraw.notify_one();
        // Preferences take effect immediately, even if the disk is full. Serialize
        // writes and always take the newest snapshot after acquiring the lock.
        let this = self.clone();
        tokio::task::spawn_blocking(move || {
            let _guard = this.agenda.saving.lock().unwrap();
            if let Err(error) = this.profile.save(file, &this.agenda_preferences(file)) {
                this.problem(&format!("Not saved: {file}: {error}"));
            }
        });
    }

    pub(super) async fn agenda_loop(self: Arc<Self>) -> Result<()> {
        let mut from = now();
        let mut next_plan = from;
        let (wake, _) = watch::channel(());
        let mut timers = Timers::default();
        let mut events = vec![];
        let mut reload = true;
        while self.running.load(Ordering::Acquire) {
            let at = now();
            let today = midnight(Local::now().date_naive())?;
            if reload || at >= next_plan || from < today || at < from {
                if at >= next_plan || at < from {
                    next_plan = at + REPLAN;
                }
                wake.send_replace(());
                let range = Range {
                    start: today.min(from),
                    // An alert can be 28 days early. An end that stays the same all day lets the
                    // Mac's calendars answer from their cache.
                    end: midnight(Local::now().date_naive() + Days::new(30))?,
                };
                match self.held(Some(range)).await {
                    Ok(rows) => {
                        events = rows;
                        let prefs = self.agenda_preferences("notifications.json");
                        timers.plan(due(&events, &prefs, from.min(at), at), at, |key, event| {
                            Timer(tokio::spawn(self.clone().alert(
                                key,
                                event,
                                wake.subscribe(),
                            )))
                        });
                        from = at;
                        reload = false;
                    }
                    Err(e) => {
                        // Leave both the old view and the timers intact. In particular,
                        // don't advance `from` past an alert we haven't seen yet.
                        self.problem(&e.to_string());
                        reload = true;
                    }
                }
            }
            if !reload && self.running.load(Ordering::Acquire) {
                let menu = self.agenda_preferences("menu-bar.json");
                match tray(&events, now(), &menu) {
                    Ok(view) => self.host.native(json!({"op":"tray","value":view})),
                    Err(e) => self.problem(&e.to_string()),
                }
            }
            let at = now();
            let wait = (MINUTE - at % MINUTE).min((next_plan - at).max(0));
            tokio::select! {
                _ = self.agenda.redraw.notified() => reload = true,
                _ = sleep(Duration::from_millis(wait as u64)) => (),
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn an_inaccessible_share_does_not_revive_a_stale_alert() {
        let saved = json!({"id":"a","sourceId":"icloud:a/b"});
        let refusal = |status| Some(Err(network::Refusal(status, String::new()).into()));
        assert_eq!(alert_event(saved.clone(), None), Some(saved.clone()));
        assert_eq!(
            alert_event(saved.clone(), refusal(503)),
            Some(saved.clone())
        );
        assert_eq!(alert_event(saved.clone(), refusal(403)), None);
        assert_eq!(alert_event(saved, refusal(404)), None);
    }

    #[test]
    fn upcoming_calls_and_reminders_only_alert_once_and_respect_muting() -> Result<()> {
        let event = json!({"id":"1","sourceId":"work","start":"2026-03-01T10:00:00Z","reminders":[1,5],"videoUrl":"https://meet.google.com/test"});
        let at = time("2026-03-01T09:55:00Z")?;
        assert_eq!(
            due(std::slice::from_ref(&event), &Value::Null, at - 1, at).len(),
            2
        );
        assert_eq!(
            due(std::slice::from_ref(&event), &Value::Null, at, at).len(),
            1
        );
        assert!(due(
            std::slice::from_ref(&event),
            &json!({"muted":["work"]}),
            at - 1,
            at
        )
        .is_empty());
        for changes in [
            json!({"pending":true}),
            json!({"response":"declined"}),
            json!({"blockOf":{}}),
            json!({"workingLocation":{}}),
            json!({"missing":true}),
            json!({"cancelled":true}),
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
        let make = |id: &str, offset: i64| json!({"sourceId":id,"id":id,"title":id,"start":crate::iso(at+offset*MINUTE).unwrap(),"end":crate::iso(at+90*MINUTE).unwrap()});
        let view = tray(
            &[make("hidden", 1), make("now", -5), make("next", 60)],
            at,
            &json!({"hidden":["hidden"]}),
        )?;
        let rows = items(&view["days"][0]["items"]);
        assert_eq!(rows.len(), 2);
        assert_eq!(view["title"], "next in 1 h 00 min");
        assert_eq!(rows[0]["event"]["id"], "now");
        assert!(view["days"][0].get("heading").is_none());
        Ok(())
    }

    #[test]
    fn invalid_saved_settings_are_not_partially_applied() {
        let menu = json!({"days":7,"allDay":false,"hidden":[],"use24Hour":true});
        let alerts = json!({"enabled":false,"muted":["home"],"use24Hour":false});
        assert!(valid_preferences("menu-bar.json", &menu));
        assert!(valid_preferences("notifications.json", &alerts));
        assert!(!valid_preferences("menu-bar.json", &alerts));
        assert!(!valid_preferences(
            "notifications.json",
            &json!({"enabled":false})
        ));
        let mut menu = menu;
        menu["days"] = json!(8);
        assert!(!valid_preferences("menu-bar.json", &menu));
    }

    #[test]
    fn a_menu_saved_before_it_had_days_lists_one_day() {
        let saved = json!({"allDay":true,"hidden":["home"],"use24Hour":false});
        assert_eq!(
            saved_preferences("menu-bar.json", saved),
            Some(json!({"allDay":true,"hidden":["home"],"use24Hour":false,"days":1}))
        );
        assert_eq!(saved_preferences("menu-bar.json", json!([])), None);
    }

    #[test]
    fn tagged_copies_are_silent_but_self_and_unreadable_tags_are_not() -> Result<()> {
        let mut event = json!({"id":"a","sourceId":"google:x/a","uid":"meeting","revision":"1"});
        let tag = Tag::new(&Key::from(&event)?, &event, "details")?;
        event["tag"] = tag.stored();
        assert!(audible(&event, &Value::Null));
        event["sourceId"] = json!("google:x/b");
        assert!(!audible(&event, &Value::Null));
        event["tag"] = json!({"kind":"block"});
        assert!(audible(&event, &Value::Null));
        Ok(())
    }

    #[test]
    fn call_reminders_are_added_once_in_due_order_except_on_all_day_events() -> Result<()> {
        let mut e = json!({"sourceId":"mac:a","id":"a","start":"2026-03-01T10:00:00Z",
            "reminders":[0,10,10],"location":"https://us01.zoom.us/j/123"});
        let start = time(text(&e, "start"))?;
        let times = |event: &Value, from| {
            due(
                std::slice::from_ref(event),
                &Value::Null,
                from,
                start - HORIZON,
            )
            .into_iter()
            .map(|((_, _, at), _)| (start - at) / MINUTE)
            .collect::<Vec<_>>()
        };
        assert_eq!(times(&e, start - HORIZON - 1), [10, 1, 0]);
        assert_eq!(times(&e, start - HORIZON), [1, 0]);
        e["allDay"] = json!(true);
        assert_eq!(times(&e, start - HORIZON), [0]);
        Ok(())
    }

    #[tokio::test]
    async fn replanning_cancels_only_future_timers_and_never_duplicates() -> Result<()> {
        let event =
            json!({"sourceId":"ics:a","id":"a","start":"2026-03-01T10:00:00Z","reminders":[10]});
        let when = time(text(&event, "start"))? - 10 * MINUTE;
        let plan = due(&[event], &Value::Null, when - MINUTE, when - MINUTE);
        let mut timers = Timers::default();
        let launch = |_, _| Timer(tokio::spawn(std::future::pending()));
        let unexpected = |_, _| -> Timer { panic!("duplicate timer") };
        timers.plan(plan.clone(), when - MINUTE, launch);
        let first = timers.0.values().next().unwrap().0.abort_handle();
        timers.plan(plan.clone(), when - MINUTE, unexpected);
        timers.plan(vec![], when - 1, unexpected);
        assert!(timers.0.is_empty());
        tokio::task::yield_now().await;
        assert!(first.is_finished());
        timers.plan(plan.clone(), when - 1, launch);
        timers.plan(vec![], when, unexpected);
        timers.plan(plan, when + 1, unexpected);
        assert_eq!(timers.0.len(), 1);
        timers.plan(vec![], when + DAY + 1, unexpected);
        assert!(timers.0.is_empty());
        Ok(())
    }

    #[tokio::test]
    async fn an_early_answer_waits_for_the_alarm_a_slow_read_is_cancelled() {
        use tokio::sync::oneshot;
        let (ring, alarm) = oneshot::channel();
        let early = answer_by(async { alarm.await.unwrap() }, async { Ok(json!("fresh")) });
        tokio::pin!(early);
        tokio::select! {
            biased;
            _ = &mut early => panic!("fired early"),
            _ = std::future::ready(()) => (),
        }
        ring.send(()).unwrap();
        assert_eq!(early.await.unwrap().unwrap(), "fresh");
        let (reply, slow) = oneshot::channel();
        assert!(answer_by(async {}, async { slow.await.unwrap() })
            .await
            .is_none());
        assert!(reply.is_closed());
    }

    #[test]
    fn a_late_plan_has_a_short_grace_but_an_existing_timer_expires_after_sleep() -> Result<()> {
        let mut e =
            json!({"sourceId":"mac:a","id":"a","start":"2026-03-01T10:00:00Z","reminders":[10]});
        let start = time(text(&e, "start"))?;
        let when = start - 10 * MINUTE;
        let wake = start + 3 * MINUTE;
        assert_eq!(schedule(when, when - MINUTE), (when - 20_000, when));
        assert_eq!(schedule(when, when - 1), (when - 1, when));
        assert_eq!(schedule(when, wake), (wake, wake + 2000));
        assert_eq!(due(&[e.clone()], &Value::Null, when - 1, wake).len(), 1);
        assert!(due(&[e.clone()], &Value::Null, when - 1, start + LATE).is_empty());
        assert!(still_due(&e, &Value::Null, start, wake));
        assert!(!still_due(&e, &Value::Null, start, start + LATE));
        assert!(!still_due(&e, &json!({"enabled":false}), start, when));
        assert!(!still_due(&e, &json!({"muted":["mac:a"]}), start, when));
        assert!(!still_due(
            &json!({"missing":true}),
            &Value::Null,
            start,
            when
        ));
        e["start"] = json!("2026-03-01T11:00:00Z");
        assert!(!still_due(&e, &Value::Null, start, when));
        Ok(())
    }

    #[test]
    fn reminder_text_rounds_at_delivery_and_offers_only_secure_meeting_actions() {
        let start = 10 * 60 * MINUTE;
        let mut e =
            json!({"title":"Call","location":"Room","description":"https://meet.google.com/test"});
        let at = clock(start, &Value::Null);
        let payload = |event: &Value, left| notice(event, &Value::Null, start - left, start);
        assert_eq!(payload(&e, 29_999)["body"], "Starts now · Room");
        assert_eq!(
            payload(&e, 30_000)["body"],
            format!("In 1 minute, at {at} · Room")
        );
        assert_eq!(
            payload(&e, 90_000)["body"],
            format!("In 2 minutes, at {at} · Room")
        );
        assert_eq!(
            payload(&e, 60 * MINUTE)["body"],
            format!("Starts at {at} · Room")
        );
        assert_eq!(payload(&e, 0)["action"], "Join Google Meet");
        e["location"] = json!("https://us02.zoom.us/j/123");
        e["allDay"] = json!(true);
        assert_eq!(payload(&e, 0)["body"], "All day");
        assert_eq!(payload(&e, 0)["action"], "Join Zoom");
        e["videoUrl"] = json!("https://example.org/call");
        assert_eq!(payload(&e, 0)["action"], "Join meeting");
        let unsafe_link =
            json!({"videoUrl":"http://example.org","location":"https://user@zoom.us/"});
        assert!(payload(&unsafe_link, 0).get("action").is_none());
    }

    #[test]
    fn clicks_actions_and_dismissals_take_the_original_notice_only_once() {
        let agenda = Agenda::default();
        let e = json!({"id":"event","videoUrl":"https://example.org/call"});
        let respond = |value: &str| {
            agenda.response(&json!({"id":1,"value":value,"url":"https://other.invalid"}))
        };
        for (choice, expected) in [
            ("click", Some(Response::Open(e.clone()))),
            (
                "action",
                Some(Response::Join("https://example.org/call".to_string())),
            ),
            ("dismiss", None),
        ] {
            agenda.notices.lock().unwrap().insert(1, e.clone());
            assert_eq!(respond(choice), expected);
            assert_eq!(respond("click"), None);
        }
        agenda.notices.lock().unwrap().insert(1, Value::Null);
        assert_eq!(respond("action"), None);
    }

    #[test]
    fn tray_groups_spanning_all_days_but_lists_overnight_calls_only_once() -> Result<()> {
        let at = time("2026-03-01")? + 12 * 60 * MINUTE;
        let e = json!({"id":"a","sourceId":"home","title":"Trip","allDay":true,"start":"2026-03-01","end":"2026-03-03"});
        let call = json!({"id":"b","sourceId":"home","title":"Call","uid":"call",
            "start":crate::iso(at + 9 * MINUTE)?,"end":crate::iso(at + 15 * 60 * MINUTE)?});
        let mut copy = call.clone();
        copy["sourceId"] = json!("work");
        let view = tray(&[call, e, copy], at, &json!({"allDay":true,"days":3}))?;
        assert_eq!(view["title"], "Call in 09 min");
        assert_eq!(items(&view["days"]).len(), 2);
        let today = &view["days"][0];
        assert_eq!(today["heading"], "Today");
        assert_eq!(items(&today["items"]).len(), 2);
        assert_eq!(today["items"][0]["label"], "Trip");
        assert_eq!(today["items"][1]["event"]["sourceId"], "work");
        assert_eq!(view["days"][1]["heading"], "Tomorrow");
        assert_eq!(items(&view["days"][1]["items"]).len(), 1);
        assert_eq!(
            short_title("1234567890123456789012 😀"),
            "1234567890123456789012…"
        );
        Ok(())
    }
}
