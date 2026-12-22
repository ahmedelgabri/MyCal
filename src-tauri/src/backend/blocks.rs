mod io;
mod links;
use super::*;
use mycal::{
    blocks::{fields, hash, holds, ordinary, Key, Tag},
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
fn asked(mut keys: Vec<String>) -> Result<Value> {
    keys.sort();
    Ok(json!({"count":keys.len(),"batch":digest(&serde_json::to_string(&keys)?)}))
}

const CLEAR_HELD: &str =
    "DELETE FROM block_deletes WHERE source_id=? AND id=? AND json_extract(data,'$.state')='held'";

impl Backend {
    fn links(&self) -> Result<Vec<Value>> {
        Ok(self.profile.read("blocks.json")?.unwrap_or_default())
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
                tags.insert(key, tag);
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
            for (key, tag) in self.inventory()? {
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
            (60000_i64 << ((failures - 1).min(9))).min(21600000)
        };
        let record = json!({"status":status,"tag":tag,"checkedAt":at,"prints":prints,"due":at+delay,"failures":failures});
        self.db().0.execute(
            "INSERT INTO block_seen VALUES(?,?,?) ON CONFLICT(source_id,id) DO UPDATE SET
             data=json_set(excluded.data, '$.kept', coalesce(block_seen.data -> '$.kept', json('[]')))",
            params![key.source_id, key.id, record.to_string()],
        )?;
        Ok(())
    }

    fn forget_block(&self, key: &Key) -> Result<()> {
        let db = self.db();
        let args = [&key.source_id, &key.id];
        db.0.execute(
            "DELETE FROM block_seen WHERE source_id=? AND id=? AND coalesce(json_array_length(data,'$.kept'),0)=0",
            args,
        )?;
        db.0.execute(
            "UPDATE block_seen SET data=json_set(data,'$.status','detached') WHERE source_id=? AND id=?",
            args,
        )?;
        db.0.execute(CLEAR_HELD, args)?;
        Ok(())
    }

    fn deletion(&self, item: &Candidate, state: &str) -> Result<()> {
        let value = json!({"state":state,"reason":item.reason,"at":now(),"tag":item.tag});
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
        for (key, tag) in self.inventory()? {
            let Some(source) = Self::original(&tag, sources) else {
                continue;
            };
            let mut link = json!({"source":source,"target":key,"mode":tag.mode,"uidh":tag.uidh});
            if let Some(record) = seen.get(&key) {
                if record["status"] == "unmanaged-now" {
                    link["stopped"] = json!("changed")
                }
                if record["failures"].as_u64().unwrap_or_default() >= 3 {
                    link["stopped"] = json!("failing")
                }
            }
            links.push(link);
        }
        let index: HashMap<_, _> = events
            .iter()
            .enumerate()
            .filter_map(|(i, e)| Some((Key::from(e).ok()?, i)))
            .collect();
        for link in links {
            let source = Key::from(&link["source"])?;
            let target = Key::from(&link["target"])?;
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

    async fn migrate(&self) -> Result<()> {
        let mut links = self.links()?;
        for link in links.clone() {
            let source = Key::from(&link["source"])?;
            let target = Key::from(&link["target"])?;
            if source == target || !source.remote() || !target.remote() {
                continue;
            }
            let Ok(block) = self.fact(&target).await else {
                continue;
            };
            if !ordinary(&block) {
                continue;
            }
            let Ok(original) = self.fact(&source).await else {
                continue;
            };
            let Ok(tag) = Tag::new(&source, &original, text(&link, "mode")) else {
                continue;
            };
            if block["tag"].is_null() {
                self.write_block(
                    &target,
                    Some(text(&block, "revision")),
                    "",
                    &fields(&block, "details"),
                    Some(&tag),
                )
                .await?;
            }
            let current = self.fact(&target).await?;
            if !Tag::read(&target, &current).is_some_and(|actual| actual.binding() == tag.binding())
            {
                continue;
            }
            self.observe(&target, &tag, "managed", 0, "")?;
            links.retain(|l| l != &link);
            self.profile.save("blocks.json", &links)?;
        }
        Ok(())
    }

    async fn decide(
        &self,
        key: &Key,
        tag: &Tag,
        source: &Key,
        prints: &str,
    ) -> Result<Option<Candidate>> {
        let block = self.fact(key).await?;
        if block["missing"] == true || block["cancelled"] == true {
            self.forget_block(key)?;
            return Ok(None);
        }
        if !ordinary(&block)
            || !Tag::read(key, &block).is_some_and(|current| current.binding() == tag.binding())
        {
            self.observe(key, tag, "unmanaged-now", 0, prints)?;
            return Ok(None);
        }
        let original = self.fact(source).await?;
        ensure!(
            original["missing"] == true || tag.same_original(&original),
            "The original changed identity."
        );
        ensure!(
            original["tag"].is_null(),
            "A block cannot follow another block."
        );
        let reason = if original["cancelled"] == true || original["missing"] == true {
            "cancelled"
        } else if original["response"] == "declined" {
            "declined"
        } else {
            ""
        };
        if !reason.is_empty() {
            return Ok(Some(Candidate {
                key: key.clone(),
                tag: tag.clone(),
                reason: reason.into(),
            }));
        }
        let want = fields(&original, &tag.mode);
        let mut next = tag.clone();
        if fields(&block, "details") != want || block["busy"] != true {
            next.src = text(&original, "revision").to_owned();
            ensure!(!next.src.is_empty(), "Missing original revision");
            self.write_block(key, Some(text(&block, "revision")), "", &want, Some(&next))
                .await?;
        }
        self.db().0.execute(CLEAR_HELD, [&key.source_id, &key.id])?;
        self.observe(key, &next, "managed", 0, prints)?;
        Ok(None)
    }

    async fn resolve(&self, item: &Candidate, keep: bool, automatic: bool) -> Result<()> {
        let key = &item.key;
        let fact = self.fact(key).await?;
        if fact["missing"] == true || fact["cancelled"] == true {
            return self.forget_block(key);
        }
        let current = Tag::read(key, &fact).context("This event is no longer a block.")?;
        ensure!(
            ordinary(&fact) && current.binding() == item.tag.binding(),
            "The block has changed."
        );
        let etag = text(&fact, "revision");
        if keep {
            self.write_block(key, Some(etag), "", &Value::Null, None)
                .await?;
        } else {
            if automatic {
                self.deletion(item, "maybe-sent")?
            }
            self.delete_block(key, etag).await?;
            if automatic {
                self.deletion(item, "confirmed")?
            }
        }
        self.forget_block(key)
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

    pub(super) async fn answer_blocks(
        &self,
        account: Option<&str>,
        batch: &str,
        keep: bool,
    ) -> Result<usize> {
        let _guard = self.sync.lock().await;
        let items = self.candidates(account)?;
        ensure!(
            asked(items.iter().map(Candidate::print).collect())?["batch"] == batch,
            "The blocks changed. Check them again."
        );
        if keep {
            self.keep_blocks(&items)?;
        }
        let sources = self.calendars_by_hash()?;
        let mut left = 0;
        for item in items {
            if account.is_none() && !keep {
                let Some(source) = Self::original(&item.tag, &sources) else {
                    left += 1;
                    continue;
                };
                match self.decide(&item.key, &item.tag, &source, "").await {
                    Ok(Some(_)) => (),
                    Ok(None) => continue,
                    Err(_) => {
                        left += 1;
                        continue;
                    }
                }
            }
            if self.resolve(&item, keep, false).await.is_err() && !keep {
                left += 1
            }
        }
        self.notify("blocks:held-changed", self.asked_blocks(None)?);
        self.changed();
        Ok(left)
    }

    pub(super) async fn move_original(&self, intent: &Value, destination: &str) -> Result<()> {
        // Reconciliation must not see the original disappear before its tags move.
        let _guard = self.sync.lock().await;
        let from = Key::from(intent)?;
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
        if source.starts_with("icloud:") {
            self.cloud(source, false)
                .await?
                .move_event(source, &from.id, text(intent, "revision"), destination)
                .await?;
        } else {
            self.google
                .calendar(source)?
                .move_event(&from.id, destination)
                .await?;
        }
        self.db().invalidate(source)?;
        self.db().invalidate(destination)?;
        self.move_links(&from, &to)?;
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
            let Ok(block) = self.fact(&key).await else {
                continue;
            };
            if !ordinary(&block)
                || !Tag::read(&key, &block).is_some_and(|t| t.binding() == old.binding())
            {
                continue;
            }
            let version = text(&block, "revision");
            let result = if key.source_id == destination {
                self.delete_block(&key, version).await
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
            self.forget_block(&key)?;
            if key.source_id != destination {
                self.observe(&key, &tag, "managed", 0, "")?
            }
        }
        self.notify("blocks:held-changed", self.asked_blocks(None)?);
        Ok(())
    }

    pub(super) async fn follow(&self) -> Result<()> {
        self.migrate().await?;
        let tags = self.inventory()?;
        if tags.is_empty() {
            return Ok(());
        }
        let sources = self.calendars_by_hash()?;
        let records = self.records("block_seen")?;
        let deletes = self.records("block_deletes")?;
        let mut planned = vec![];
        let mut failing = 0;
        for (key, tag) in &tags {
            let Some(source) = Self::original(tag, &sources) else {
                continue;
            };
            let prints = {
                let db = self.db();
                let version = |key: &Key| -> Result<String> {
                    Ok(db
                        .event(&key.source_id, &key.id)?
                        .map(|e| text(&e, "revision").to_owned())
                        .unwrap_or_default())
                };
                format!("{}\n{}", version(key)?, version(&source)?)
            };
            let old = records.get(key).unwrap_or(&Value::Null);
            let failures = old["failures"].as_u64().unwrap_or_default() as u32;
            if old["prints"] == prints && old["due"].as_i64().unwrap_or_default() > now() {
                if failures >= 3 {
                    failing += 1
                }
                continue;
            }
            match self.decide(key, tag, &source, &prints).await {
                Ok(Some(item)) => planned.push(item),
                Ok(None) => (),
                Err(_) => {
                    if failures >= 2 {
                        failing += 1
                    }
                    self.observe(key, tag, "managed", failures.saturating_add(1), &prints)?;
                }
            }
        }
        self.state.lock().unwrap()["blocks"] = json!(failing);
        let recent = deletes
            .iter()
            .filter(|(_, r)| {
                r["state"] == "held" || r["at"].as_i64().unwrap_or_default() > now() - 86400000
            })
            .map(|(key, _)| key.clone())
            .collect();
        let waiting = deletes.values().any(|r| r["state"] == "held");
        let held = holds(
            &planned.iter().map(|p| p.key.clone()).collect(),
            &recent,
            waiting,
            tags.len(),
        );
        let before = self.asked_blocks(None)?;
        for item in planned {
            if held {
                self.deletion(&item, "held")?
            } else if let Err(e) = self.resolve(&item, false, true).await {
                self.problem(&e.to_string())
            }
        }
        let after = self.asked_blocks(None)?;
        if before != after {
            self.notify("blocks:held-changed", after)
        }
        Ok(())
    }
}
