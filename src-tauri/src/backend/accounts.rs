use super::*;

impl Backend {
    fn cloud_colors(&self, account: &str) -> Result<HashMap<String, String>> {
        let stored = self.db().setting(&format!("icloud-colors:{account}"))?;
        Ok(serde_json::from_str(stored.as_deref().unwrap_or("{}"))?)
    }

    pub(super) async fn account_color(&self, source: &str, color: &str) -> Result<()> {
        let (account, id) = source.split_once('/').context("Invalid source")?;
        let _lock = self.sync.lock().await;
        let calendar = self
            .sources(account)?
            .into_iter()
            .find(|c| c["id"] == source)
            .context("Unknown calendar")?;
        if account.starts_with("icloud:") {
            ensure!(
                color
                    .strip_prefix('#')
                    .is_some_and(|s| s.len() == 6 && s.bytes().all(|b| b.is_ascii_hexdigit())),
                "Invalid calendar color."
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
        self.google.calendar(source)?.color(color).await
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
        let mut state = self.state.lock().unwrap();
        let mut errors = self.errors.lock().unwrap();
        if let Some(e) = error {
            errors.insert(key.to_owned(), e.to_string());
            state["state"] = json!(if e.is::<reqwest::Error>() {
                "offline"
            } else {
                "error"
            });
            state["message"] = json!(e.to_string());
        } else {
            errors.remove(key);
            state["lastSuccess"] = json!(now());
            if errors.is_empty() {
                state["state"] = json!("ok");
                state["message"] = json!("")
            }
        }
        self.notify("sync:status-changed", state.clone());
    }

    pub(super) async fn list(&self, cached: bool) -> Result<Value> {
        // The sidebar can read committed calendar lists while providers are syncing.
        let _lock = if cached {
            None
        } else {
            Some(self.sync.lock().await)
        };
        let mut accounts = vec![];
        let mut errors = vec![];
        for account in self.profile.accounts()? {
            let id = &account.id;
            if !cached {
                let result = if account.provider == "icloud" {
                    self.cloud(id, true).await.map(|c| c.calendars.clone())
                } else {
                    self.google.calendars(id).await
                };
                self.result(id, result.as_ref().err());
                match result {
                    Ok(cals) => self.db().save_calendars(id, &cals)?,
                    Err(e) => errors.push(json!({"sourceId":id,"message":e.to_string()})),
                }
            }
            let mut shown = serde_json::to_value(&account)?;
            shown["calendars"] = Value::Array(self.sources(id)?);
            if self.google.signed_out(id).await || self.revoked.lock().unwrap().contains(id) {
                shown["needsSignIn"] = json!(true)
            }
            accounts.push(shown);
        }
        Ok(json!({"accounts":accounts,"errors":errors}))
    }

    pub(super) async fn login_google(&self, hint: Option<&str>) -> Result<Value> {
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
                Err(e) => self.problem(&e.to_string()),
            }
        }
        self.notify("accounts:changed", Value::Null);
        Ok(serde_json::to_value(account)?)
    }

    pub(super) async fn remove(&self, id: &str) -> Result<()> {
        let _lock = self.sync.lock().await;
        self.profile.remove(id)?;
        self.google.forget(id).await;
        self.clouds.lock().unwrap().remove(id);
        self.revoked.lock().unwrap().remove(id);
        self.db().forget(id)?;
        self.remove_links(id)?;
        self.people.lock().unwrap().retain(|p| p["accountId"] != id);
        self.save_people()?;
        self.errors
            .lock()
            .unwrap()
            .retain(|k, _| k != id && !k.starts_with(&format!("{id}/")));
        self.notify("accounts:changed", Value::Null);
        self.changed();
        Ok(())
    }

