//! A pass spends at most forty ordinary reads. A pending question or a
//! previous write with no answer never grants permission to repeat a write.
use super::*;

struct Delete {
    item: Candidate,
    revision: String,
    observed: i64,
    prints: String,
}

fn queued(pending: &[Pending], key: &Key) -> bool {
    pending.iter().any(|row| {
        let event = row.target();
        event["sourceId"] == key.source_id && (event["id"] == key.id || event["scope"] == "all")
    })
}

fn prints(db: &Store, key: &Key, source: &Key) -> Result<String> {
    let version = |key: &Key| -> Result<String> {
        Ok(db
            .event(&key.source_id, &key.id)?
            .map(|e| {
                e["revision"]
                    .as_str()
                    .map(str::to_owned)
                    .unwrap_or_else(|| digest(&e.to_string()))
            })
            .unwrap_or_default())
    };
    Ok(format!("{}\n{}", version(key)?, version(source)?))
}

impl Backend {
    fn retry_blocks(&self) -> Result<()> {
        self.db().0.execute("UPDATE block_seen SET data=json_set(data,'$.due',0) WHERE json_extract(data,'$.failures')>0", [])?;
        Ok(())
    }

    pub(super) fn due_now(&self, key: &Key) -> Result<()> {
        self.db().0.execute("UPDATE block_seen SET data=json_set(data,'$.due',0,'$.checkedAt',-1) WHERE source_id=? AND id=?",[&key.source_id,&key.id])?;
        Ok(())
    }

    pub(in crate::backend) fn trigger_blocks(&self, change: &Value) -> Result<()> {
        let source = Key::from(change)?;
        let cal = hash("cal", &source.source_id);
        self.db().0.execute(
            "UPDATE block_seen SET data=json_set(data,'$.due',0,'$.checkedAt',-1)
             WHERE json_extract(data,'$.tag.cal')=? AND (json_extract(data,'$.tag.id')=? OR ?)",
            params![cal, source.id, change["scope"] == "all"],
        )?;
        Ok(())
    }

    // Called only for a provider-confirmed user delete. The user named the
    // UID, not just an ID which may by now refer to a different occurrence.
    pub(super) async fn original_deleted(&self, source: &Key, change: &Value) -> Result<()> {
        let uid = text(change, "uid");
        if uid.is_empty() {
            return Ok(());
        }
        let cal = hash("cal", &source.source_id);
        let uidh = hash("uid", uid);
        let before = self.asked_blocks(None)?;
        for (key, tag) in self.inventory()? {
            if tag.cal != cal
                || tag.uidh != uidh
                || (tag.id != source.id && change["scope"] != "all")
            {
                continue;
            }
            let item = Candidate {
                key,
                tag,
                reason: "cancelled".into(),
            };
            if let Err(e) = self.resolve(&item, false).await {
                self.problem(&e.to_string());
            }
        }
        self.finish_pass(&before)
    }

    pub(super) fn waiting_for_write(&self, source: &Key, key: &Key) -> Result<bool> {
        let pending = self.db().pending()?;
        Ok(queued(&pending, source) || queued(&pending, key))
    }

    async fn decide(
        &self,
        key: &Key,
        tag: &Tag,
        source: &Key,
        prints: &str,
    ) -> Result<Option<Delete>> {
        let block = self.block_fact(key).await?;
        if gone(&block) {
            self.removed(key)?;
            return Ok(None);
        }
        let Some(mut current) = Tag::read(key, &block).filter(|_| ordinary(&block)) else {
            self.clear_hold(key)?;
            self.observe(key, tag, "unmanaged-now", 0, prints)?;
            return Ok(None);
        };
        if current.binding() != tag.binding() {
            self.clear_hold(key)?;
            self.observe(key, &current, "managed", 0, "")?;
            return Ok(None);
        }
        let original = self.fact(source).await?;
        if self.waiting_for_write(source, key)? {
            return Ok(None);
        }
        let revision = text(&block, "revision");
        if let Some(reason) = delete_reason(tag, &original)? {
            return Ok(Some(Delete {
                item: Candidate {
                    key: key.clone(),
                    tag: current,
                    reason: reason.into(),
                },
                revision: revision.into(),
                observed: now(),
                prints: prints.into(),
            }));
        }
        self.clear_hold(key)?;
        if !original["tag"].is_null() {
            self.observe(key, &current, "unmanaged-now", 0, prints)?;
            return Ok(None);
        }
        let want = fields(&original, &current.mode);
        if fields(&block, "details") != want || block["busy"] != true {
            current = Tag::new(source, &original, &current.mode)?;
            if let Err(err) = self
                .write_block(key, Some(revision), "", &want, Some(&current))
                .await
            {
                match network::status(&err) {
                    Some(409 | 412) => self.observe(key, tag, "managed", 0, "")?,
                    Some(404 | 410) if self.block_fact(key).await.is_ok_and(|fact| gone(&fact)) => {
                        self.removed(key)?
                    }
                    _ => return Err(anyhow::anyhow!("The block could not be updated: {err}")),
                }
                return Ok(None);
            }
        }
        self.observe(key, &current, "managed", 0, prints)?;
        Ok(None)
    }

