use crate::{text, time, Range};
use anyhow::{ensure, Result};
use rusqlite::{params, Connection, OptionalExtension, Params};
use serde_json::Value;
use std::path::Path;

pub struct Store(pub Connection);

pub enum Snapshot<'a> {
    Full { unreadable: &'a [String] },
    Delta { names: &'a [String] },
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let mut db = Connection::open(path)?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        let tx = db.transaction()?;
        tx.execute_batch(include_str!("schema.sql"))?;
        let version: i64 = tx.query_row(
            "SELECT max(migration_id) FROM effect_sql_migrations",
            [],
            |row| row.get(0),
        )?;
        ensure!(version <= 4, "This profile needs a newer MyCal.");
        tx.commit()?;
        Ok(Self(db))
    }

    pub fn setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .0
            .query_row("SELECT value FROM settings WHERE name=?", [key], |r| {
                r.get(0)
            })
            .optional()?)
    }

    pub fn save_setting(&self, key: &str, value: &str) -> Result<()> {
        self.0
            .execute("INSERT OR REPLACE INTO settings VALUES(?,?)", [key, value])?;
        Ok(())
    }

    pub fn calendars(&self, account: &str) -> Result<Vec<Value>> {
        let row: Option<String> = self
            .0
            .query_row(
                "SELECT data FROM calendars WHERE account_id=?",
                [account],
                |r| r.get(0),
            )
            .optional()?;
        Ok(row
            .map(|s| serde_json::from_str(&s))
            .transpose()?
            .unwrap_or_default())
    }

    pub fn save_calendars(&self, account: &str, calendars: &[Value]) -> Result<()> {
        self.0.execute(
            "INSERT OR REPLACE INTO calendars VALUES(?,?)",
            [account, &serde_json::to_string(calendars)?],
        )?;
        Ok(())
    }

    pub fn events(&self, source: Option<&str>, range: Option<Range>) -> Result<Vec<Value>> {
        let range = range.unwrap_or(Range {
            start: i64::MIN,
            end: i64::MAX,
        });
        let query = if source.is_some() {
            "SELECT data FROM events WHERE source_id=?3 AND start_ms<?2 AND end_ms>?1 ORDER BY start_ms,id"
        } else {
            "SELECT data FROM events WHERE start_ms<?2 AND end_ms>?1 AND ?3 IS NULL ORDER BY start_ms,id"
        };
        rows(&self.0, query, params![range.start, range.end, source])
    }

    pub fn event(&self, source: &str, id: &str) -> Result<Option<Value>> {
        Ok(rows(
            &self.0,
            "SELECT data FROM events WHERE source_id=? AND id=?",
            [source, id],
        )?
        .pop())
    }

    pub fn insert(&self, event: &Value) -> Result<()> {
        let source = text(event, "sourceId");
        let id = text(event, "id");
        ensure!(
            !source.is_empty() && !id.is_empty(),
            "Missing event identity"
        );
        self.0.execute(
            "INSERT OR REPLACE INTO events VALUES(?,?,?,?,?)",
            params![
                source,
                id,
                time(text(event, "start"))?,
                time(text(event, "end"))?,
                event.to_string()
            ],
        )?;
        Ok(())
    }

    pub fn token(&self, source: &str, range: Range) -> Result<Option<String>> {
        Ok(self
            .0
            .query_row(
                "SELECT token FROM sync_tokens WHERE source_id=? AND start_ms=? AND end_ms=?",
                params![source, range.start, range.end],
                |r| r.get(0),
            )
            .optional()?)
    }

    pub fn oldest(&self, source: &str, range: Range) -> Result<Option<i64>> {
        let mut reached = range.start;
        let mut oldest = i64::MAX;
        let mut query=self.0.prepare("SELECT start_ms,end_ms,fetched_at FROM held WHERE source_id=? AND start_ms<? AND end_ms>? ORDER BY start_ms")?;
        let mut pieces = query.query(params![source, range.end, range.start])?;
        while let Some(piece) = pieces.next()? {
            if piece.get::<_, i64>(0)? > reached {
                return Ok(None);
            }
            reached = reached.max(piece.get(1)?);
            oldest = oldest.min(piece.get(2)?);
        }
        Ok((reached >= range.end).then_some(oldest))
    }

    fn hold(&self, source: &str, range: Range, at: i64) -> Result<()> {
        // Split a containing interval before clipping either edge.
        let args = params![source, range.start, range.end];
        self.0.execute("INSERT INTO held SELECT source_id,?3,end_ms,fetched_at FROM held WHERE source_id=?1 AND start_ms<?2 AND end_ms>?3",args)?;
        self.0.execute(
            "UPDATE held SET end_ms=?2 WHERE source_id=?1 AND start_ms<?2 AND end_ms>?2",
            params![source, range.start],
        )?;
        self.0.execute("UPDATE held SET start_ms=?3 WHERE source_id=?1 AND start_ms>=?2 AND start_ms<?3 AND end_ms>?3",args)?;
        self.0.execute(
            "DELETE FROM held WHERE source_id=?1 AND start_ms>=?2 AND end_ms<=?3",
            args,
        )?;
        self.0.execute(
            "INSERT INTO held VALUES(?,?,?,?)",
            params![source, range.start, range.end, at],
        )?;
        Ok(())
    }

    pub fn write(
        &self,
        source: &str,
        range: Range,
        events: &[Value],
        at: i64,
        token: Option<&str>,
        snapshot: Snapshot<'_>,
    ) -> Result<bool> {
        let tx = self.0.unchecked_transaction()?;
        let before = self.events(Some(source), Some(range))?;
        match snapshot {
            Snapshot::Full { unreadable } => {
                tx.execute(
                    "DELETE FROM events WHERE source_id=? AND start_ms<? AND end_ms>?",
                    params![source, range.end, range.start],
                )?;
                for old in &before {
                    if unreadable
                        .iter()
                        .any(|name| Some(name.as_str()) == text(old, "id").split('/').next())
                    {
                        let mut kept = old.clone();
                        for flag in ["editable", "deletable", "replyable", "movable"] {
                            kept[flag] = Value::Bool(false)
                        }
                        kept.as_object_mut().unwrap().remove("revision");
                        self.insert(&kept)?;
                    }
                }
            }
            Snapshot::Delta { names } => {
                for name in names {
                    tx.execute(
                        "DELETE FROM events WHERE source_id=? AND (id=? OR (id>=? AND id<?))",
                        [source, name, &format!("{name}/"), &format!("{name}0")],
                    )?;
                }
                if !names.is_empty() {
                    tx.execute("DELETE FROM held WHERE source_id=?", [source])?;
                }
            }
        }
        for event in events {
            ensure!(event["sourceId"] == source, "Wrong calendar in response");
            self.insert(event)?;
        }
        self.hold(source, range, at)?;
        if let Some(token) = token {
            tx.execute(
                "INSERT OR REPLACE INTO sync_tokens VALUES(?,?,?,?)",
                params![source, token, range.start, range.end],
            )?;
        }
        let changed = before != self.events(Some(source), Some(range))?;
        tx.commit()?;
        Ok(changed)
    }

    pub fn invalidate(&self, source: &str) -> Result<()> {
        self.0
            .execute("UPDATE held SET fetched_at=0 WHERE source_id=?", [source])?;
        self.0
            .execute("DELETE FROM sync_tokens WHERE source_id=?", [source])?;
        Ok(())
    }

    pub fn forget(&self, account: &str) -> Result<()> {
        let tx = self.0.unchecked_transaction()?;
        let prefix = format!("{account}/");
        for table in [
            "events",
            "sync_tokens",
            "held",
            "block_seen",
            "block_deletes",
        ] {
            tx.execute(
                &format!("DELETE FROM {table} WHERE substr(source_id,1,length(?1))=?1"),
                [&prefix],
            )?;
        }
        for table in ["calendars", "contacts", "contact_access"] {
            tx.execute(
                &format!("DELETE FROM {table} WHERE account_id=?"),
                [account],
            )?;
        }
        tx.execute(
            "DELETE FROM settings WHERE substr(name,1,length(?1))=?1",
            [format!("icloud-snapshot:{prefix}")],
        )?;
        tx.execute("DELETE FROM pending_writes WHERE instr(coalesce(json_extract(data,'$.change.sourceId'),json_extract(data,'$.sourceId')),?)=1",[prefix])?;
        tx.commit()?;
        Ok(())
    }
}

