use super::*;

fn account_of(source: &str) -> &str {
    source.split('/').next().unwrap_or_default()
}

fn reminders(value: &Value) -> Vec<i64> {
    let mut offsets: Vec<_> = items(value).iter().filter_map(Value::as_i64).collect();
    offsets.sort_unstable();
    offsets
}

fn has_pending(store: &Store, source: &str) -> Result<bool> {
    Ok(store
        .pending()?
        .iter()
        .any(|row| row.active() && account_of(row.source()) == account_of(source)))
}

// Preserve the first answer order, including accounts currently reporting success.
// The Electron app uses Map insertion order to choose the first message of equal severity.
pub(super) type Answers = indexmap::IndexMap<String, Option<SyncFailure>>;

pub(super) struct SyncFailure {
    offline: bool,
    message: String,
}

// A removal is not a successful sync. Keep the last success time and block count,
// and report the worst remaining provider failure, not a removed account's message.
fn update_status(state: &mut Value, errors: &Answers) {
    let (status, message) = match errors.values().flatten().min_by_key(|e| e.offline) {
        Some(error) => (
            if error.offline { "offline" } else { "error" },
            error.message.as_str(),
        ),
        None => ("ok", ""),
    };
    state["state"] = json!(status);
    state["message"] = json!(message);
}

fn forget_status(state: &mut Value, errors: &mut Answers, id: &str) {
    errors.shift_remove(id);
    update_status(state, errors);
}

#[derive(Default)]
struct Drain {
    batch: std::vec::IntoIter<Pending>,
    waiting: HashSet<String>,
}

impl Drain {
    fn next(&mut self, store: &Store) -> Result<Option<Pending>> {
        let eligible =
            |row: &Pending| row.active() && !self.waiting.contains(account_of(row.source()));
        if let Some(row) = self.batch.find(eligible) {
            return Ok(Some(row));
        }
        // Enqueue doesn't take the sync lock. Pick up edits committed while a
        // previous request was in flight, without retrying a blocked account.
        self.batch = store.pending()?.into_iter();
        Ok(self.batch.find(eligible))
    }

    fn defer(&mut self, source: &str, error: &anyhow::Error) -> bool {
        if !network::retry(error) {
            return false;
        }
        self.waiting.insert(account_of(source).to_owned());
        true
    }
}

fn normalize_page(page: &google::Page, cal: &Value, defaults: &Value) -> Result<Vec<Value>> {
    let mut events = vec![];
    for raw in &page.rows {
        if let Some(mut event) = google::normalize(
            raw,
            text(cal, "id"),
            cal["writable"] == true,
            page.reminders.as_ref().unwrap_or(defaults),
        )? {
            if cal["person"].is_object() && text(raw, "summary").trim().is_empty() {
                event["title"] = json!("Busy");
            }
            events.push(event);
        }
    }
    Ok(events)
}

impl Backend {
    fn cloud_colors(&self, account: &str) -> Result<HashMap<String, String>> {
        Ok(self
            .db()
            .json_setting(&format!("icloud-colors:{account}"))?
            .unwrap_or_default())
    }

    pub(super) async fn account_color(&self, source: &str, color: &str) -> Result<()> {
        let (account, id) = source
            .split_once('/')
            .ok_or_else(|| invalid("Invalid calendar source ID."))?;
        let _lock = self.sync.lock().await;
        let _access = self.account_gate(account).write_owned().await;
        ensure!(
            self.profile.accounts()?.iter().any(|a| a.id == account),
            unknown(account, format!("Unknown account: {account}"))
        );
        let calendar = self
            .sources(account)?
            .into_iter()
            .find(|c| c["id"] == source)
            .ok_or_else(|| {
                invalid("This calendar is no longer in the account. Reload and try again.")
            })?;
        if account.starts_with("icloud:") {
            ensure!(
                color
                    .strip_prefix('#')
                    .is_some_and(|s| s.len() == 6 && s.bytes().all(|b| b.is_ascii_hexdigit())),
                invalid("Invalid calendar color.")
            );
            let mut colors = self.cloud_colors(account)?;
            colors.insert(id.into(), color.into());
            return self.db().save_setting(
                &format!("icloud-colors:{account}"),
                &serde_json::to_string(&colors)?,
            );
        }
        if calendar["person"].is_object() {
            for person in self.people.lock().unwrap().iter_mut() {
                if person["accountId"] == account && person["email"] == id {
                    person["color"] = json!(color);
                }
            }
            return self.save_people();
        }
        let answer = self.google.calendar(source)?.color(color).await;
        self.result(account, answer.as_ref().err());
        answer?;
        self.patch_calendar(account, id, "color", json!(color))
    }