    // Check an answer without running ordinary following. In particular a
    // recovered original invalidates consent; it is not permission to PATCH.
    pub(super) async fn verify_delete(
        &self,
        item: &Candidate,
        source: &Key,
        approved: bool,
    ) -> Result<()> {
        let key = &item.key;
        self.ensure_not_deleting(key)?;
        ensure!(
            !self.waiting_for_write(source, key)?,
            "Waiting for earlier changes."
        );
        let block = self.block_fact(key).await?;
        if gone(&block) {
            return self.removed(key);
        }
        if ordinary(&block)
            && Tag::read(key, &block).is_some_and(|t| t.binding() == item.tag.binding())
        {
            let original = self.fact(source).await?;
            if delete_reason(&item.tag, &original)? == Some(item.reason.as_str()) {
                return self
                    .send_delete(item, source, text(&block, "revision"), approved)
                    .await;
            }
        }
        self.clear_hold(key)?;
        self.due_now(key)
    }

    async fn send_delete(
        &self,
        item: &Candidate,
        source: &Key,
        revision: &str,
        approved: bool,
    ) -> Result<()> {
        let key = &item.key;
        ensure!(
            !self.waiting_for_write(source, key)?,
            "Waiting for earlier changes."
        );
        self.journaled_delete(item, revision, approved).await
    }

    fn plan(
        &self,
        sources: &HashMap<String, String>,
        records: &HashMap<Key, Value>,
        deletes: &HashMap<Key, Value>,
    ) -> Result<Vec<(Key, Tag, Key, String)>> {
        let pending = self.db().pending()?;
        let mut plan = Vec::new();
        for (key, mut tag) in self.inventory()? {
            if let Some(row) = deletes.get(&key) {
                if row["state"] == "maybe-sent" {
                    continue;
                }
                if row["state"] == "held" {
                    tag = serde_json::from_value(row["tag"].clone())?;
                }
            }
            let Some(source) = Self::original(&tag, sources) else {
                continue;
            };
            if queued(&pending, &source) || queued(&pending, &key) {
                continue;
            }
            let print = prints(&self.db(), &key, &source)?;
            let old = records.get(&key).unwrap_or(&Value::Null);
            if old["prints"] != print || old["due"].as_i64().unwrap_or_default() <= now() {
                plan.push((key, tag, source, print));
            }
        }
        plan.sort_by_key(|(key, ..)| {
            records
                .get(key)
                .and_then(|r| r["checkedAt"].as_i64())
                .unwrap_or_default()
        });
        plan.truncate(20);
        Ok(plan)
    }