fn rows(db: &Connection, sql: &str, args: impl Params) -> Result<Vec<Value>> {
    let mut statement = db.prepare_cached(sql)?;
    let records = statement.query_map(args, |r| r.get::<_, String>(0))?;
    records.map(|s| Ok(serde_json::from_str(&s?)?)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn coverage_preserves_edges_and_invalidates_changed_resources() -> Result<()> {
        let store = Store::open(Path::new(":memory:"))?;
        let range = Range::parse("2026-03-01", "2026-04-01")?;
        let inner = Range::parse("2026-03-04", "2026-03-06")?;
        let event = json!({"sourceId":"a","id":"one/2","start":"2026-03-04","end":"2026-03-05","editable":true,"revision":"1"});
        let full = || Snapshot::Full { unreadable: &[] };
        store.write("a", inner, &[], 1, None, full())?;
        assert_eq!(store.oldest("a", range)?, None);
        store.write("a", range, &[event], 2, Some("t"), full())?;
        store.write(
            "a",
            inner,
            &[],
            3,
            None,
            Snapshot::Full {
                unreadable: &["one".into()],
            },
        )?;
        assert_eq!(store.oldest("a", inner)?, Some(3));
        assert_eq!(store.oldest("a", range)?, Some(2));
        let cached = store.event("a", "one/2")?.unwrap();
        assert_eq!(cached["editable"], false);
        assert!(cached.get("revision").is_none());
        assert!(store
            .write(
                "a",
                range,
                &[json!({"sourceId":"a","id":"broken"})],
                4,
                Some("bad"),
                full()
            )
            .is_err());
        assert_eq!(store.token("a", range)?.as_deref(), Some("t"));
        assert_eq!(store.event("a", "one/2")?, Some(cached));
        store.write(
            "a",
            inner,
            &[],
            5,
            Some("next"),
            Snapshot::Delta {
                names: &["one".into()],
            },
        )?;
        assert_eq!(store.oldest("a", range)?, None);
        assert!(store.events(None, None)?.is_empty());
        Ok(())
    }
}