    async fn fetch_google(&self, cal: &Value, range: Range) -> Result<bool> {
        let source = text(cal, "id");
        let (account, id) = source.split_once('/').context("Missing calendar ID")?;
        let token = self.db().token(source, range)?;
        let mut result = self
            .google
            .events(account, id, range, token.as_deref())
            .await;
        let mut delta = token.is_some();
        if delta
            && (result
                .as_ref()
                .is_err_and(|e| network::status(e) == Some(410))
                || result.as_ref().is_ok_and(|page| page.token.is_none()))
        {
            result = self.google.events(account, id, range, None).await;
            delta = false;
        }
        let person = cal["person"].is_object();
        let page = match result {
            Err(e) if person && matches!(network::status(&e), Some(403 | 404)) => {
                let free = self.google.busy(account, &[id], range).await?;
                let data = &free[id];
                ensure!(
                    data.is_object() && items(&data["errors"]).is_empty(),
                    "There is no calendar for {id}."
                );
                let events:Vec<_>=items(&data["busy"]).iter().map(|slot|json!({"sourceId":source,"id":format!("busy-{}",text(slot,"start")),"start":slot["start"],"end":slot["end"],"title":"Busy","allDay":false,"busy":true,"editable":false,"recurring":false})).collect();
                return self.db().write(
                    source,
                    range,
                    &events,
                    now(),
                    None,
                    Snapshot::Full { unreadable: &[] },
                );
            }
            other => other?,
        };
        let mut events = vec![];
        let mut names = vec![];
        for raw in page.rows {
            names.push(text(&raw, "id").to_owned());
            if let Some(mut event) = google::normalize(
                &raw,
                source,
                cal["writable"] == true,
                page.reminders.as_ref().unwrap_or(&cal["defaultReminders"]),
            )? {
                if person && text(&raw, "summary").is_empty() {
                    event["title"] = json!("Busy")
                }
                events.push(event);
            }
        }
        let mode = if delta {
            Snapshot::Delta { names: &names }
        } else {
            Snapshot::Full { unreadable: &[] }
        };
        self.db()
            .write(source, range, &events, now(), page.token.as_deref(), mode)
    }

    async fn sync_range(&self, range: Range, force: bool) -> Result<bool> {
        let mut changed = false;
        for account in self.profile.accounts()? {
            for cal in self.sources(&account.id)? {
                let source = text(&cal, "id");
                if !force
                    && self
                        .db()
                        .oldest(source, range)?
                        .is_some_and(|at| now() - at < 21600000)
                {
                    continue;
                }
                let result = if account.provider == "icloud" {
                    self.fetch_cloud(source, range).await
                } else {
                    self.fetch_google(&cal, range).await
                };
                if account.provider == "icloud"
                    && result
                        .as_ref()
                        .is_err_and(|e| network::status(e) == Some(401))
                {
                    self.clouds.lock().unwrap().remove(&account.id);
                    if self.revoked.lock().unwrap().insert(account.id.clone()) {
                        self.notify("accounts:changed", Value::Null);
                    }
                }
                self.result(source, result.as_ref().err());
                if let Ok(updated) = result {
                    changed |= updated
                }
            }
        }
        Ok(changed)
    }

    pub(super) async fn held(&self, range: Option<Range>) -> Result<Vec<Value>> {
        let sources = self.calendars_by_hash()?;
        let active: HashSet<_> = sources.values().map(String::as_str).collect();
        let mut events = self.db().events(None, range)?;
        for pending in self.db().pending()? {
            pending.apply(&mut events)
        }
        // The cache can outlive a subscription or a temporary person lookup.
        events.retain(|event| active.contains(text(event, "sourceId")));
        match self.mac.events(range.unwrap_or_else(retained)).await {
            Ok(rows) => events.extend(rows),
            Err(error) => self.problem(&error.to_string()),
        }
        events.extend(self.feed_events(range.unwrap_or_else(retained))?);
        if let Some(range) = range {
            events.retain(|e| range.overlaps(e))
        }
        self.annotate(&mut events, &sources)?;
        Ok(events)
    }

    fn cached_range(&self, range: Range) -> Result<bool> {
        let sources = self.calendars_by_hash()?;
        let db = self.db();
        for source in sources.values() {
            if db.oldest(source, range)?.unwrap_or_default() == 0 {
                return Ok(false);
            }
        }
        Ok(true)
    }

