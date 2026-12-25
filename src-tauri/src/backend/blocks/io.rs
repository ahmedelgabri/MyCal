use super::*;
use mycal::{google::google_time, icloud::changes::resource_name};
use reqwest::Method;

impl Backend {
    pub(in crate::backend) async fn fact(&self, key: &Key) -> Result<Value> {
        self.read_fact(key, false).await
    }

    pub(super) async fn block_fact(&self, key: &Key) -> Result<Value> {
        self.read_fact(key, true).await
    }

    async fn read_fact(&self, key: &Key, block: bool) -> Result<Value> {
        let source = &key.source_id;
        let id = &key.id;
        let (account, _) = source.split_once('/').context("Missing account")?;
        let cal = self
            .sources(account)?
            .into_iter()
            .find(|c| c["id"] == *source)
            .context("Calendar unavailable")?;
        if source.starts_with("icloud:") {
            let _access = self.account_gate(source).write_owned().await;
            let session = self.cloud(source, false).await?;
            let name = id.split('/').next().context("Missing ID")?;
            ensure!(!block || name == id, "An occurrence cannot be a block.");
            let Some((tag, body)) = session.read(source, name).await? else {
                // A revoked share can look like a missing resource. Only settle a
                // target after rediscovery confirms access to that same calendar.
                // Never infer cancellation of the original from a DAV 404.
                if block && name == id {
                    let fresh = self.cloud(source, true).await?;
                    let calendar = fresh.collection(source)?;
                    if calendar.edit && calendar.remove {
                        return Ok(json!({"missing":true}));
                    }
                }
                return Err(
                    network::Refusal(404, "iCloud could not confirm the event.".into()).into(),
                );
            };
            let mut event = session.fact(source, id, &tag, &body)?;
            // DAV CANCELLED still denotes an existing resource. Only a
            // confirmed absence can settle an outstanding DELETE.
            if block && event["cancelled"] == true {
                return Ok(json!({"editable":false}));
            }
            if block && (name != resource_name(text(&event, "uid")) || event["deletable"] != true) {
                event["editable"] = json!(false);
            }
            return Ok(event);
        }
        let raw = match self.google.calendar(source)?.raw(id).await {
            // Google addresses each occurrence by its own ID. A 410 from this
            // exact GET proves the whole named event is gone, even without a slot.
            Err(e) if network::status(&e) == Some(410) => {
                return Ok(json!({"missing":true,"whole":!block}));
            }
            result => result?,
        };
        ensure!(raw["id"] == *id, "Event identity changed.");
        let mut fact = google::normalize(&raw, source, cal["writable"] == true, &Value::Null)?
            .unwrap_or_else(|| json!({"uid":raw["iCalUID"],"cancelled":true}));
        ensure!(
            gone(&fact) || !text(&fact, "revision").is_empty(),
            "Google gave no version."
        );
        if raw["originalStartTime"].is_object() {
            fact["slot"] = json!(google_time(&raw["originalStartTime"])?)
        }
        if raw["recurringEventId"].is_string() {
            fact["series"] = raw["recurringEventId"].clone()
        }
        if !items(&raw["recurrence"]).is_empty() {
            fact["recurring"] = json!(true)
        }
        if !matches!(text(&raw, "eventType"), "" | "default") || raw["attendeesOmitted"] == true {
            fact["editable"] = json!(false)
        }
        Ok(fact)
    }

    pub(super) async fn write_block(
        &self,
        target: &Key,
        revision: Option<&str>,
        uid: &str,
        fields: &Value,
        tag: Option<&Tag>,
    ) -> Result<()> {
        let source = &target.source_id;
        let _access = self.account_gate(source).write_owned().await;
        let id = &target.id;
        let stored = tag.map(Tag::stored).unwrap_or_default();
        if source.starts_with("icloud:") {
            self.cloud(source, false)
                .await?
                .block_body(source, id, revision, uid, fields, &stored)
                .await?;
        } else {
            let mut data = if fields.is_null() {
                json!({})
            } else {
                google::body(fields, None)?
            };
            if !fields.is_null() {
                data["reminders"] = json!({"useDefault":false,"overrides":[]})
            }
            let mut private = json!({});
            for key in [
                "v", "kind", "cal", "id", "uidh", "slot", "series", "mode", "src",
            ] {
                private[format!("mycal-{key}")] = stored[key].clone()
            }
            data["extendedProperties"] = json!({"private":private});
            let cal = self.google.calendar(source)?;
            if revision.is_some() {
                cal.send(Method::PATCH, Some(id), "", Some(&data), revision)
                    .await?;
            } else {
                data["id"] = json!(id);
                cal.send(Method::POST, None, "", Some(&data), None).await?;
            }
        }
        self.invalidate_source(source)?;
        self.changed();
        Ok(())
    }

    async fn delete_block(&self, target: &Key, revision: &str) -> Result<()> {
        let source = &target.source_id;
        let _access = self.account_gate(source).write_owned().await;
        if source.starts_with("icloud:") {
            self.cloud(source, false)
                .await?
                .conditional(source, &target.id, Some(revision), None)
                .await?;
        } else {
            let result = self
                .google
                .calendar(source)?
                .send(Method::DELETE, Some(&target.id), "", None, Some(revision))
                .await?;
            ensure!(result.is_null(), "Google did not confirm the delete.");
        }
        self.invalidate_source(source)?;
        self.changed();
        Ok(())
    }

    // A delete is never replayed to find out whether it succeeded.
    pub(super) async fn delete_once(&self, key: &Key, revision: &str) -> Result<()> {
        if let Err(error) = self.delete_block(key, revision).await {
            if !self.block_fact(key).await.is_ok_and(|fact| gone(&fact)) {
                return Err(error);
            }
        }
        Ok(())
    }