    fn patch_calendar(&self, account: &str, id: &str, key: &str, value: Value) -> Result<()> {
        let db = self.db();
        let mut calendars = db.calendars(account)?;
        if let Some(cal) = calendars.iter_mut().find(|c| c["id"] == id) {
            cal[key] = value;
            db.save_calendars(account, &calendars)?;
        }
        Ok(())
    }

    fn save_list(&self, id: &str, calendars: &[Value]) -> Result<()> {
        let db = self.db();
        if id.starts_with("google:") {
            let previous = db.calendars(id)?;
            for cal in calendars {
                let key = text(cal, "id");
                if previous.iter().any(|old| {
                    old["id"] == key
                        && reminders(&old["defaultReminders"])
                            != reminders(&cal["defaultReminders"])
                }) {
                    db.invalidate(&format!("{id}/{key}"), true)?;
                }
            }
        }
        db.save_calendars(id, calendars)
    }

    pub(super) fn sources(&self, account: &str) -> Result<Vec<Value>> {
        let mut calendars = self.db().calendars(account)?;
        if account.starts_with("icloud:") {
            let colors = self.cloud_colors(account)?;
            for calendar in &mut calendars {
                if let Some(color) = colors.get(text(calendar, "id")) {
                    calendar["color"] = json!(color);
                }
            }
        }
        for p in self
            .people
            .lock()
            .unwrap()
            .iter()
            .filter(|p| p["accountId"] == account)
        {
            let mut cal = json!({"id":p["email"],"title":p["email"],"writable":false,"person":{"saved":p["saved"]}});
            if let Some(color) = p.get("color") {
                cal["color"] = color.clone()
            }
            calendars.push(cal);
        }
        for c in &mut calendars {
            c["id"] = json!(format!("{account}/{}", text(c, "id")));
        }
        Ok(calendars)
    }

    pub(super) fn result(&self, key: &str, error: Option<&anyhow::Error>) {
        let key = account_of(key);
        let mut state = self.state.lock().unwrap();
        let before = (state["state"].clone(), state["message"].clone());
        let mut errors = self.answers.lock().unwrap();
        if let Some(e) = error {
            errors.insert(
                key.to_owned(),
                Some(SyncFailure {
                    offline: e.is::<reqwest::Error>(),
                    message: if e.is::<reqwest::Error>() {
                        format!(
                            "No connection to {}",
                            if key.starts_with("icloud:") {
                                "iCloud"
                            } else {
                                "Google"
                            }
                        )
                    } else {
                        e.to_string()
                    },
                }),
            );
        } else {
            errors.insert(key.to_owned(), None);
            state["lastSuccess"] = json!(now());
        }
        update_status(&mut state, &errors);
        if before != (state["state"].clone(), state["message"].clone()) {
            self.status_changed(&state);
        }
    }

    fn status_changed(&self, state: &Value) {
        self.notify("sync:status-changed", state.clone());
        if state["state"] == "ok" {
            // The account answered again. Wake the queue outside this
            // request's critical section, coalescing any concurrent retries.
            self.turns.retry.notify_one();
        }
    }

