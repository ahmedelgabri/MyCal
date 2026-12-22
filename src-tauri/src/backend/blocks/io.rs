use super::*;
use mycal::{google::google_time, icloud::changes::resource_name};
use reqwest::Method;

impl Backend {
    pub(in crate::backend) async fn fact(&self, key: &Key) -> Result<Value> {
        let source = &key.source_id;
        let id = &key.id;
        let (account, _) = source.split_once('/').context("Missing account")?;
        let cal = self
            .sources(account)?
            .into_iter()
            .find(|c| c["id"] == *source)
            .context("Calendar unavailable")?;
        if source.starts_with("icloud:") {
            let session = self.cloud(source, false).await?;
            let name = id.split('/').next().context("Missing ID")?;
            // A revoked share can look like a missing resource. Never infer cancellation from a DAV 404.
            let (tag, body) = session
                .read(source, name)
                .await?
                .context("iCloud could not confirm the event.")?;
            let mut rows = session.project(source, name, &tag, &body, retained())?;
            let event = rows
                .iter_mut()
                .find(|e| e["id"] == *id)
                .context("The occurrence cannot be identified.")?;
            if event["recurring"] == true {
                event["series"] = json!(name);
                event["slot"] = json!(id.split_once('/').context("Missing occurrence")?.1);
            }
            return Ok(event.take());
        }
        let raw = match self.google.calendar(source)?.raw(id).await {
            Err(e) if network::status(&e) == Some(410) => return Ok(json!({"missing":true})),
            result => result?,
        };
        ensure!(raw["id"] == *id, "Event identity changed.");
        let mut fact = google::normalize(&raw, source, cal["writable"] == true, &Value::Null)?
            .unwrap_or_else(|| json!({"uid":raw["iCalUID"],"cancelled":true}));
        if raw["originalStartTime"].is_object() {
            fact["slot"] = json!(google_time(&raw["originalStartTime"])?)
        }
        if raw["recurringEventId"].is_string() {
            fact["series"] = raw["recurringEventId"].clone()
        }
        if !items(&raw["recurrence"]).is_empty() {
            fact["recurring"] = json!(true)
        }
        if !matches!(text(&raw, "eventType"), "" | "default") {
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
        self.db().invalidate(source)?;
        self.changed();
        Ok(())
    }

    pub(super) async fn delete_block(&self, target: &Key, revision: &str) -> Result<()> {
        let source = &target.source_id;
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
        self.db().invalidate(source)?;
        self.changed();
        Ok(())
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
            ensure!(
                self.sources(account)?
                    .iter()
                    .any(|c| c["id"] == target && c["writable"] == true),
                "Read-only calendar"
            );
        }
        if !source.remote() || !key.remote() {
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
            let tag = Tag::new(&source, &fact, mode)?;
            self.write_block(&key, None, &uid, &fields(&fact, mode), Some(&tag))
                .await?;
            self.observe(&key, &tag, "managed", 0, "")?;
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
        let mut links = self.links()?;
        let linked = links
            .iter()
            .any(|l| Key::from(&l["target"]).ok().as_ref() == Some(&key));
        if key.source_id.starts_with("mac:") {
            ensure!(linked, "This event is no longer a block.");
            self.mac.delete(&key.id, start, "this").await?;
        } else {
            let fact = self.fact(&key).await?;
            ensure!(ordinary(&fact), "This event is no longer a plain block.");
            if let Some(tag) = Tag::read(&key, &fact) {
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
                        "The block is now linked to a different event."
                    );
                }
            } else {
                ensure!(
                    linked && fact["tag"].is_null(),
                    "This event is no longer a block."
                )
            }
            self.delete_block(&key, text(&fact, "revision")).await?;
            self.forget_block(&key)?;
        }
        if linked {
            links.retain(|l| Key::from(&l["target"]).ok().as_ref() != Some(&key));
            self.profile.save("blocks.json", &links)?;
        }
        self.changed();
        Ok(())
    }
}
