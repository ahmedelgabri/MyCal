mod io;
mod journal;
mod links;
mod pass;
use super::*;
use mycal::{
    blocks::{delete_reason, fields, gone, hash, holds, ordinary, Key, Tag},
    digest,
};
use rusqlite::params;

#[derive(Clone)]
struct Candidate {
    key: Key,
    tag: Tag,
    reason: String,
}
impl Candidate {
    fn print(&self) -> String {
        format!(
            "{}\n{}\n{}\n{}",
            self.key.source_id,
            self.key.id,
            self.tag.binding(),
            self.reason
        )
    }
}
fn backoff(failures: u32) -> i64 {
    (60000_i64 << failures.min(9)).min(21600000)
}

fn stopped(record: &Value) -> Option<&'static str> {
    if record["status"] == "unmanaged-now" {
        Some("changed")
    } else if record["status"] == "managed" && record["failures"].as_u64().unwrap_or_default() >= 3
    {
        Some("failing")
    } else {
        None
    }
}

fn asked(mut keys: Vec<String>) -> Result<Value> {
    keys.sort();
    Ok(json!({"count":keys.len(),"batch":digest(&serde_json::to_string(&keys)?)}))
}

const CLEAR_HELD: &str =
    "DELETE FROM block_deletes WHERE source_id=? AND id=? AND json_extract(data,'$.state')='held'";

impl Backend {
    fn links(&self) -> Result<Vec<Value>> {
        let links: Vec<Value> = self.profile.read("blocks.json")?.unwrap_or_default();
        for link in &links {
            Key::from(&link["source"])?;
            Key::from(&link["target"])?;
            ensure!(
                matches!(text(link, "mode"), "busy" | "details"),
                "Invalid block mode."
            );
        }
        Ok(links)
    }

    pub(super) fn calendars_by_hash(&self) -> Result<HashMap<String, String>> {
        let mut sources = HashMap::new();
        for account in self.profile.accounts()? {
            for c in self.sources(&account.id)? {
                let id = text(&c, "id");
                sources.insert(hash("cal", id), id.to_owned());
            }
        }
        Ok(sources)
    }

    fn records(&self, table: &str) -> Result<HashMap<Key, Value>> {
        let db = self.db();
        let mut stmt =
            db.0.prepare(&format!("SELECT source_id,id,data FROM {table}"))?;
        let mut rows = stmt.query([])?;
        let mut records = HashMap::new();
        while let Some(row) = rows.next()? {
            records.insert(
                Key {
                    source_id: row.get(0)?,
                    id: row.get(1)?,
                },
                serde_json::from_str(&row.get::<_, String>(2)?)?,
            );
        }
        Ok(records)
    }

