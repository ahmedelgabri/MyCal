use crate::{list, store::Store, text, Range};
use anyhow::{ensure, Result};
use rusqlite::params;
use serde_json::{json, Value};

pub fn strings(value: &Value) -> bool {
    list(value, Value::is_string)
}

/// The part of a queued write that names the event.
pub fn target(write: &Value) -> &Value {
    if write["kind"] == "update" {
        &write["change"]
    } else {
        write
    }
}

pub fn basics(data: &Value) -> Result<()> {
    ensure!(
        data["title"].is_string() && data["allDay"].is_boolean() && data["busy"].is_boolean(),
        "Invalid event fields."
    );
    for name in ["location", "description"] {
        ensure!(
            data.get(name).is_none_or(Value::is_string),
            "Invalid {name}."
        );
    }
    for name in ["start", "end"] {
        ensure!(
            (text(data, name).len() == 10) == (data["allDay"] == true),
            "Invalid all-day dates."
        );
    }
    Range::parse(text(data, "start"), text(data, "end"))?;
    Ok(())
}

pub fn fields(data: &Value) -> Result<()> {
    basics(data)?;
    ensure!(
        data.get("guests").is_none_or(strings)
            && data
                .get("createGoogleMeet")
                .is_none_or(|v| v.as_bool() == Some(true))
            && data.get("notifyGuests").is_none_or(Value::is_boolean),
        "Invalid guest list."
    );
    if let Some(rooms) = data.get("rooms") {
        ensure!(
            rooms.as_array().is_some_and(|list| list
                .iter()
                .all(|r| r["email"].is_string() && r["name"].is_string())),
            "Invalid room list."
        );
    }
    if let Some(rule) = data.get("repeat").filter(|r| !r.is_null()) {
        ensure!(
            rule["interval"].as_u64().is_some_and(|n| n > 0)
                && rule.get("weekdays").is_none_or(|v| v
                    .as_array()
                    .is_some_and(|days| days.iter().all(|d| d.as_u64().is_some_and(|n| n <= 6))))
                && rule.get("monthly").is_none_or(|v| matches!(
                    v["week"].as_i64(),
                    Some(-1 | 1..=4)
                ) && v["weekday"]
                    .as_u64()
                    .is_some_and(|n| n <= 6))
                && rule
                    .get("count")
                    .is_none_or(|v| v.as_u64().is_some_and(|n| n > 0))
                && rule.get("until").is_none_or(Value::is_string),
            "Invalid repeat interval."
        );
        crate::repeat::encode(rule, data["allDay"] == true)?;
    }
    if let Some(special) = data.get("special") {
        let valid = match text(special, "kind") {
            "workingLocation" => matches!(
                text(&special["location"], "kind"),
                "home" | "office" | "other"
            ),
            kind @ ("outOfOffice" | "focusTime") => {
                matches!(text(special, "autoDecline"), "none" | "new" | "all")
                    && (kind != "focusTime" || special["doNotDisturb"].is_boolean())
            }
            _ => false,
        };
        ensure!(
            valid
                && special.get("declineMessage").is_none_or(Value::is_string)
                && special["location"]
                    .get("label")
                    .is_none_or(Value::is_string),
            "Invalid special event."
        );
    }
    ensure!(
        data.get("series").is_none(),
        "Imported series need the import command."
    );
    Ok(())
}