    pub(super) fn reached<T>(&self, source: &str, answer: Result<T>) -> Result<T> {
        if source.starts_with("icloud:") {
            self.check_cloud_access(source, &answer);
        }
        self.result(source, answer.as_ref().err());
        answer
    }

    pub(super) fn after_write<T>(&self, source: &str, answer: Result<T>) -> Result<T> {
        let answer = self.reached(source, answer);
        let cloud = source.starts_with("icloud:");
        // Even a refused operation can have changed an earlier part of a series.
        if !answer.as_ref().is_err_and(|e| {
            e.is::<reqwest::Error>()
                || (cloud
                    && (matches!(network::status(e), Some(401 | 429))
                        || e.is::<mycal::icloud::changes::NotApplied>()))
        }) {
            self.invalidate_source(source)?;
            if cloud {
                self.changed();
            }
        }
        answer
    }

    pub(super) async fn list(&self, cached: bool) -> Result<Value> {
        let listed = self.profile.accounts()?;
        // Never wait behind a provider to show the cached sidebar.
        let answers = futures_util::future::join_all(listed.iter().map(|account| async move {
            if cached {
                return Ok(None);
            }
            let id = &account.id;
            let _access = self.read_account(id).await;
            if !self.profile.accounts()?.iter().any(|a| a.id == *id) {
                return Ok(None);
            }
            let result = if account.provider == "icloud" {
                self.cloud(id, true).await.map(|c| c.calendars.clone())
            } else {
                self.google.calendars(id).await
            };
            self.result(id, result.as_ref().err());
            match result {
                Ok(cals) => {
                    self.save_list(id, &cals)?;
                    Ok(None)
                }
                Err(e) => {
                    Ok::<_, anyhow::Error>(Some(json!({"sourceId":id,"message":e.to_string()})))
                }
            }
        }))
        .await;
        let mut accounts = vec![];
        let mut errors = vec![];
        let remaining = if cached {
            None
        } else {
            Some(self.profile.accounts()?)
        };
        for (account, answer) in listed.into_iter().zip(answers) {
            if remaining
                .as_ref()
                .is_some_and(|all| !all.iter().any(|a| a.id == account.id))
            {
                continue;
            }
            let id = &account.id;
            if let Some(error) = answer? {
                errors.push(error);
            }
            let mut shown = serde_json::to_value(&account)?;
            shown["calendars"] = Value::Array(self.sources(id)?);
            if self.google.signed_out(id).await || self.revoked.lock().unwrap().contains(id) {
                errors.retain(|e| e["sourceId"] != *id);
                shown["needsSignIn"] = json!(true)
            }
            accounts.push(shown);
        }
        Ok(json!({"accounts":accounts,"errors":errors}))
    }

    pub(super) async fn login_google(self: &Arc<Self>, hint: Option<&str>) -> Result<Value> {
        let (account, contacts) = self
            .google
            .sign_in(hint, |url| self.browse(url.as_str()))
            .await?;
        let id = &account.id;
        if !contacts {
            Self::save_contacts(&self.db(), id, None)?
        } else {
            match self.google.contacts(id).await {
                Ok(found) => Self::save_contacts(&self.db(), id, Some(found))?,
                Err(_) if self.google.signed_out(id).await => {
                    anyhow::bail!("Sign in again to {}.", account.email)
                }
                Err(e) => {
                    self.problem(&e.to_string());
                    Self::retry_contacts(&self.db(), id)?;
                }
            }
        }
        self.notify("accounts:changed", Value::Null);
        self.after_connect(hint.is_some());
        Ok(serde_json::to_value(account)?)
    }