    fn inventory(&self) -> Result<HashMap<Key, Tag>> {
        let mut tags = HashMap::new();
        let seen = self.records("block_seen")?;
        for (key, value) in &seen {
            if matches!(text(value, "status"), "managed" | "unmanaged-now") {
                if let Ok(tag) = serde_json::from_value::<Tag>(value["tag"].clone()) {
                    tags.insert(key.clone(), tag);
                }
            }
        }
        let db = self.db();
        let mut stmt =
            db.0.prepare("SELECT data FROM events WHERE json_extract(data,'$.tag') IS NOT NULL")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let event: Value = serde_json::from_str(&row.get::<_, String>(0)?)?;
            let key = Key::from(&event)?;
            if let Some(tag) = Tag::read(&key, &event) {
                // A fresh read may already have seen a move or a rebind.
                // The old cached binding is not evidence that it moved back.
                let adopted = seen.get(&key).is_some_and(|row| {
                    row["adopted"] == tag.binding()
                        && (tags.contains_key(&key)
                            || (row["status"] == "removed" && row["revision"] == event["revision"]))
                });
                if !adopted {
                    tags.insert(key, tag);
                }
            }
        }
        // A provider can still return the old tag after an offline Keep.
        tags.retain(|key, tag| {
            !seen.get(key).is_some_and(|record| {
                let binding = tag.binding();
                items(&record["kept"]).iter().any(|value| *value == binding)
            })
        });
        Ok(tags)
    }

    fn candidates(&self, account: Option<&str>) -> Result<Vec<Candidate>> {
        let mut selected = vec![];
        if let Some(id) = account {
            let sources = self.calendars_by_hash()?;
            let records = self.records("block_seen")?;
            for (key, tag) in self.inventory()? {
                if records
                    .get(&key)
                    .is_some_and(|r| r["status"] == "unmanaged-now")
                {
                    continue;
                }
                if sources
                    .get(&tag.cal)
                    .is_some_and(|s| s.starts_with(&format!("{id}/")))
                {
                    selected.push(Candidate {
                        key,
                        tag,
                        reason: String::new(),
                    });
                }
            }
        } else {
            for (key, value) in self.records("block_deletes")? {
                if value["state"] == "held" {
                    selected.push(Candidate {
                        key,
                        tag: serde_json::from_value(value["tag"].clone())?,
                        reason: text(&value, "reason").into(),
                    });
                }
            }
        }
        Ok(selected)
    }

    pub(super) fn asked_blocks(&self, account: Option<&str>) -> Result<Value> {
        asked(
            self.candidates(account)?
                .iter()
                .map(Candidate::print)
                .collect(),
        )
    }

    fn observe(
        &self,
        key: &Key,
        tag: &Tag,
        status: &str,
        failures: u32,
        prints: &str,
    ) -> Result<()> {
        let at = now();
        let delay = if failures == 0 {
            21600000
        } else {
            backoff(failures)
        };
        let db = self.db();
        let mut record = json!({"status":status,"tag":tag,"checkedAt":at,"prints":prints,"due":at+delay,"failures":failures});
        if let Some(cached) = db
            .event(&key.source_id, &key.id)?
            .and_then(|event| Tag::read(key, &event))
        {
            record["adopted"] = json!(cached.binding());
        }
        db.0.execute(
            "INSERT INTO block_seen VALUES(?,?,?) ON CONFLICT(source_id,id) DO UPDATE SET
             data=json_set(excluded.data, '$.kept', coalesce(block_seen.data -> '$.kept', json('[]')))",
            params![key.source_id, key.id, record.to_string()],
        )?;
        Ok(())
    }

    fn deletion(&self, item: &Candidate, state: &str, approved: bool) -> Result<()> {
        let mut value = json!({"state":state,"reason":item.reason,"at":now(),"tag":item.tag});
        if approved {
            value["approved"] = json!(true);
        }
        self.db().0.execute(
            "INSERT OR REPLACE INTO block_deletes VALUES(?,?,?)",
            params![item.key.source_id, item.key.id, value.to_string()],
        )?;
        Ok(())
    }

    fn original(tag: &Tag, sources: &HashMap<String, String>) -> Option<Key> {
        Some(Key {
            source_id: sources.get(&tag.cal)?.clone(),
            id: tag.id.clone(),
        })
    }

    pub(super) fn annotate(
        &self,
        events: &mut [Value],
        sources: &HashMap<String, String>,
    ) -> Result<()> {
        let mut links = self.links()?;
        let seen = self.records("block_seen")?;
        let mut inventory = self.inventory()?;
        // An event in view without a tag is no longer a tagged block.
        for event in events.iter() {
            if event["tag"].is_null() {
                if let Ok(key) = Key::from(event) {
                    inventory.remove(&key);
                }
            }
        }
        for (key, tag) in inventory {
            let Some(source) = Self::original(&tag, sources) else {
                continue;
            };
            let mut link = json!({"source":source,"target":key,"mode":tag.mode,"uidh":tag.uidh});
            if let Some(reason) = seen.get(&key).and_then(stopped) {
                link["stopped"] = json!(reason);
            }
            links.push(link);
        }
        let index: HashMap<_, _> = events
            .iter()
            .enumerate()
            .filter_map(|(i, e)| Some((Key::from(e).ok()?, i)))
            .collect();
        // An interrupted migration can leave both the old link and a tag.
        // The first link (blocks.json) wins until migration retires it.
        let mut linked = HashSet::new();
        for link in links {
            let source = Key::from(&link["source"])?;
            let target = Key::from(&link["target"])?;
            if !linked.insert(target.clone()) {
                continue;
            }
            if let Some(&i) = index.get(&target) {
                events[i]["blockOf"] = json!(source);
                events[i]["editable"] = json!(false);
                if let Some(stop) = link.get("stopped") {
                    events[i]["blockStopped"] = stop.clone()
                }
            }
            if let Some(&i) = index.get(&source) {
                if link["uidh"].is_string() && link["uidh"] != hash("uid", text(&events[i], "uid"))
                {
                    continue;
                }
                let mut reference = json!(target);
                reference["mode"] = link["mode"].clone();
                if let Some(stop) = link.get("stopped") {
                    reference["stopped"] = stop.clone()
                }
                if events[i]["blocks"].is_null() {
                    events[i]["blocks"] = json!([])
                }
                if let Some(blocks) = events[i]["blocks"].as_array_mut() {
                    blocks.push(reference)
                }
            }
        }
        Ok(())
    }

    async fn resolve(&self, item: &Candidate, keep: bool) -> Result<()> {
        let key = &item.key;
        self.ensure_not_deleting(key)?;
        let fact = self.block_fact(key).await?;
        if gone(&fact) {
            return self.removed(key);
        }
        let current = Tag::read(key, &fact).context("This event is no longer a block.")?;
        ensure!(
            ordinary(&fact) && current.binding() == item.tag.binding(),
            "The block has changed."
        );
        let etag = text(&fact, "revision");
        if keep {
            // The local choice was committed before this attempt. If the
            // answer is lost, only a read may confirm remote detachment.
            let written = self
                .write_block(key, Some(etag), "", &Value::Null, None)
                .await;
            if let Ok(back) = self.block_fact(key).await {
                if gone(&back) {
                    return self.removed(key);
                }
                if back["tag"].is_null() {
                    self.db().insert(&back)?;
                    return self.forget_block(key);
                }
            }
            return written;
        }
        if item.reason == "cancelled" {
            return self.journaled_delete(item, etag, true).await;
        }
        self.delete_direct(key, etag).await
    }

    fn keep_blocks(&self, batch: &[Candidate]) -> Result<()> {
        // Commit the entire choice before trying to remove any remote tag.
        let db = self.db();
        let tx = db.0.unchecked_transaction()?;
        for item in batch {
            let key = &item.key;
            let binding = item.tag.binding();
            tx.execute(
                "INSERT INTO block_seen VALUES(?1,?2,json_object('status','detached','kept',json_array(?3)))
                 ON CONFLICT(source_id,id) DO UPDATE SET data=json_object('status','detached',
                 'kept',json_insert(coalesce(data -> '$.kept','[]'),'$[#]',?3))",
                params![key.source_id, key.id, binding],
            )?;
            tx.execute(CLEAR_HELD, [&key.source_id, &key.id])?;
        }
        tx.commit()?;
        Ok(())
    }

    // Caller holds sync, including across account removal.
    pub(super) async fn answer_blocks(
        &self,
        account: Option<&str>,
        batch: &str,
        keep: bool,
    ) -> Result<usize> {
        let items = self.candidates(account)?;
        let current = asked(items.iter().map(Candidate::print).collect())?;
        if current["batch"] != batch {
            ensure!(
                account.is_none(),
                "The blocks of this account changed meanwhile. Try again."
            );
            self.notify("blocks:held-changed", current);
            return Ok(0);
        }
        if keep {
            self.keep_blocks(&items)?;
        }
        let sources = self.calendars_by_hash()?;
        let mut left = 0;
        for item in items {
            if account.is_none() && !keep {
                let Some(source) = Self::original(&item.tag, &sources) else {
                    self.clear_hold(&item.key)?;
                    continue;
                };
                if self.verify_delete(&item, &source, true).await.is_err() {
                    left += 1;
                }
            } else if self.resolve(&item, keep).await.is_err() && !keep {
                left += 1;
            }
        }
        // Do not immediately ask the same question about an unreadable
        // subset. Unresolved deletes remain available on next launch.
        self.report_blocks()?;
        self.changed();
        Ok(left)
    }

    pub(super) async fn move_original(&self, intent: &Value, destination: &str) -> Result<()> {
        // Reconciliation must not see the original disappear before its tags move.
        let _guard = self.sync.lock().await;
        let from = Key::from(intent)?;
        self.before_direct_write(&from.source_id).await?;
        let _blocks = self.block_pass.lock().await;
        let to = Key {
            source_id: destination.into(),
            id: from.id.clone(),
        };
        let source = &from.source_id;
        let cal = hash("cal", source);
        let blocks: Vec<_> = self
            .inventory()?
            .into_iter()
            .filter(|(_, tag)| tag.cal == cal && tag.id == from.id)
            .collect();
        for (key, _) in &blocks {
            self.ensure_not_deleting(key)?;
            ensure!(
                !self.waiting_for_write(&from, key)?,
                "Waiting for earlier changes."
            );
        }
        let access = self.account_gate(source).write_owned().await;
        let result = if source.starts_with("icloud:") {
            self.cloud_for_write(source)
                .await?
                .move_event(source, &from.id, text(intent, "revision"), destination)
                .await
        } else {
            self.google
                .calendar(source)?
                .move_event(&from.id, destination)
                .await
        };
        let result = self.after_write(source, result);
        if !result.as_ref().is_err_and(|e| e.is::<reqwest::Error>()) {
            self.invalidate_source(destination)?;
        }
        result?;
        drop(access);
        self.move_links(&from, &to).await?;
        if blocks.is_empty() {
            return Ok(());
        }
        let Ok(moved) = self.fact(&to).await else {
            return Ok(());
        };
        for (key, old) in blocks {
            let Ok(tag) = Tag::new(&to, &moved, &old.mode) else {
                continue;
            };
            if old.uidh != tag.uidh {
                continue;
            }
            let Ok(block) = self.block_fact(&key).await else {
                continue;
            };
            if !ordinary(&block)
                || !Tag::read(&key, &block).is_some_and(|t| t.binding() == old.binding())
            {
                continue;
            }
            let version = text(&block, "revision");
            let result = if key.source_id == destination {
                self.delete_direct(&key, version).await
            } else {
                self.write_block(
                    &key,
                    Some(version),
                    "",
                    &fields(&moved, &tag.mode),
                    Some(&tag),
                )
                .await
            };
            if let Err(e) = result {
                self.problem(&e.to_string());
                continue;
            }
            if key.source_id != destination {
                self.clear_hold(&key)?;
                self.observe(&key, &tag, "managed", 0, "")?
            }
        }
        self.notify("blocks:held-changed", self.asked_blocks(None)?);
        self.report_blocks()
    }
}
