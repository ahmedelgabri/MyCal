//! EventKit has no private block tags. These links follow edits made in MyCal,
//! under the same sync lock as the original write.
use super::*;

impl Backend {
    async fn change_linked_block(
        &self,
        target: &Key,
        mode: &str,
        change: &Value,
    ) -> Result<Option<String>> {
        let deleting = change.get("fields").is_none();
        if target.source_id.starts_with("mac:") {
            if deleting {
                self.mac
                    .delete(&target.id, text(change, "start"), "this")
                    .await?;
                return Ok(None);
            }
            let updated = self
                .mac
                .update(&json!({
                    "id":target.id, "scope":"this",
                    "previous":fields(&change["previous"], mode),
                    "fields":fields(&change["fields"], mode)
                }))
                .await?;
            return Ok(Some(
                updated["id"]
                    .as_str()
                    .context("Missing occurrence")?
                    .to_owned(),
            ));
        }
        let block = self.fact(target).await?;
        ensure!(
            ordinary(&block) && block["tag"].is_null(),
            "The linked event changed."
        );
        let revision = text(&block, "revision");
        if deleting {
            self.delete_block(target, revision).await?;
            return Ok(None);
        }
        self.write_block(
            target,
            Some(revision),
            "",
            &fields(&change["fields"], mode),
            None,
        )
        .await?;
        Ok(Some(target.id.clone()))
    }

    pub(in crate::backend) async fn follow_links(
        &self,
        change: &Value,
        moved: Option<&str>,
    ) -> Result<Value> {
        let source = Key::from(change)?;
        let mut warnings = Vec::new();
        let mut links = self.links()?;
        let mut changed = false;
        for link in &mut links {
            let target = Key::from(&link["target"])?;
            if target == source && change.get("fields").is_none() {
                *link = Value::Null;
                changed = true;
                continue;
            }
            if Key::from(&link["source"])? != source || (source.remote() && target.remote()) {
                continue;
            }
            if let Some(id) = moved {
                link["source"]["id"] = json!(id);
                changed = true;
            }
            match self
                .change_linked_block(&target, text(link, "mode"), change)
                .await
            {
                Ok(Some(id)) if id != target.id => {
                    link["target"]["id"] = json!(id);
                    changed = true;
                }
                Ok(None) => {
                    *link = Value::Null;
                    changed = true;
                }
                Ok(_) => (),
                Err(error) => warnings.push(format!(
                    "A block on another calendar could not follow: {error}"
                )),
            }
        }
        if changed {
            links.retain(|link| !link.is_null());
            self.profile.save("blocks.json", &links)?;
        }
        Ok(json!(warnings))
    }

    pub(in crate::backend) fn move_links(&self, from: &Key, to: &Key) -> Result<()> {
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