    pub(super) async fn remove(&self, id: &str) -> Result<()> {
        // A renderer can still enqueue while the block dialog's answer is
        // being applied. Check again under the same mutex used by submit.
        let _links = self.link_edits.lock().await;
        let _access = self.account_gate(id).write_owned().await;
        self.profile.remove(&self.db(), id)?;
        self.reset_cloud_poll(id);
        self.search_cache.invalidate_accounts();
        self.google.forget(id).await;
        self.clouds.lock().unwrap().remove(id);
        self.revoked.lock().unwrap().remove(id);
        // Once the profile is committed the sidebar and status must agree, even
        // if one of the auxiliary files can no longer be updated.
        let links = self.remove_links(id);
        self.people.lock().unwrap().retain(|p| p["accountId"] != id);
        let people = self.save_people();
        {
            let mut state = self.state.lock().unwrap();
            forget_status(&mut state, &mut self.answers.lock().unwrap(), id);
            self.status_changed(&state);
        }
        self.notify("accounts:changed", Value::Null);
        self.changed();
        links?;
        people
    }

    pub(super) async fn fetch_google(
        &self,
        cal: &Value,
        range: Range,
        cursor: Option<(Range, String)>,
        retain: bool,
    ) -> Result<sync::Fetched> {
        let source = text(cal, "id");
        let (account, id) = source.split_once('/').context("Missing calendar ID")?;
        let person = cal["person"].is_object();
        let range = cursor.as_ref().map_or(range, |(range, _)| *range);
        let mut defaults = None;
        if let Some((_, token)) = cursor {
            match self.google.events(account, id, range, Some(&token)).await {
                Err(e) if network::status(&e) != Some(410) => return Err(e),
                Ok(page) if page.token.is_some() => {
                    defaults = page
                        .reminders
                        .as_ref()
                        .filter(|v| !person && reminders(v) != reminders(&cal["defaultReminders"]))
                        .cloned();
                    if defaults.is_none() {
                        let events = normalize_page(&page, cal, &cal["defaultReminders"])?;
                        let removed: Vec<_> = page
                            .rows
                            .iter()
                            .filter(|item| item["status"] == "cancelled")
                            .map(|item| text(item, "id").to_owned())
                            .collect();
                        if let Some(changed) = self.db().google_delta(
                            source,
                            range,
                            &events,
                            &removed,
                            page.token.as_deref().unwrap(),
                        )? {
                            return Ok(sync::Fetched {
                                changed,
                                ..Default::default()
                            });
                        }
                    }
                }
                _ => {}
            }
        }
        let (events, token) = match self.google.events(account, id, range, None).await {
            Err(e) if person && matches!(network::status(&e), Some(403 | 404)) => {
                let free = self.google.busy(account, &[id], range).await?;
                let data = &free[id];
                ensure!(
                    data.is_object() && items(&data["errors"]).is_empty(),
                    "There is no calendar for {id}."
                );
                let events:Vec<_>=items(&data["busy"]).iter().map(|slot|json!({"sourceId":source,"id":format!("busy-{}",text(slot,"start")),"start":slot["start"],"end":slot["end"],"title":"Busy","allDay":false,"busy":true,"editable":false,"recurring":false})).collect();
                (events, None)
            }
            result => {
                let page = result?;
                (
                    normalize_page(
                        &page,
                        cal,
                        defaults.as_ref().unwrap_or(&cal["defaultReminders"]),
                    )?,
                    page.token,
                )
            }
        };
        let mode = if retain {
            Snapshot::Reset { unreadable: &[] }
        } else {
            Snapshot::Full { unreadable: &[] }
        };
        let changed = self.db().write(
            source,
            range,
            &events,
            now(),
            if retain { token.as_deref() } else { None },
            mode,
        )?;
        if let Some(offsets) = defaults {
            self.patch_calendar(account, id, "defaultReminders", offsets)?;
        }
        let mut fetched = sync::Fetched {
            changed,
            ..Default::default()
        };
        if !retain {
            for (position, event) in events.iter().enumerate() {
                fetched.order.insert(text(event, "id").to_owned(), position);
            }
        }
        Ok(fetched)
    }