    async fn guard_deletes(
        &self,
        planned: Vec<Delete>,
        sources: &HashMap<String, String>,
    ) -> Result<()> {
        if planned.is_empty() {
            return Ok(());
        }
        let deletes = self.records("block_deletes")?;
        let recent = deletes
            .iter()
            .filter(|(_, r)| {
                r["state"] == "held" || r["at"].as_i64().unwrap_or_default() > now() - 86400000
            })
            .map(|(key, _)| key.clone())
            .collect();
        let waiting = deletes.values().any(|r| r["state"] != "confirmed");
        let records = self.records("block_seen")?;
        let followed = self
            .inventory()?
            .iter()
            .filter(|(k, t)| {
                sources.contains_key(&t.cal)
                    && !records
                        .get(*k)
                        .is_some_and(|r| r["status"] == "unmanaged-now")
            })
            .count();
        let held = holds(
            &planned.iter().map(|p| p.item.key.clone()).collect(),
            &recent,
            waiting,
            followed,
        );
        for plan in planned {
            let item = &plan.item;
            let Some(source) = Self::original(&item.tag, sources) else {
                continue;
            };
            if held {
                self.deletion(item, "held", false)?;
                self.observe(&item.key, &item.tag, "managed", 0, &plan.prints)?;
                continue;
            }
            let result = if now() - plan.observed > 30000 {
                self.verify_delete(item, &source, false).await
            } else {
                self.send_delete(item, &source, &plan.revision, false).await
            };
            if let Err(error) = result {
                self.problem(&error.to_string());
            }
        }
        Ok(())
    }

    pub(super) fn finish_pass(&self, before: &Value) -> Result<()> {
        self.report_blocks()?;
        let after = self.asked_blocks(None)?;
        if *before != after {
            self.notify("blocks:held-changed", after);
        }
        Ok(())
    }

    pub(in crate::backend) async fn follow(&self, retry: bool) -> Result<()> {
        let _blocks = self.block_pass.lock().await;
        if retry {
            self.retry_blocks()?;
        }
        let before = self.asked_blocks(None)?;
        let sources = self.calendars_by_hash()?;
        self.recover_deletes(&sources).await?;
        if let Err(error) = self.migrate().await {
            self.problem(&error.to_string());
        }
        let records = self.records("block_seen")?;
        let deletes = self.records("block_deletes")?;
        let mut planned = vec![];
        for (key, tag, source, print) in self.plan(&sources, &records, &deletes)? {
            let old = records.get(&key).unwrap_or(&Value::Null);
            match self.decide(&key, &tag, &source, &print).await {
                Ok(Some(plan)) => planned.push(plan),
                Ok(None) => (),
                Err(error) => {
                    let failures = old["failures"].as_u64().unwrap_or_default() as u32;
                    let failures = failures.saturating_add(u32::from(!network::retry(&error)));
                    let status = if old["status"] == "unmanaged-now" {
                        "unmanaged-now"
                    } else {
                        "managed"
                    };
                    self.observe(&key, &tag, status, failures, &print)?;
                    if failures == 0 {
                        self.db().0.execute("UPDATE block_seen SET data=json_set(data,'$.due',?) WHERE source_id=? AND id=?",params![now()+backoff(0),key.source_id,key.id])?;
                    }
                }
            }
        }
        self.guard_deletes(planned, &sources).await?;
        let stopped_rows = |rows: &HashMap<Key, Value>| {
            rows.iter()
                .filter_map(|(k, r)| Some((k.clone(), stopped(r)?)))
                .collect::<HashMap<_, _>>()
        };
        if stopped_rows(&records) != stopped_rows(&self.records("block_seen")?) {
            self.changed();
        }
        self.finish_pass(&before)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wait_for_an_original_or_series_but_not_unrelated_changes() -> Result<()> {
        let key = Key::from(&json!({"sourceId":"google:a/calendar","id":"one"}))?;
        let mut pending = [Pending {
            key: 1,
            write: json!({"kind":"update","change":key}),
        }];
        assert!(queued(&pending, &key));
        pending[0].write["change"]["id"] = json!("two");
        assert!(!queued(&pending, &key));
        pending[0].write["change"]["scope"] = json!("all");
        assert!(queued(&pending, &key));
        pending[0].write["change"]["sourceId"] = json!("google:a/another");
        assert!(!queued(&pending, &key));
        Ok(())
    }

    #[test]
    fn failed_checks_back_off_and_stopped_reason_prefers_changed() {
        assert_eq!(backoff(0), 60000);
        assert_eq!(backoff(1), 120000);
        assert_eq!(backoff(100), 21600000);
        assert_eq!(stopped(&json!({"status":"managed","failures":2})), None);
        assert_eq!(
            stopped(&json!({"status":"managed","failures":3})),
            Some("failing")
        );
        assert_eq!(
            stopped(&json!({"status":"unmanaged-now","failures":3})),
            Some("changed")
        );
    }
}