pub struct Pending {
    pub key: i64,
    pub write: Value,
}
impl Pending {
    pub fn target(&self) -> &Value {
        target(&self.write)
    }
    pub fn source(&self) -> &str {
        text(self.target(), "sourceId")
    }
    pub fn active(&self) -> bool {
        let journal = &self.write["icloud"];
        journal["failure"].is_null()
            && (!self.source().starts_with("icloud:") || journal.is_object())
    }
    // A corrupted row is *kept*, but must never become a provider request. A
    // legacy delete without a UID, on the other hand, is a readable refusal.
    fn check_shape(&self) -> Result<()> {
        let w = &self.write;
        let target = self.target();
        ensure!(
            self.source()
                .split_once('/')
                .is_some_and(|(a, id)| !a.is_empty() && !id.is_empty()),
            "Invalid queued source"
        );
        if let Some(j) = w.get("icloud") {
            ensure!(
                self.source().starts_with("icloud:")
                    && !text(j, "uid").is_empty()
                    && j.get("title").is_none_or(Value::is_string)
                    && j.get("failure").is_none_or(Value::is_string)
                    && j.get("attempt").is_none_or(|a| a
                        .get("digest")
                        .is_some_and(|d| d.is_string() || d.is_null())),
                "Invalid iCloud journal"
            );
        }
        if w["kind"] == "create" {
            ensure!(
                !text(w, "tempId").trim_start_matches("pending-").is_empty(),
                "Missing pending ID"
            );
            return fields(&w["fields"]);
        }
        ensure!(
            !text(target, "id").is_empty()
                && matches!(text(target, "scope"), "this" | "all")
                && target.get("revision").is_none_or(Value::is_string),
            "Invalid queued target"
        );
        match text(w, "kind") {
            "update" => {
                fields(&target["previous"])?;
                fields(&target["fields"])?;
                if let Some(series) = w.get("series") {
                    ensure!(
                        !text(series, "masterId").is_empty()
                            && ["start", "end"].iter().all(|k| {
                                let v = &series[*k];
                                (v["date"].is_string() || v["dateTime"].is_string())
                                    && v.as_object()
                                        .is_some_and(|m| m.values().all(Value::is_string))
                            }),
                        "Invalid series move"
                    );
                }
            }
            "delete" => {
                crate::time(text(w, "start"))?;
                ensure!(
                    w.get("notifyGuests").is_none_or(Value::is_boolean)
                        && w.get("uid").is_none_or(Value::is_string),
                    "Invalid queued delete"
                );
            }
            _ => anyhow::bail!("Invalid queued write"),
        }
        Ok(())
    }
    pub fn validate(&self) -> Result<()> {
        self.check_shape()?;
        let w = &self.write;
        ensure!(self.active(), "This change cannot be queued.");
        if w["kind"] == "delete" {
            ensure!(
                !text(w, "uid").is_empty()
                    && (w["icloud"].is_null() || w["icloud"]["uid"] == w["uid"]),
                "MyCal cannot tell which event this was. Open it and delete it again."
            );
        }
        Ok(())
    }
    pub fn refusal(&self, message: &str, uncertain: bool) -> String {
        let delete = self.write["kind"] == "delete";
        let title = if delete {
            self.write["icloud"]["title"].as_str()
        } else {
            self.target()["fields"]["title"].as_str()
        };
        if uncertain {
            return format!("“{}”: {message}", title.unwrap_or("Delete event"));
        }
        let Some(title) = title else {
            return format!("The event was not deleted: {message}");
        };
        match text(&self.write, "kind") {
            "create" => format!("“{title}” was not created: {message}"),
            "update" => format!("The change to “{title}” was not saved: {message}"),
            _ => format!("“{title}” was not deleted: {message}"),
        }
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
                && (self.write["kind"] != "delete"
                    || (target["uid"].is_string()
                        && (e["uid"].is_null() || e["uid"] == target["uid"])))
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
                // A sync can find a create before its lost reply is
                // reconciled. Google uses our supplied ID, iCloud the UID.
                let id = text(target, "tempId").trim_start_matches("pending-");
                if events.iter().any(|e| {
                    e["sourceId"] == source
                        && if journal.is_object() {
                            e["uid"] == journal["uid"]
                        } else {
                            !id.is_empty() && e["id"] == id
                        }
                }) {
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
    // Read under the same store lock as the queue. An edit can move a cached
    // event into this view; load its original before applying any edits so an
    // earlier delete can never be undone by looking the original up again.
    pub fn overlaid(&self, sources: &[&str], range: Option<Range>) -> Result<Vec<Value>> {
        let mut events = self.events(sources, range)?;
        let writes = self.pending()?;
        if writes.is_empty() {
            return Ok(events);
        }
        if let Some(range) = range {
            for write in &writes {
                let target = write.target();
                if write.active()
                    && write.write["kind"] == "update"
                    && range.overlaps(&target["fields"])
                    && !events
                        .iter()
                        .any(|e| e["sourceId"] == write.source() && e["id"] == target["id"])
                {
                    if let Some(original) = self.event(write.source(), text(target, "id"))? {
                        events.push(original);
                    }
                }
            }
        }
        for write in writes {
            write.apply(&mut events);
        }
        if let Some(range) = range {
            events.retain(|e| range.overlaps(e));
        }
        Ok(events)
    }

    pub fn pending(&self) -> Result<Vec<Pending>> {
        let mut q = self
            .0
            .prepare("SELECT key,data FROM pending_writes ORDER BY key")?;
        let mut rows = q.query([])?;
        let mut result = vec![];
        while let Some(row) = rows.next()? {
            if let Ok(write) = serde_json::from_slice(row.get_ref(1)?.as_bytes()?) {
                let pending = Pending {
                    key: row.get(0)?,
                    write,
                };
                if pending.check_shape().is_ok() {
                    result.push(pending);
                    continue;
                }
            }
            Self::problem("Store: kept an unreadable change waiting to be sent.");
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
        pending.check_shape()?;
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
        if self
            .pending()?
            .iter()
            .any(|row| row.key == key && row.issue().is_some())
        {
            self.settle(key)?;
        }
        Ok(())
    }
}

#[cfg(test)]
pub(crate) fn queued_create(source: &str) -> Value {
    json!({"kind":"create", "sourceId":source, "tempId":"pending-test",
        "fields":{"title":"Test","start":"2026-03-01","end":"2026-03-02","allDay":true,"busy":true}})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn moved_edits_cross_view_boundaries_without_reintroducing_a_deleted_event() -> Result<()> {
        let db = Store::open(std::path::Path::new(":memory:"))?;
        let source = "google:a/one";
        let old = queued_create(source)["fields"].clone();
        let mut event = old.clone();
        event["sourceId"] = json!(source);
        event["id"] = json!("one");
        event["uid"] = json!("original");
        event["location"] = json!("Office");
        event["editable"] = json!(true);
        event["recurring"] = json!(false);
        db.insert(&event)?;
        let mut next = old.clone();
        next["start"] = json!("2026-03-05");
        next["end"] = json!("2026-03-06");
        let edit = json!({"kind":"update","change":{"sourceId":source,"id":"one","scope":"this","previous":old,"fields":next}});
        db.enqueue(edit.clone())?;
        let range = Range::parse("2026-03-05", "2026-03-06")?;
        assert!(db
            .overlaid(&[source], Some(Range::parse("2026-03-01", "2026-03-02")?))?
            .is_empty());
        let moved = db.overlaid(&[source], Some(range))?;
        assert_eq!(moved.len(), 1);
        assert_eq!(moved[0]["pending"], true);
        assert!(moved[0].get("location").is_none());
        db.enqueue(json!({"kind":"delete","sourceId":source,"id":"one","uid":"original","scope":"this","start":"2026-03-05"}))?;
        db.enqueue(edit)?;
        assert!(db.overlaid(&[source], Some(range))?.is_empty());
        Ok(())
    }

    #[test]
    fn corrupt_waiting_rows_are_retained_without_masking_the_next_edit() -> Result<()> {
        let db = Store::open(std::path::Path::new(":memory:"))?;
        db.0.execute_batch(r#"INSERT INTO pending_writes(data) VALUES('{'),('{"kind":7}'),('{"kind":"create","sourceId":"google:a/one","fields":7}');"#)?;
        let edit = db.enqueue(queued_create("google:b/one"))?;
        assert_eq!(db.pending()?.len(), 1);
        assert_eq!(db.pending()?[0].key, edit.key);
        assert_eq!(
            edit.refusal("Forbidden", false),
            "“Test” was not created: Forbidden"
        );
        db.dismiss(1)?;
        db.begin_forget("google:b")?.commit()?;
        assert_eq!(
            db.0.query_row("SELECT count(*) FROM pending_writes", [], |r| r
                .get::<_, i64>(0))?,
            3
        );
        Ok(())
    }

    #[test]
    fn icloud_needs_a_matching_journal_and_disables_edits_until_acknowledged() -> Result<()> {
        let db = Store::open(std::path::Path::new(":memory:"))?;
        let source = "icloud:a/one";
        let mut create = queued_create(source);
        assert!(db.enqueue(create.clone()).is_err());
        create["icloud"] = json!({"uid":"item"});
        let row = db.enqueue(create.clone())?;
        assert_eq!(row.refusal("Check iCloud", true), "“Test”: Check iCloud");
        let mut events = vec![
            json!({"sourceId":source,"id":"one","uid":"item","revision":"old","recurring":false,"scheduling":false}),
        ];
        row.apply(&mut events);
        assert_eq!(events.len(), 1);
        create["sourceId"] = json!("google:a/one");
        assert!(db.enqueue(create.clone()).is_err());
        let fields = &create["fields"];
        let mut edit = db.enqueue(json!({"kind":"update","icloud":{"uid":"item"},"change":{"sourceId":source,"id":"one","revision":"old","scope":"this","previous":fields,"fields":fields}}))?;
        assert_eq!(
            edit.refusal("Conflict", false),
            "The change to “Test” was not saved: Conflict"
        );
        edit.apply(&mut events);
        assert_eq!(events[0]["pending"], true);
        for flag in ["editable", "deletable", "movable"] {
            assert_eq!(events[0][flag], false);
        }
        edit.write["icloud"]["attempt"] = json!({"digest":"sent"});
        db.checkpoint(&edit)?;
        assert_eq!(db.pending()?[1].write, edit.write);
        Ok(())
    }

    #[test]
    fn pending_create_does_not_duplicate_a_synced_google_event() {
        let row = Pending {
            key: 1,
            write: json!({"kind":"create","sourceId":"google:a/b","tempId":"pending-event"}),
        };
        let mut events = vec![json!({"sourceId":"google:a/b","id":"event"})];
        row.apply(&mut events);
        assert_eq!(events.len(), 1);
        events[0]["sourceId"] = json!("google:a/another");
        row.apply(&mut events);
        assert_eq!(events.len(), 2);
    }

    #[test]
    fn recovered_delete_cannot_hide_a_new_revision_or_be_dismissed_before_refusal() -> Result<()> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("events.db");
        let store = Store::open(&path)?;
        let mut event = json!({"sourceId":"icloud:a/b","id":"one","uid":"original","revision":"r1","recurring":false,"scheduling":false});
        let mut write = json!({"kind":"delete","id":"one","scope":"this","start":"2026-03-04","sourceId":"icloud:a/b","revision":"r1","icloud":{"uid":"original"}});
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