    pub(super) async fn held(&self, range: Option<Range>) -> Result<Vec<Value>> {
        let sources = self.calendars_by_hash()?;
        let active: HashSet<_> = sources.values().map(String::as_str).collect();
        // A drain must not settle an edit between reading the old cache
        // and reading the pending overlay for that same snapshot.
        let mut events = self.db().overlaid(range)?;
        // The cache can outlive a subscription or a temporary person lookup.
        events.retain(|event| active.contains(text(event, "sourceId")));
        if let Ok(rows) = self.mac.events(range.unwrap_or_else(retained)).await {
            events.extend(rows);
        }
        events.extend(self.feed_events(range.unwrap_or_else(retained))?);
        if let Some(range) = range {
            events.retain(|e| range.overlaps(e))
        }
        self.annotate(&mut events, &sources)?;
        Ok(events)
    }

    pub(super) async fn events(self: &Arc<Self>, range: Range) -> Result<Value> {
        let (view, mac) = tokio::join!(self.view(range), self.mac.events(range));
        let (mut included, mut errors) = view?;
        let sources = self.calendars_by_hash()?;
        let active: HashSet<_> = sources.values().collect();
        let mut local = match mac {
            Ok(rows) => rows,
            Err(error) => {
                errors.push(json!({"sourceId":"mac","message":error.to_string()}));
                Vec::new()
            }
        };
        local.extend(self.feed_events(range)?);
        // A write can invalidate a completed list while another calendar is
        // still responding. Retry just those sources, never stale delta rows.
        let mut retried = false;
        let (mut events, writes) = loop {
            let mut missing = Vec::new();
            {
                let db = self.db();
                let mut base = Vec::new();
                for (id, order) in included.iter().filter(|(id, _)| active.contains(*id)) {
                    if db.partially_held(id, range)? {
                        // Only the first answer follows Google's list order.
                        // Always use current rows, never pre-write contents.
                        let mut rows = db.events(Some(id), Some(range))?;
                        if !order.is_empty() {
                            rows.sort_by_key(|event| {
                                order.get(text(event, "id")).copied().unwrap_or(usize::MAX)
                            });
                        }
                        base.extend(rows);
                    } else if retried {
                        errors.push(json!({"sourceId":id,"message":"Calendar changed while loading. Refresh and try again."}));
                    } else {
                        missing.push(id.clone());
                    }
                }
                // Read the pending overlay under the same lock as the base.
                if missing.is_empty() {
                    break (base, db.pending()?);
                }
            }
            for id in missing {
                match self.reread(&id, range).await {
                    Ok(order) => {
                        included.insert(id, order);
                    }
                    Err(error) => {
                        included.shift_remove(&id);
                        errors.push(json!({"sourceId":id,"message":error.to_string()}));
                    }
                }
            }
            retried = true;
        };
        events.append(&mut local);
        for write in &writes {
            write.apply(&mut events);
        }
        self.annotate(&mut events, &sources)?;
        errors.extend(
            self.feed_errors
                .lock()
                .unwrap()
                .iter()
                .map(|(key, msg)| json!({"sourceId":key,"message":msg})),
        );
        errors.extend(writes.iter().filter_map(Pending::issue));
        let mut answer = json!({"errors":errors});
        // json! would copy each event.
        answer["events"] = Value::Array(events);
        Ok(answer)
    }

    async fn perform(&self, row: &mut Pending) -> Result<bool> {
        row.validate()?;
        let source = row.source().to_owned();
        if source.starts_with("icloud:") {
            let session = self
                .cloud_for_write(&source)
                .await
                .map_err(network::unavailable)?;
            let result = session
                .perform(row, |item| self.db().checkpoint(item))
                .await;
            let (event, acknowledged) = self.after_write(&source, result)?;
            if let Some(event) = event {
                self.db().insert(&event)?;
            } else if row.write["kind"] == "delete" {
                self.db().delete_event(&source, text(row.target(), "id"))?;
            }
            return Ok(acknowledged);
        }
        let cal = self.google.calendar(&source)?;
        let result = async {
            let w = &row.write;
            match text(w, "kind") {
                "create" => {
                    let id = text(w, "tempId").trim_start_matches("pending-");
                    let account = source.split_once('/').context("Missing calendar")?.0;
                    let meet = self
                        .sources(account)
                        .map_err(network::unavailable)?
                        .iter()
                        .any(|c| c["id"] == source && c["canAddMeet"] != false);
                    let created = cal.create(id, &w["fields"], meet).await?;
                    self.db().insert(&created)?;
                }
                "update" => cal.update(row, |item| self.db().checkpoint(item)).await?,
                "delete" => cal.delete(w).await?,
                _ => anyhow::bail!("Unknown write"),
            }
            Ok(true)
        }
        .await;
        self.after_write(&source, result)
    }