    pub(super) async fn delete_direct(&self, key: &Key, revision: &str) -> Result<()> {
        self.ensure_not_deleting(key)?;
        self.delete_once(key, revision).await?;
        self.removed(key)
    }

    pub(in crate::backend) async fn create_block(
        &self,
        source: Key,
        original: &Value,
        target: &str,
        mode: &str,
    ) -> Result<()> {
        let _guard = self.sync.lock().await;
        ensure!(
            source.source_id != target && matches!(mode, "busy" | "details"),
            "Invalid block target."
        );
        if source.remote() {
            self.before_direct_write(&source.source_id).await?;
        }
        let uid = uuid::Uuid::new_v4().to_string();
        let cloud = target.starts_with("icloud:");
        let id = if cloud {
            resource_name(&uid)
        } else {
            uid.replace('-', "")
        };
        let mut key = Key {
            source_id: target.into(),
            id,
        };
        if key.remote() {
            let (account, _) = target.split_once('/').context("Invalid calendar")?;
            if !source.source_id.starts_with(&format!("{account}/")) {
                self.before_direct_write(target).await?;
            }
            ensure!(
                self.sources(account)?
                    .iter()
                    .any(|c| c["id"] == target && c["writable"] == true),
                "This calendar is read-only."
            );
        }
        let _blocks = self.block_pass.lock().await;
        if !source.remote() || !key.remote() {
            let _links = self.link_edits.lock().await;
            let data = fields(original, mode);
            if target.starts_with("mac:") {
                key.id = text(&self.mac.create(target, data).await?, "id").into();
            } else {
                self.write_block(&key, None, &uid, &data, None).await?;
            }
            let mut links = self.links()?;
            links.push(json!({"source":source,"target":key,"mode":mode}));
            self.profile.save("blocks.json", &links)?;
        } else {
            let fact = self.fact(&source).await?;
            ensure!(fact["tag"].is_null(), "This event is a block itself.");
            let tag = Tag::new(&source, &fact, mode)?;
            // We chose the ID. Even a dropped POST response can be confirmed
            // by reading that exact block; never send a second create.
            if let Err(error) = self
                .write_block(&key, None, &uid, &fields(&fact, mode), Some(&tag))
                .await
            {
                if matches!(network::status(&error), Some(400..=499))
                    && !matches!(network::status(&error), Some(408 | 409 | 412))
                {
                    anyhow::bail!("The block was not made: {error}");
                }
            }
            let back = self.block_fact(&key).await.context(
                "MyCal could not confirm the block yet. Check the calendar before you try again.",
            )?;
            let actual = Tag::read(&key, &back)
                .filter(|actual| ordinary(&back) && actual.binding() == tag.binding())
                .context("MyCal could not confirm the block. Check the calendar.")?;
            self.db().insert(&back)?;
            self.observe(&key, &actual, "managed", 0, "")?;
        }
        self.changed();
        Ok(())
    }

    pub(in crate::backend) async fn remove_block(
        &self,
        key: Key,
        start: &str,
        origin: &Value,
    ) -> Result<()> {
        let _guard = self.sync.lock().await;
        if key.remote() {
            self.before_direct_write(&key.source_id).await?;
        }
        let _blocks = self.block_pass.lock().await;
        if key.remote() {
            self.ensure_not_deleting(&key)?;
        }
        let _links = self.link_edits.lock().await;
        let mut links = self.links()?;
        let linked = links
            .iter()
            .any(|l| Key::from(&l["target"]).ok().as_ref() == Some(&key));
        if key.source_id.starts_with("mac:") {
            ensure!(
                linked,
                "This event is no longer that block. Delete it as an event if you mean to."
            );
            self.mac.delete(&key.id, start, "this").await?;
        } else {
            let before = self.asked_blocks(None)?;
            let fact = self.block_fact(&key).await?;
            if gone(&fact) {
                self.removed(&key)?;
            } else {
                ensure!(
                    ordinary(&fact),
                    "This event is no longer that block. Delete it as an event if you mean to."
                );
                if let Some(tag) = Tag::read(&key, &fact) {
                    if linked {
                        ensure!(
                            links.iter().any(|link| {
                                let source = &link["source"];
                                link["target"] == json!(key)
                                    && tag.cal == hash("cal", text(source, "sourceId"))
                                    && source["id"] == tag.id
                                    && link["mode"] == tag.mode
                            }),
                            "This block belongs to another event now. Nothing was deleted."
                        );
                    }
                    if !origin.is_null() {
                        let original = Key::from(origin)?;
                        let expected = origin["uid"]
                            .as_str()
                            .map(|s| hash("uid", s))
                            .unwrap_or_else(|| text(origin, "uidh").into());
                        ensure!(
                            tag.cal == hash("cal", &original.source_id)
                                && tag.id == original.id
                                && (expected.is_empty() || tag.uidh == expected),
                            "This block belongs to another event now. Nothing was deleted."
                        );
                    }
                } else {
                    ensure!(
                        linked && links::untagged(&key, &fact),
                        "This event is no longer that block. Delete it as an event if you mean to."
                    )
                }
                self.delete_direct(&key, text(&fact, "revision")).await?;
            }
            self.finish_pass(&before)?;
        }
        if linked {
            links.retain(|l| {
                ["source", "target"]
                    .iter()
                    .all(|field| Key::from(&l[*field]).ok().as_ref() != Some(&key))
            });
            self.profile.save("blocks.json", &links)?;
        }
        self.changed();
        Ok(())
    }
}
