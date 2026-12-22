use crate::{store::Store, text};
use anyhow::{ensure, Result};
use rusqlite::params;
use serde_json::{json, Value};

pub struct Pending {
    pub key: i64,
    pub write: Value,
}
impl Pending {
    pub fn target(&self) -> &Value {
        if self.write["kind"] == "update" {
            &self.write["change"]
        } else {
            &self.write
        }
    }
    pub fn source(&self) -> &str {
        text(self.target(), "sourceId")
    }
    pub fn active(&self) -> bool {
        let journal = &self.write["icloud"];
        journal["failure"].is_null()
            && (!self.source().starts_with("icloud:") || journal.is_object())
    }
    pub fn validate(&self) -> Result<()> {
        let w = &self.write;
        ensure!(
            !self.source().is_empty() && matches!(text(w, "kind"), "create" | "update" | "delete"),
            "Invalid queued write"
        );
        if w["kind"] == "delete" {
            ensure!(
                !text(w, "uid").is_empty()
                    && (w["icloud"].is_null() || w["icloud"]["uid"] == w["uid"]),
                "MyCal cannot tell which event this was. Open it and delete it again."
            );
        }
        Ok(())
    }
    pub fn issue(&self) -> Option<Value> {
        self.write["icloud"]["failure"].as_str().map(
            |message| json!({"sourceId":self.source(),"message":message,"writeIssue":self.key}),
        )
    }
    pub fn apply(&self, events: &mut Vec<Value>) {
        if !self.active() {
            return;
        }
        let source = self.source();
        let target = self.target();
        let journal = &self.write["icloud"];
        let same = |e: &Value| {
            e["sourceId"] == source
                && e["id"] == target["id"]
                && (journal.is_null()
                    || (e["uid"] == journal["uid"]
                        && e["revision"] == target["revision"]
                        && e["scheduling"] == false
                        && e["recurring"] == false))
        };
        let patch = |e: &mut Value| {
            let fields = &target["fields"];
            let Some(object) = e.as_object_mut() else {
                return;
            };
            for key in [
                "title",
                "start",
                "end",
                "allDay",
                "busy",
                "location",
                "description",
            ] {
                if let Some(v) = fields.get(key) {
                    object.insert(key.into(), v.clone());
                } else {
                    object.remove(key);
                }
            }
            e["pending"] = json!(true);
        };
        match text(&self.write, "kind") {
            "create" => {
                if journal.is_object()
                    && events
                        .iter()
                        .any(|e| e["sourceId"] == source && e["uid"] == journal["uid"])
                {
                    return;
                }
                let mut event = json!({"sourceId":source,"id":target["tempId"],"recurring":false,"editable":false});
                patch(&mut event);
                events.push(event);
            }
            "update" => {
                for e in events.iter_mut().filter(|e| same(e)) {
                    patch(e);
                    if journal.is_object() {
                        for key in ["editable", "deletable", "movable"] {
                            e[key] = json!(false)
                        }
                    }
                }
            }
            "delete" => events.retain(|e| !same(e)),
            _ => (),
        }
    }
}

impl Store {
    pub fn pending(&self) -> Result<Vec<Pending>> {
        let mut q = self
            .0
            .prepare("SELECT key,data FROM pending_writes ORDER BY key")?;
        let mut rows = q.query([])?;
        let mut result = vec![];
        while let Some(row) = rows.next()? {
            result.push(Pending {
                key: row.get(0)?,
                write: serde_json::from_str(&row.get::<_, String>(1)?)?,
            });
        }
        Ok(result)
    }
    pub fn enqueue(&self, write: Value) -> Result<Pending> {
        let mut pending = Pending { key: 0, write };
        pending.validate()?;
        self.0.execute(
            "INSERT INTO pending_writes(data) VALUES(?)",
            [pending.write.to_string()],
        )?;
        pending.key = self.0.last_insert_rowid();
        Ok(pending)
    }
    pub fn checkpoint(&self, pending: &Pending) -> Result<()> {
        ensure!(
            self.0.execute(
                "UPDATE pending_writes SET data=? WHERE key=?",
                params![pending.write.to_string(), pending.key]
            )? == 1,
            "Write no longer pending"
        );
        Ok(())
    }
    pub fn settle(&self, key: i64) -> Result<()> {
        self.0
            .execute("DELETE FROM pending_writes WHERE key=?", [key])?;
        Ok(())
    }
    pub fn dismiss(&self, key: i64) -> Result<()> {
        self.0.execute("DELETE FROM pending_writes WHERE key=? AND json_extract(data,'$.icloud.failure') IS NOT NULL",[key])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recovered_delete_cannot_hide_a_new_revision_or_be_dismissed_before_refusal() -> Result<()> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("events.db");
        let store = Store::open(&path)?;
        let mut event = json!({"sourceId":"icloud:a/b","id":"one","uid":"original","revision":"r1","recurring":false,"scheduling":false});
        let mut write = json!({"kind":"delete","id":"one","sourceId":"icloud:a/b","revision":"r1","icloud":{"uid":"original"}});
        assert!(store.enqueue(write.clone()).is_err());
        write["uid"] = json!("original");
        let key = store.enqueue(write)?.key;
        store.dismiss(key)?;
        drop(store);
        let store = Store::open(&path)?;
        let mut row = store.pending()?.pop().unwrap();
        let mut events = vec![event.clone()];
        row.apply(&mut events);
        assert!(events.is_empty());
        event["revision"] = json!("r2");
        events.push(event);
        row.apply(&mut events);
        assert_eq!(events.len(), 1);
        row.write["icloud"]["failure"] = json!("Conflict");
        store.checkpoint(&row)?;
        assert_eq!(store.pending()?[0].issue().unwrap()["message"], "Conflict");
        store.dismiss(key)?;
        assert!(store.pending()?.is_empty());
        Ok(())
    }
}