    // All callers hold sync, which also serializes direct mutations and removal.
    pub(super) async fn drain(&self) -> Result<bool> {
        let mut pass = Drain::default();
        let mut changed = false;
        loop {
            let Some(mut row) = pass.next(&self.db())? else {
                break;
            };
            let source = row.source().to_owned();
            let _blocks = if row.write["kind"] == "create" {
                None
            } else {
                Some(self.block_pass.lock().await)
            };
            let sent = {
                let _account = self.read_account(&source).await;
                let _calendar = if source.starts_with("google:") {
                    Some(self.gate(&source).write_owned().await)
                } else {
                    None
                };
                self.perform(&mut row).await
            };
            if let Err(e) = sent {
                if pass.defer(&source, &e) {
                    if !source.starts_with("icloud:") && e.is::<reqwest::Error>() {
                        break;
                    }
                    continue;
                }
                if source.starts_with("icloud:") {
                    row.write["icloud"]["failure"] =
                        json!(row.refusal(&e.to_string(), network::status(&e) == Some(0)));
                    self.db().checkpoint(&row)?;
                    changed = true;
                    continue;
                }
                self.notify("notice", json!(row.refusal(&e.to_string(), false)));
            } else if row.write["kind"] != "create" {
                // A failed secondary write must not replay the confirmed original.
                match self.follow_write(&row, sent?).await {
                    Ok(warnings) => {
                        for warning in items(&warnings) {
                            self.notify("notice", warning.clone());
                        }
                    }
                    Err(error) => self.problem(&error.to_string()),
                }
            }
            self.db().settle(row.key)?;
            changed = true;
        }
        Ok(changed)
    }

    // Called with sync held through the direct mutation. An online-only write
    // must not overtake older, still-unsent edits to the same account.
    pub(super) async fn before_direct_write(&self, source: &str) -> Result<()> {
        if !has_pending(&self.db(), source)? {
            return Ok(());
        }
        if self.drain().await? {
            self.changed();
        }
        ensure!(
            !has_pending(&self.db(), source)?,
            "Wait for earlier changes to sync, then try again."
        );
        Ok(())
    }

    pub async fn flush_on_exit(&self) {
        self.flush_writes().await;
        let _blocks = self.block_pass.lock().await;
        // An EventKit edit can still be updating its linked calendar.
        let _links = self.link_edits.lock().await;
    }

    pub(super) async fn flush_writes(&self) {
        // A renderer flush may enqueue a delete still in its Undo window.
        let _guard = self.sync.lock().await;
        match self.drain().await {
            Ok(true) => self.changed(),
            Ok(false) => (),
            Err(e) => self.problem(&e.to_string()),
        }
    }