    pub(super) async fn events(&self, range: Range) -> Result<Value> {
        let normal = retained();
        let covered = if normal.start <= range.start && normal.end >= range.end {
            normal
        } else {
            range
        };
        // Startup and periodic refresh already revalidate the retained months.
        // Never mistake gaps or invalidated calendars for free time.
        if covered != normal || !self.cached_range(range)? {
            let _guard = self.sync.lock().await;
            self.sync_range(covered, false).await?;
        }
        let events = self.held(Some(range)).await?;
        let mut errors: Vec<_> = self
            .errors
            .lock()
            .unwrap()
            .iter()
            .map(|(key, msg)| json!({"sourceId":key,"message":msg}))
            .collect();
        errors.extend(self.db().pending()?.iter().filter_map(Pending::issue));
        Ok(json!({"events":events,"errors":errors}))
    }

    async fn perform(&self, row: &mut Pending) -> Result<()> {
        row.validate()?;
        let source = row.source().to_owned();
        if source.starts_with("icloud:") {
            self.cloud(&source, false)
                .await?
                .perform(row, |item| self.db().checkpoint(item))
                .await?;
            return self.db().invalidate(&source);
        }
        let cal = self.google.calendar(&source)?;
        let w = &row.write;
        match text(w, "kind") {
            "create" => {
                let id = text(w, "tempId").trim_start_matches("pending-");
                let account = source.split_once('/').context("Missing calendar")?.0;
                let meet = self
                    .sources(account)?
                    .iter()
                    .any(|c| c["id"] == source && c["canAddMeet"] != false);
                let created = cal.create(id, &w["fields"], meet).await?;
                self.db().insert(&created)?;
            }
            "update" => cal.update(row, |item| self.db().checkpoint(item)).await?,
            "delete" => cal.delete(w).await?,
            _ => anyhow::bail!("Unknown write"),
        }
        self.db().invalidate(&source)
    }

    async fn drain(&self) -> Result<bool> {
        let _guard = self.drain.lock().await;
        let mut waiting = HashSet::new();
        let mut changed = false;
        let pending = self.db().pending()?;
        for mut row in pending {
            let source = row.source().to_owned();
            let account = source.split('/').next().unwrap_or_default();
            if !row.active() || waiting.contains(account) {
                continue;
            }
            let sent = self.perform(&mut row).await;
            if let Err(e) = sent {
                if network::retry(&e) || self.google.signed_out(account).await {
                    waiting.insert(account.to_owned());
                    self.result(&source, Some(&e));
                    continue;
                }
                if source.starts_with("icloud:") {
                    row.write["icloud"]["failure"] = json!(e.to_string());
                    self.db().checkpoint(&row)?;
                    changed = true;
                    continue;
                }
                self.notify("notice", json!(e.to_string()));
            } else if row.write["kind"] != "create" {
                // A failed secondary write must not replay the confirmed original.
                match self.follow_links(row.target(), None).await {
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

    pub async fn flush_writes(&self) {
        // A renderer flush may enqueue a delete still in its Undo window.
        let _guard = self.sync.lock().await;
        if let Err(e) = self.drain().await {
            self.problem(&e.to_string())
        }
    }

    pub(super) async fn refresh(&self) -> Result<()> {
        let _guard = self.sync.lock().await;
        let writes = self.drain().await?;
        let changed = self.sync_range(retained(), true).await?;
        self.follow().await?;
        if changed || writes {
            self.changed()
        }
        Ok(())
    }

    pub(super) async fn submit(self: &Arc<Self>, mut write: Value) -> Result<Value> {
        let source = if write["kind"] == "update" {
            text(&write["change"], "sourceId")
        } else {
            text(&write, "sourceId")
        };
        let (account, _) = source.split_once('/').context("Invalid source")?;
        ensure!(
            self.sources(account)?
                .iter()
                .any(|c| c["id"] == source && c["writable"] == true),
            "This calendar is read-only."
        );
        if source.starts_with("icloud:") && !self.prepare_cloud(&mut write)? {
            return self.send_cloud_now(write).await;
        }
        let row = self.db().enqueue(write)?;
        let mut events = vec![];
        row.apply(&mut events);
        self.changed();
        self.background(|this| async move { this.refresh().await });
        Ok(events.pop().unwrap_or_else(|| json!([])))
    }
}
