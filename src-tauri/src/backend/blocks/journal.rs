//! A delete can outlive the cached event, its original and even the process.
//! Read the target itself before allowing another write to that key.
use super::*;

const WAIT: &str = "A block deletion is unconfirmed. Restore access to its calendar and click the sync status to check again.";

impl Backend {
    pub(super) fn forget_block(&self, key: &Key) -> Result<()> {
        self.db().forget_block(key)
    }

    pub(super) fn removed(&self, key: &Key) -> Result<()> {
        self.db().remove_block(key)
    }

    // Also journal a block going with a confirmed original. Otherwise a lost
    // answer could turn into a second automatic DELETE on the very next pass.
    pub(super) async fn journaled_delete(
        &self,
        item: &Candidate,
        revision: &str,
        approved: bool,
    ) -> Result<()> {
        let key = &item.key;
        self.ensure_not_deleting(key)?;
        self.deletion(item, "maybe-sent", approved)?;
        self.delete_once(key, revision).await?;
        self.confirm_delete(key)
    }

    pub(super) fn confirm_delete(&self, key: &Key) -> Result<()> {
        self.db().confirm_block_delete(key)?;
        self.changed();
        Ok(())
    }

    pub(super) fn clear_hold(&self, key: &Key) -> Result<()> {
        self.db().clear_hold(key)
    }

    pub(super) fn ensure_not_deleting(&self, key: &Key) -> Result<()> {
        ensure!(!self.db().delete_unconfirmed(key)?, WAIT);
        Ok(())
    }

    pub(super) async fn recover_deletes(&self, sources: &HashMap<String, String>) -> Result<()> {
        self.db().drop_confirmed_deletes(now() - 86400000)?;
        let deletes = self.db().block_deletes()?;
        for (key, row) in deletes {
            let known = sources.contains_key(text(&row["tag"], "cal"));
            if row["state"] == "held" && !known {
                self.clear_hold(&key)?;
            }
            if row["state"] != "maybe-sent" {
                continue;
            }
            let Ok(block) = self.block_fact(&key).await else {
                // No evidence, including a revoked share. Do not age this out.
                continue;
            };
            if block["missing"] == true || block["cancelled"] == true {
                self.confirm_delete(&key)?;
                continue;
            }
            // Still there: require an explicit choice, never replay the DELETE.
            // A different binding or a removed original invalidates the question.
            let tag: Tag = serde_json::from_value(row["tag"].clone())?;
            if known
                && ordinary(&block)
                && Tag::read(&key, &block).is_some_and(|actual| actual.binding() == tag.binding())
            {
                self.db().hold_block_delete(&key)?;
            } else {
                self.db().remove_block_delete(&key)?;
            }
        }
        Ok(())
    }

    pub(super) fn report_blocks(&self) -> Result<()> {
        let sources = self.calendars_by_hash()?;
        let deletes = self.db().block_deletes()?;
        let failing = self
            .db()
            .blocks_seen()?
            .iter()
            .filter(|(key, row)| {
                matches!(text(row, "status"), "managed" | "unmanaged-now")
                    && row["failures"].as_i64().unwrap_or_default() >= 3
                    && sources.contains_key(text(&row["tag"], "cal"))
                    && !deletes
                        .get(*key)
                        .is_some_and(|r| r["state"] == "maybe-sent")
            })
            .count() as i64;
        let uncertain = deletes
            .values()
            .filter(|r| r["state"] == "maybe-sent")
            .count() as i64;
        let mut state = self.state.lock().unwrap();
        let total = failing + uncertain;
        if state["blocks"].as_i64().unwrap_or_default() != total {
            if total == 0 {
                state.as_object_mut().unwrap().remove("blocks");
            } else {
                state["blocks"] = json!(total);
            }
            self.notify("sync:status-changed", state.clone());
            if uncertain > 0 {
                self.notify("notice", json!(WAIT));
            }
        }
        Ok(())
    }
}
