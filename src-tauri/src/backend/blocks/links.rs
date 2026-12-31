//! Links for feeds and the migration to tagged blocks. Take link_edits before any account permit.
use super::*;

fn link_name(target: &Key) -> String {
    format!("link:{}\n{}", target.source_id, target.id)
}

// The old iCloud marker was not a versioned tag. Do not mistake a
// partially written or future tag for that marker.
pub(super) fn untagged(target: &Key, block: &Value) -> bool {
    block["tag"].is_null()
        || (target.source_id.starts_with("icloud:") && block["tag"] == json!({"block":"1"}))
}

impl Backend {
    async fn migrate_one(&self, link: &Value) -> Result<bool> {
        let source = Key::from(&link["source"])?;
        let target = Key::from(&link["target"])?;
        if source == target {
            return Ok(false);
        }
        self.ensure_not_deleting(&target)?;
        let block = self.block_fact(&target).await?;
        if block["missing"] == true || block["cancelled"] == true {
            return Ok(true);
        }
        if !ordinary(&block) {
            return Ok(false);
        }
        let name = link_name(&target);
        let expected = self.db().block_record(&name)?;
        let expected: Option<Tag> = expected.as_deref().map(serde_json::from_str).transpose()?;
        let actual = if let Some(tag) = Tag::read(&target, &block) {
            // A previous attempt may have completed even though its response
            // never arrived. No need to ask the original (or write) again.
            if tag.cal != hash("cal", &source.source_id)
                || tag.id != source.id
                || link["mode"] != tag.mode
                || expected.is_some_and(|t| t.binding() != tag.binding())
            {
                return Ok(false);
            }
            tag
        } else {
            if !untagged(&target, &block) {
                return Ok(false);
            }
            let original = self.fact(&source).await?;
            if original["missing"] == true
                || !original["tag"].is_null()
                || text(&original, "uid").is_empty()
            {
                return Ok(false);
            }
            ensure!(
                !self.waiting_for_write(&source, &target)?,
                "Waiting for earlier changes."
            );
            let tag = Tag::for_link(&source, &original, text(link, "mode"))?;
            if expected.is_some_and(|t| t.binding() != tag.binding()) {
                return Ok(false);
            }
            self.db()
                .save_block_record(&name, &serde_json::to_string(&tag)?)?;
            // Only add the tag. A changed original is reconciled later, after
            // read-back, under the same guard as any other block.
            let written = self
                .write_block(
                    &target,
                    Some(text(&block, "revision")),
                    "",
                    &Value::Null,
                    Some(&tag),
                )
                .await;
            let back = self.block_fact(&target).await?;
            let Some(actual) = Tag::read(&target, &back)
                .filter(|actual| ordinary(&back) && actual.binding() == tag.binding())
            else {
                written?;
                anyhow::bail!("MyCal could not confirm the block tag.");
            };
            actual
        };
        self.observe(&target, &actual, "managed", 0, "")?;
        Ok(true)
    }

    pub(super) async fn migrate(&self) -> Result<()> {
        // A refused write or lost read-back leaves just that link for a later
        // pass. An already matching tag also completes an interrupted migration.
        for link in self.links()? {
            let target = Key::from(&link["target"])?;
            if !target.remote() || !Key::from(&link["source"])?.remote() {
                continue;
            }
            let name = link_name(&target);
            if self.settled_links.lock().unwrap().contains(&name) {
                continue;
            }
            match self.migrate_one(&link).await {
                Ok(true) => {
                    let _guard = self.link_edits.lock().await;
                    let mut links = self.links()?;
                    links.retain(|l| l != &link);
                    self.profile.save("blocks.json", &links)?;
                    self.db().remove_block_record(&name)?;
                }
                Ok(false) => {
                    self.settled_links.lock().unwrap().insert(name);
                }
                Err(error) => self.problem(&error.to_string()),
            }
        }
        Ok(())
    }

    pub(in crate::backend) async fn follow_links(&self, change: &Value) -> Result<Value> {
        let source = Key::from(change)?;
        self.trigger_blocks(change)?;
        if change.get("fields").is_none() {
            self.original_deleted(&source, change).await?;
            let _guard = self.link_edits.lock().await;
            let mut links = self.links()?;
            let count = links.len();
            links.retain(|link| Key::from(&link["target"]).ok().as_ref() != Some(&source));
            if links.len() != count {
                self.profile.save("blocks.json", &links)?;
            }
        }
        Ok(json!([]))
    }

    pub(in crate::backend) async fn move_links(&self, from: &Key, to: &Key) -> Result<()> {
        let _guard = self.link_edits.lock().await;
        let mut links = self.links()?;
        let mut changed = false;
        for link in &mut links {
            if Key::from(&link["source"])? == *from {
                link["source"] = json!(to);
                changed = true;
            }
        }
        if changed {
            self.profile.save("blocks.json", &links)?;
        }
        Ok(())
    }

    pub(in crate::backend) fn remove_links(&self, account: &str) -> Result<()> {
        // The account and its journal are already gone. Publish the new
        // status even if reading or saving unrelated legacy links fails.
        self.report_blocks()?;
        self.notify("blocks:held-changed", self.asked_blocks(None)?);
        let mut links = self.links()?;
        let count = links.len();
        let prefix = format!("{account}/");
        links.retain(|link| {
            !["source", "target"]
                .iter()
                .any(|key| text(&link[*key], "sourceId").starts_with(&prefix))
        });
        if count != links.len() {
            self.profile.save("blocks.json", &links)?;
        }
        Ok(())
    }
}