    pub(super) async fn submit(self: &Arc<Self>, mut write: Value) -> Result<Value> {
        let source = if write["kind"] == "update" {
            text(&write["change"], "sourceId")
        } else {
            text(&write, "sourceId")
        };
        let (account, _) = source.split_once('/').context("Invalid source")?;
        ensure!(
            self.sources(account)?.iter().any(|c| c["id"] == source
                && (c["writable"] == true
                    || (source.starts_with("icloud:") && write["kind"] != "create"))),
            "This calendar is read-only."
        );
        let account = account.to_owned();
        if source.starts_with("icloud:") && !self.prepare_cloud(&mut write)? {
            return self.send_cloud_now(write).await;
        }
        let row = {
            let db = self.db();
            ensure!(
                self.profile.accounts()?.iter().any(|a| a.id == account),
                "Unknown account"
            );
            db.enqueue(write)?
        };
        let mut events = vec![];
        row.apply(&mut events);
        self.changed();
        self.background(|this| async move { this.settle(false).await });
        Ok(events.pop().unwrap_or_else(|| json!([])))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removing_an_offline_account_reports_only_remaining_failures() {
        let mut state = json!({"lastSuccess":123,"blocks":2});
        let failure = |offline, message: &str| SyncFailure {
            offline,
            message: message.into(),
        };
        let mut errors = Answers::from([
            ("google:a".into(), Some(failure(false, "refused"))),
            ("google:ab".into(), Some(failure(true, "unreachable"))),
        ]);
        update_status(&mut state, &errors);
        assert_eq!(state["state"], "error");
        forget_status(&mut state, &mut errors, "google:a");
        assert_eq!(errors.len(), 1);
        assert_eq!(state["state"], "offline");
        assert_eq!(state["message"], "unreachable");
        forget_status(&mut state, &mut errors, "google:ab");
        assert_eq!(
            state,
            json!({"state":"ok","message":"","lastSuccess":123,"blocks":2})
        );
    }

    #[test]
    fn credential_and_store_errors_keep_edits_in_order_across_drain_passes() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let db = Store::open(&tmp.path().join("events.db"))?;
        let fields = json!({"title":"Test","start":"2026-03-01","end":"2026-03-02","allDay":true,"busy":true});
        let google = db.enqueue(json!({"kind":"create","tempId":"pending-id","fields":fields,"sourceId":"google:a/one"}))?;
        let cloud =
            db.enqueue(json!({"kind":"create","tempId":"pending-id","fields":fields,"sourceId":"icloud:b/one", "icloud":{"uid":"x"}}))?;
        let mut pass = Drain::default();
        let credential = anyhow::Error::new(mycal::profile::CredentialFailure);
        assert_eq!(pass.next(&db)?.unwrap().key, google.key);
        assert!(pass.defer(google.source(), &credential));
        assert_eq!(pass.next(&db)?.unwrap().key, cloud.key);
        assert!(pass.defer(cloud.source(), &credential));
        // Enqueued while the earlier writes were in flight, not in the initial batch.
        let later = db.enqueue(json!({"kind":"create","tempId":"pending-id","fields":fields,"sourceId":"google:a/two"}))?;
        let other = db.enqueue(json!({"kind":"create","tempId":"pending-id","fields":fields,"sourceId":"google:c/one"}))?;
        assert_eq!(pass.next(&db)?.unwrap().key, other.key);
        db.settle(other.key)?;
        assert!(pass.next(&db)?.is_none());
        assert!(db.pending()?.iter().all(Pending::active));
        assert!(has_pending(&db, "google:a/another")?);
        assert!(!has_pending(&db, other.source())?);

        let mut pass = Drain::default();
        assert_eq!(pass.next(&db)?.unwrap().key, google.key);
        db.0.execute_batch("PRAGMA query_only=ON")?;
        assert!(pass.defer(google.source(), &db.checkpoint(&google).unwrap_err()));
        db.0.execute_batch("PRAGMA query_only=OFF")?;
        assert_eq!(pass.next(&db)?.unwrap().key, cloud.key);
        db.settle(cloud.key)?;
        assert!(pass.next(&db)?.is_none());

        let mut pass = Drain::default();
        for row in [google, later] {
            assert_eq!(pass.next(&db)?.unwrap().key, row.key);
            db.settle(row.key)?;
        }
        assert!(pass.next(&db)?.is_none());
        assert!(!pass.defer(
            "icloud:b/one",
            &network::Refusal(412, "conflict".into()).into()
        ));
        Ok(())
    }
}
