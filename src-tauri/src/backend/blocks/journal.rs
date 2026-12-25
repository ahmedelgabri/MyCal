//! A delete can outlive the cached event, its original and even the process.
//! Read the target itself before allowing another write to that key.
use super::*;

const WAIT: &str = "A block deletion is unconfirmed. Restore access to its calendar and click the sync status to check again.";

fn forget(db: &Store, key: &Key) -> Result<()> {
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

fn confirm(db: &Store, key: &Key) -> Result<()> {
    let tx = db.0.unchecked_transaction()?;
    // Keep the original timestamp for the rolling deletion limit. A stale copy
    // must not put the same tag back into inventory on the next pass.
    let args = [&key.source_id, &key.id];
    tx.execute(
        "UPDATE block_deletes SET data=json_set(data,'$.state','confirmed')
         WHERE source_id=? AND id=? AND json_extract(data,'$.state')='maybe-sent'",
        args,
    )?;
    tx.execute("DELETE FROM block_deletes WHERE source_id=? AND id=? AND json_extract(data,'$.approved')=1 AND json_extract(data,'$.state')='confirmed'",args)?;
    tx.execute("DELETE FROM events WHERE source_id=? AND id=?", args)?;
    forget(db, key)?;
    tx.commit()?;
    Ok(())
}

impl Backend {
    pub(super) fn forget_block(&self, key: &Key) -> Result<()> {
        forget(&self.db(), key)
    }

    pub(super) fn removed(&self, key: &Key) -> Result<()> {
        let db = self.db();
        let tx = db.0.unchecked_transaction()?;
        tx.execute(
            "DELETE FROM events WHERE source_id=? AND id=?",
            [&key.source_id, &key.id],
        )?;
        forget(&db, key)?;
        tx.commit()?;
        Ok(())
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
        confirm(&self.db(), key)?;
        self.changed();
        Ok(())
    }

    pub(super) fn clear_hold(&self, key: &Key) -> Result<()> {
        self.db().0.execute(CLEAR_HELD, [&key.source_id, &key.id])?;
        Ok(())
    }

    pub(super) fn ensure_not_deleting(&self, key: &Key) -> Result<()> {
        let uncertain: bool = self.db().0.query_row(
            "SELECT EXISTS(SELECT 1 FROM block_deletes WHERE source_id=? AND id=? AND json_extract(data,'$.state')='maybe-sent')",
            [&key.source_id, &key.id],
            |r| r.get(0),
        )?;
        ensure!(!uncertain, WAIT);
        Ok(())
    }

    pub(super) async fn recover_deletes(&self, sources: &HashMap<String, String>) -> Result<()> {
        self.db().0.execute(
            "DELETE FROM block_deletes WHERE json_extract(data,'$.state')='confirmed' AND json_extract(data,'$.at') < ?",
            [now() - 86400000],
        )?;
        for (key, row) in self.records("block_deletes")? {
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
                self.db().0.execute("UPDATE block_deletes SET data=json_set(data,'$.state','held') WHERE source_id=? AND id=?", [&key.source_id, &key.id])?;
            } else {
                self.db().0.execute(
                    "DELETE FROM block_deletes WHERE source_id=? AND id=?",
                    [&key.source_id, &key.id],
                )?;
            }
        }
        Ok(())
    }

    pub(super) fn report_blocks(&self) -> Result<()> {
        let sources = self.calendars_by_hash()?;
        let deletes = self.records("block_deletes")?;
        let failing = self
            .records("block_seen")?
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn confirmed_user_approved_deletes_do_not_count_toward_the_guard() -> Result<()> {
        let db = Store::open(std::path::Path::new(":memory:"))?;
        db.0.execute_batch(r#"INSERT INTO block_deletes VALUES('google:a/b','block','{"state":"maybe-sent","approved":true,"at":123}');"#)?;
        confirm(
            &db,
            &Key::from(&json!({"sourceId":"google:a/b","id":"block"}))?,
        )?;
        let remaining: i64 =
            db.0.query_row("SELECT count(*) FROM block_deletes", [], |r| r.get(0))?;
        assert_eq!(remaining, 0);
        Ok(())
    }

    #[test]
    fn confirmation_clears_the_cached_tag_but_preserves_keep_and_the_guard_time() -> Result<()> {
        let db = Store::open(std::path::Path::new(":memory:"))?;
        let event = json!({"sourceId":"google:a/b","id":"block","start":"2026-03-04","end":"2026-03-05","tag":{"kind":"block"}});
        let key = Key::from(&event)?;
        db.insert(&event)?;
        db.0.execute_batch(r#"
            INSERT INTO block_seen VALUES('google:a/b','block','{"status":"managed","kept":["prior"]}');
            INSERT INTO block_deletes VALUES('google:a/b','block','{"state":"maybe-sent","at":123}');
        "#)?;
        confirm(&db, &key)?;
        assert!(db.event(&key.source_id, &key.id)?.is_none());
        let seen: String =
            db.0.query_row("SELECT data FROM block_seen", [], |r| r.get(0))?;
        assert_eq!(
            serde_json::from_str::<Value>(&seen)?,
            json!({"status":"detached","kept":["prior"]})
        );
        let row: String =
            db.0.query_row("SELECT data FROM block_deletes", [], |r| r.get(0))?;
        assert_eq!(
            serde_json::from_str::<Value>(&row)?,
            json!({"state":"confirmed","at":123})
        );
        Ok(())
    }
}
