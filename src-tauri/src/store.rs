use crate::{blocks::Key, is_reply, list, text, time, Range};
use anyhow::{ensure, Result};
use rusqlite::{params, Connection, OptionalExtension, Params, Row};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    path::Path,
};

/// The connection is private, so that all SQL is in this file, where a test checks it against the schema.
pub struct Store(Connection);

pub struct Feed {
    pub source_id: String,
    pub title: String,
    pub color: Option<String>,
    pub secret_url: String,
}

pub enum Snapshot<'a> {
    // A view read preserves a retained cursor. A full sync replaces it, even with None.
    Full { unreadable: &'a [String] },
    Reset { unreadable: &'a [String] },
    Delta { names: &'a [String] },
}

impl Store {
    pub(crate) fn problem(message: &'static str) {
        // Do not log account IDs, raw stored data or decoder errors.
        eprintln!("{message}");
    }

    pub fn open(path: &Path) -> Result<Self> {
        let mut db = Connection::open(path)?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "temp_store", "MEMORY")?;
        db.pragma_update(None, "cache_size", -16000)?;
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

    #[cfg(test)]
    pub(crate) fn raw(&self) -> &Connection {
        &self.0
    }

    pub(crate) fn idle(&self) -> bool {
        self.0.is_autocommit()
    }

    pub(crate) fn healthy(&self) -> Result<bool> {
        let health: String = self
            .0
            .query_row("PRAGMA quick_check", [], |row| row.get(0))?;
        Ok(health == "ok")
    }

    /// Moves everything from the write-ahead log into the database file.
    pub fn flush(&self) -> Result<()> {
        self.0
            .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?;
        Ok(())
    }

    pub(crate) fn close(self) -> Result<()> {
        self.0.close().map_err(|(_, error)| error)?;
        Ok(())
    }

    fn all<T>(
        &self,
        sql: &str,
        args: impl Params,
        read: impl FnMut(&Row<'_>) -> rusqlite::Result<T>,
    ) -> Result<Vec<T>> {
        let mut statement = self.0.prepare(sql)?;
        let rows = statement.query_map(args, read)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    fn exists(&self, sql: &str, args: impl Params) -> Result<bool> {
        Ok(self.0.query_row(sql, args, |row| row.get(0))?)
    }

    pub fn setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .0
            .query_row("SELECT value FROM settings WHERE name=?", [key], |r| {
                r.get(0)
            })
            .optional()?)
    }

    pub fn json_setting<T: serde::de::DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        Ok(self
            .setting(key)?
            .and_then(|data| match serde_json::from_str(&data) {
                Ok(value) => Some(value),
                Err(_) => {
                    Self::problem("Store: unreadable setting; using the default.");
                    None
                }
            }))
    }

    pub fn save_setting(&self, key: &str, value: &str) -> Result<()> {
        self.0
            .execute("INSERT OR REPLACE INTO settings VALUES(?,?)", [key, value])?;
        Ok(())
    }

    pub(crate) fn remove_setting(&self, key: &str) -> Result<()> {
        self.0.execute("DELETE FROM settings WHERE name=?", [key])?;
        Ok(())
    }

    pub fn has_calendars(&self, account: &str) -> Result<bool> {
        self.exists(
            "SELECT EXISTS(SELECT 1 FROM calendars WHERE account_id=?)",
            [account],
        )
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
        let Some(data) = row else {
            return Ok(vec![]);
        };
        if let Ok(list) = serde_json::from_str::<Vec<Value>>(&data) {
            if list.iter().all(valid_calendar) {
                return Ok(list);
            }
        }
        Self::problem("Store: deleted an unreadable calendar list; the next fetch brings it back.");
        self.0
            .execute("DELETE FROM calendars WHERE account_id=?", [account])?;
        Ok(vec![])
    }

    pub fn save_calendars(&self, account: &str, calendars: &[Value]) -> Result<()> {
        ensure!(
            calendars.iter().all(valid_calendar),
            "Invalid calendar list"
        );
        self.0.execute(
            "INSERT OR REPLACE INTO calendars VALUES(?,?)",
            [account, &serde_json::to_string(calendars)?],
        )?;
        Ok(())
    }

    pub fn events(&self, sources: &[&str], range: Option<Range>) -> Result<Vec<Value>> {
        let range = range.unwrap_or(Range {
            start: i64::MIN,
            end: i64::MAX,
        });
        // Each index starts with the source. Without one SQLite reads the whole table.
        self.read_events(
            "SELECT source_id,id,data FROM events WHERE source_id IN (SELECT value FROM json_each(?3)) AND start_ms<?2 AND end_ms>?1 ORDER BY start_ms,id",
            params![range.start, range.end, serde_json::to_string(sources)?],
        )
    }

    pub fn event(&self, source: &str, id: &str) -> Result<Option<Value>> {
        Ok(self
            .read_events(
                "SELECT source_id,id,data FROM events WHERE source_id=? AND id=?",
                [source, id],
            )?
            .pop())
    }

    fn read_events(&self, sql: &str, args: impl Params) -> Result<Vec<Value>> {
        let mut kept = vec![];
        let mut bad = vec![];
        let mut q = self.0.prepare_cached(sql)?;
        let mut rows = q.query(args)?;
        while let Some(row) = rows.next()? {
            let source = row.get_ref(0)?.as_str()?;
            let id = row.get_ref(1)?.as_str()?;
            if let Ok(event) = serde_json::from_slice::<Value>(row.get_ref(2)?.as_bytes()?) {
                if event["sourceId"] == source && event["id"] == id && valid_event(&event) {
                    kept.push(event);
                    continue;
                }
            }
            bad.push((source.to_owned(), id.to_owned()));
        }
        if !bad.is_empty() {
            Self::problem(
                "Store: deleted unreadable cached events; the next fetch brings them back.",
            );
            // A delta would not necessarily resend a missing event. Never mark
            // the incomplete window as fresh while we wait for the full fetch.
            let tx = self
                .0
                .is_autocommit()
                .then(|| self.0.unchecked_transaction())
                .transpose()?;
            let mut sources = HashSet::new();
            for (source, id) in bad {
                self.delete_event(&source, &id)?;
                sources.insert(source);
            }
            for source in sources {
                self.reset_coverage(&source)?;
            }
            if let Some(tx) = tx {
                tx.commit()?;
            }
        }
        Ok(kept)
    }

    pub fn delete_event(&self, source: &str, id: &str) -> Result<bool> {
        Ok(self.0.execute(
            "DELETE FROM events WHERE source_id=? AND id=?",
            [source, id],
        )? != 0)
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

    pub fn cursor(&self, source: &str) -> Result<Option<(Range, String)>> {
        Ok(self
            .0
            .query_row(
                "SELECT start_ms,end_ms,token FROM sync_tokens WHERE source_id=?",
                [source],
                |row| {
                    Ok((
                        Range {
                            start: row.get(0)?,
                            end: row.get(1)?,
                        },
                        row.get(2)?,
                    ))
                },
            )
            .optional()?)
    }

    pub fn token(&self, source: &str, range: Range) -> Result<Option<String>> {
        Ok(self
            .cursor(source)?
            .and_then(|(window, token)| (window == range).then_some(token)))
    }

    pub fn partially_held(&self, source: &str, range: Range) -> Result<bool> {
        self.exists(
            "SELECT EXISTS(SELECT 1 FROM held WHERE source_id=? AND start_ms<? AND end_ms>?)",
            params![source, range.end, range.start],
        )
    }

    pub fn oldest(&self, source: &str, range: Range) -> Result<Option<i64>> {
        if range.start >= range.end {
            return Ok(None);
        }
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
        ensure!(range.start < range.end, "Invalid held range");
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
        let changed = match snapshot {
            Snapshot::Full { unreadable } | Snapshot::Reset { unreadable } => {
                // Compare by identity, not provider order. Do not rewrite an unchanged
                // calendar or rebuild its JSON expression indexes on every refresh.
                let mut old = self
                    .events(&[source], Some(range))?
                    .into_iter()
                    .map(|e| (text(&e, "id").to_owned(), e))
                    .collect::<HashMap<_, _>>();
                let mut changed = false;
                for event in events {
                    ensure!(
                        event["sourceId"] == source && valid_event(event),
                        "Invalid calendar event"
                    );
                    if old.remove(text(event, "id")).as_ref() != Some(event) {
                        self.insert(event)?;
                        changed = true;
                    }
                }
                let skipped: HashSet<_> = unreadable.iter().map(String::as_str).collect();
                for (id, mut event) in old {
                    if skipped.contains(id.split('/').next().unwrap_or_default()) {
                        let flags = ["editable", "deletable", "replyable", "movable"];
                        if flags.iter().all(|k| event[*k] == false)
                            && event.get("revision").is_none()
                        {
                            continue;
                        }
                        for flag in flags {
                            event[flag] = Value::Bool(false);
                        }
                        event.as_object_mut().unwrap().remove("revision");
                        self.insert(&event)?;
                    } else {
                        self.delete_event(source, &id)?;
                    }
                    changed = true;
                }
                changed
            }
            Snapshot::Delta { names } => {
                ensure!(token.is_some(), "Missing iCloud sync cursor");
                if !names.is_empty() {
                    for name in names {
                        tx.execute(
                            "DELETE FROM events WHERE source_id=? AND (id=? OR (id>=? AND id<?))",
                            [source, name, &format!("{name}/"), &format!("{name}0")],
                        )?;
                    }
                    for event in events {
                        ensure!(
                            event["sourceId"] == source && valid_event(event),
                            "Invalid calendar event"
                        );
                        self.insert(event)?;
                    }
                    // Occurrences outside this expansion window are no longer complete.
                    tx.execute("DELETE FROM held WHERE source_id=?", [source])?;
                }
                !names.is_empty()
            }
        };
        self.hold(source, range, at)?;
        if let Some(token) = token {
            self.save_token(source, range, token)?;
        } else if matches!(snapshot, Snapshot::Reset { .. }) {
            self.forget_token(source)?;
        }
        tx.commit()?;
        Ok(changed)
    }

    // A missing tombstone can mean a series was removed under its master's ID.
    // Roll back the *whole* delta and let the caller request a fresh snapshot.
    pub fn google_delta(
        &self,
        source: &str,
        range: Range,
        events: &[Value],
        removed: &[String],
        token: &str,
    ) -> Result<Option<bool>> {
        let tx = self.0.unchecked_transaction()?;
        let mut changed = false;
        for id in removed {
            if !self.delete_event(source, id)? {
                return Ok(None);
            }
            changed = true;
        }
        for event in events {
            ensure!(
                event["sourceId"] == source && valid_event(event),
                "Invalid calendar event"
            );
            let id = text(event, "id");
            if time(text(event, "start"))? >= range.end || time(text(event, "end"))? <= range.start
            {
                changed |= self.delete_event(source, id)?;
            } else if self.event(source, id)?.as_ref() != Some(event) {
                self.insert(event)?;
                changed = true;
            }
        }
        // A delta advances the cursor, not the age of the last full fill.
        self.save_token(source, range, token)?;
        tx.commit()?;
        Ok(Some(changed))
    }

    fn save_token(&self, source: &str, range: Range, token: &str) -> Result<()> {
        self.0.execute(
            "INSERT OR REPLACE INTO sync_tokens VALUES(?,?,?,?)",
            params![source, token, range.start, range.end],
        )?;
        Ok(())
    }

    pub fn forget_token(&self, source: &str) -> Result<()> {
        self.0
            .execute("DELETE FROM sync_tokens WHERE source_id=?", [source])?;
        Ok(())
    }

    pub fn forget_account_tokens(&self, account: &str) -> Result<()> {
        self.0.execute(
            "DELETE FROM sync_tokens WHERE instr(source_id,?)=1",
            [format!("{account}/")],
        )?;
        Ok(())
    }

    // A provider write invalidates view coverage, not the retained changes
    // cursor. A corrupt local row, by contrast, requires a fresh baseline.
    pub fn invalidate(&self, source: &str, retain: bool) -> Result<()> {
        let sql = if retain {
            "UPDATE held SET fetched_at=0 WHERE source_id=?"
        } else {
            "DELETE FROM held WHERE source_id=?"
        };
        self.0.execute(sql, [source])?;
        Ok(())
    }

    fn reset_coverage(&self, source: &str) -> Result<()> {
        self.0
            .execute("UPDATE held SET fetched_at=0 WHERE source_id=?", [source])?;
        self.forget_token(source)
    }

    pub(crate) fn begin_forget(&self, account: &str) -> Result<rusqlite::Transaction<'_>> {
        let tx = self.0.unchecked_transaction()?;
        let prefix = format!("{account}/");
        // Holds live under the target, often in another account. Removing the
        // original withdraws the question, not a DELETE already in flight.
        for calendar in self.calendars(account)? {
            let source = format!("{prefix}{}", text(&calendar, "id"));
            tx.execute(
                "DELETE FROM block_deletes WHERE json_extract(data,'$.state')='held' AND json_extract(data,'$.tag.cal')=?",
                [crate::blocks::hash("cal", &source)],
            )?;
        }
        for sql in [
            "DELETE FROM events WHERE substr(source_id,1,length(?1))=?1",
            "DELETE FROM sync_tokens WHERE substr(source_id,1,length(?1))=?1",
            "DELETE FROM held WHERE substr(source_id,1,length(?1))=?1",
            "DELETE FROM block_seen WHERE substr(source_id,1,length(?1))=?1",
            "DELETE FROM block_deletes WHERE substr(source_id,1,length(?1))=?1",
        ] {
            tx.execute(sql, [&prefix])?;
        }
        for sql in [
            "DELETE FROM calendars WHERE account_id=?",
            "DELETE FROM contacts WHERE account_id=?",
            "DELETE FROM contact_access WHERE account_id=?",
        ] {
            tx.execute(sql, [account])?;
        }
        tx.execute(
            "DELETE FROM settings WHERE substr(name,1,length(?1))=?1",
            [format!("icloud-snapshot:{prefix}")],
        )?;
        self.remove_setting(&format!("icloud-colors:{account}"))?;
        tx.execute(
            "DELETE FROM pending_writes WHERE CASE WHEN json_valid(data) THEN
             instr(CASE WHEN json_extract(data,'$.kind')='update'
             THEN json_extract(data,'$.change.sourceId') ELSE json_extract(data,'$.sourceId') END,?)=1 END",
            [prefix],
        )?;
        Ok(tx)
    }

    /// Each change waiting to be sent, as stored: it can be unreadable.
    pub(crate) fn pending_rows(&self) -> Result<Vec<(i64, Vec<u8>)>> {
        self.all(
            "SELECT key,data FROM pending_writes ORDER BY key",
            [],
            |row| Ok((row.get(0)?, row.get_ref(1)?.as_bytes()?.to_vec())),
        )
    }

    pub(crate) fn add_pending(&self, data: &str) -> Result<i64> {
        self.0
            .execute("INSERT INTO pending_writes(data) VALUES(?)", [data])?;
        Ok(self.0.last_insert_rowid())
    }

    pub(crate) fn save_pending(&self, key: i64, data: &str) -> Result<bool> {
        Ok(self.0.execute(
            "UPDATE pending_writes SET data=? WHERE key=?",
            params![data, key],
        )? != 0)
    }

    pub fn settle(&self, key: i64) -> Result<()> {
        self.0
            .execute("DELETE FROM pending_writes WHERE key=?", [key])?;
        Ok(())
    }

    /// Forgets what another app with the same data still has to send.
    pub(crate) fn drop_unsent(&self) -> Result<()> {
        self.0.execute("DELETE FROM pending_writes", [])?;
        self.0.execute(
            "DELETE FROM block_deletes WHERE json_extract(data,'$.state') IS NOT 'confirmed'",
            [],
        )?;
        Ok(())
    }

    /// Saves the people list, and forgets the calendar of a removed person with it.
    pub fn save_people(&self, people: &str, removed: Option<&str>) -> Result<()> {
        let tx = self.0.unchecked_transaction()?;
        self.save_setting("people", people)?;
        if let Some(source) = removed {
            tx.execute("DELETE FROM events WHERE source_id=?", [source])?;
            self.forget_token(source)?;
            self.invalidate(source, false)?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Emails and names. A name can be empty.
    pub fn contacts(&self) -> Result<Vec<(String, String)>> {
        self.all(
            "SELECT email, MAX(name) FROM contacts GROUP BY email ORDER BY MAX(name), email",
            [],
            |row| row.try_into(),
        )
    }

    // instr(lower(...)) gives SQLite's ASCII case-insensitive substring match
    // without interpreting user-entered %, _ or backslash as LIKE syntax.
    pub fn suggest_contacts(&self, query: &str, limit: usize) -> Result<Vec<(String, String)>> {
        self.all(
            "SELECT email, MAX(name) FROM contacts
             WHERE instr(lower(email),lower(?1)) OR instr(lower(name),lower(?1))
             GROUP BY email
             ORDER BY (instr(lower(MAX(name)),lower(?1))=1 OR instr(lower(email),lower(?1))=1) DESC,
                      MAX(name)='', MAX(name), email LIMIT ?2",
            params![query, limit as i64],
            |row| row.try_into(),
        )
    }

    pub fn suggest_places(&self, query: &str, limit: usize) -> Result<Vec<String>> {
        self.all(
            "SELECT trim(json_extract(data,'$.location')) AS place FROM events
             WHERE json_extract(data,'$.location') IS NOT NULL AND place != '' AND place NOT LIKE 'http%'
                   AND instr(lower(place),lower(?1))
             GROUP BY place ORDER BY instr(lower(place),lower(?1))=1 DESC, COUNT(*) DESC, place LIMIT ?2",
            params![query, limit as i64],
            |row| row.get(0),
        )
    }

    /// The accounts whose contacts were fetched at or before a time, with that time.
    pub fn contacts_due(&self, before: i64) -> Result<HashMap<String, i64>> {
        let due = self.all(
            "SELECT account_id, fetched_at FROM contact_access WHERE fetched_at<=?",
            [before],
            |row| row.try_into(),
        )?;
        Ok(due.into_iter().collect())
    }

    pub fn contacts_fetched_at(&self, account: &str, at: i64) -> Result<bool> {
        self.exists(
            "SELECT EXISTS(SELECT 1 FROM contact_access WHERE account_id=? AND fetched_at=?)",
            params![account, at],
        )
    }

    /// None when the account gives no access to its contacts.
    pub fn replace_contacts(
        &self,
        account: &str,
        contacts: Option<HashMap<String, String>>,
        at: i64,
    ) -> Result<()> {
        let tx = self.0.unchecked_transaction()?;
        tx.execute("DELETE FROM contacts WHERE account_id=?", [account])?;
        tx.execute("DELETE FROM contact_access WHERE account_id=?", [account])?;
        if let Some(list) = contacts {
            let mut insert = tx.prepare("INSERT INTO contacts VALUES(?,?,?)")?;
            for (email, name) in list {
                insert.execute([account, &email, &name])?;
            }
            tx.execute(
                "INSERT INTO contact_access VALUES(?,?)",
                params![account, at],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn feeds(&self) -> Result<Vec<Feed>> {
        self.all(
            "SELECT source_id,title,color,secret_url FROM feeds ORDER BY rowid",
            [],
            |row| {
                Ok(Feed {
                    source_id: row.get(0)?,
                    title: row.get(1)?,
                    color: row.get(2)?,
                    secret_url: row.get(3)?,
                })
            },
        )
    }

    /// The feeds last fetched before a time, with their secret links.
    pub fn feeds_due(&self, before: i64) -> Result<Vec<(String, String)>> {
        self.all(
            "SELECT source_id,secret_url FROM feeds WHERE fetched_at<?",
            [before],
            |row| row.try_into(),
        )
    }

    pub fn feed_text(&self, id: &str) -> Result<Option<String>> {
        Ok(self
            .0
            .query_row("SELECT text FROM feeds WHERE source_id=?", [id], |row| {
                row.get(0)
            })
            .optional()?)
    }

    pub fn has_feed(&self, id: &str) -> Result<bool> {
        self.exists("SELECT EXISTS(SELECT 1 FROM feeds WHERE source_id=?)", [id])
    }

    pub fn feed_has_link(&self, id: &str, secret: &str) -> Result<bool> {
        self.exists(
            "SELECT EXISTS(SELECT 1 FROM feeds WHERE source_id=? AND secret_url=?)",
            [id, secret],
        )
    }

    pub fn feed_has_text(&self, id: &str, text: &str) -> Result<bool> {
        self.exists(
            "SELECT EXISTS(SELECT 1 FROM feeds WHERE source_id=? AND text=?)",
            [id, text],
        )
    }

    pub fn add_feed(&self, id: &str, title: &str, secret: &str, text: &str, at: i64) -> Result<()> {
        self.0.execute(
            "INSERT INTO feeds VALUES(?,?,NULL,?,?,?)",
            params![id, title, secret, text, at],
        )?;
        Ok(())
    }

    /// Records a fetch. True when the feed is not the same as before.
    pub fn refresh_feed(&self, id: &str, text: Option<&str>, at: i64) -> Result<bool> {
        if let Some(text) = text {
            let changed = self.0.execute(
                "UPDATE feeds SET text=?1,fetched_at=?2 WHERE source_id=?3 AND text<>?1",
                params![text, at, id],
            )?;
            if changed != 0 {
                return Ok(true);
            }
        }
        self.0.execute(
            "UPDATE feeds SET fetched_at=? WHERE source_id=?",
            params![at, id],
        )?;
        Ok(false)
    }

    /// False when there is no such feed, as for the color.
    pub fn rename_feed(&self, id: &str, title: &str) -> Result<bool> {
        Ok(self
            .0
            .execute("UPDATE feeds SET title=? WHERE source_id=?", [title, id])?
            != 0)
    }

    pub fn color_feed(&self, id: &str, color: &str) -> Result<bool> {
        Ok(self
            .0
            .execute("UPDATE feeds SET color=? WHERE source_id=?", [color, id])?
            != 0)
    }

    pub(crate) fn relink_feed(&self, id: &str, secret: &str) -> Result<()> {
        self.0.execute(
            "UPDATE feeds SET secret_url=? WHERE source_id=?",
            [secret, id],
        )?;
        Ok(())
    }

    pub fn remove_feed(&self, id: &str) -> Result<()> {
        self.0
            .execute("DELETE FROM feeds WHERE source_id=?", [id])?;
        Ok(())
    }

    fn by_key(&self, sql: &str) -> Result<HashMap<Key, Value>> {
        let records = self.all(sql, [], |row| {
            let key = Key {
                source_id: row.get(0)?,
                id: row.get(1)?,
            };
            Ok((key, row.get::<_, String>(2)?))
        })?;
        records
            .into_iter()
            .map(|(key, data)| Ok((key, serde_json::from_str(&data)?)))
            .collect()
    }

    pub fn blocks_seen(&self) -> Result<HashMap<Key, Value>> {
        self.by_key("SELECT source_id,id,data FROM block_seen")
    }

    pub fn block_deletes(&self) -> Result<HashMap<Key, Value>> {
        self.by_key("SELECT source_id,id,data FROM block_deletes")
    }

    pub fn tagged_events(&self) -> Result<Vec<Value>> {
        self.all(
            "SELECT data FROM events WHERE json_extract(data,'$.tag') IS NOT NULL",
            [],
            |row| row.get::<_, String>(0),
        )?
        .iter()
        .map(|data| Ok(serde_json::from_str(data)?))
        .collect()
    }

    pub fn save_block_seen(&self, key: &Key, record: &Value) -> Result<()> {
        self.0.execute(
            "INSERT INTO block_seen VALUES(?,?,?) ON CONFLICT(source_id,id) DO UPDATE SET
             data=json_set(excluded.data, '$.kept', coalesce(block_seen.data -> '$.kept', json('[]')))",
            params![key.source_id, key.id, record.to_string()],
        )?;
        Ok(())
    }

    /// Detaches blocks for good. Each comes with the binding of the tag that it had.
    pub fn keep_blocks<'a>(&self, blocks: impl Iterator<Item = (&'a Key, String)>) -> Result<()> {
        let tx = self.0.unchecked_transaction()?;
        for (key, binding) in blocks {
            tx.execute(
                "INSERT INTO block_seen VALUES(?1,?2,json_object('status','detached','kept',json_array(?3)))
                 ON CONFLICT(source_id,id) DO UPDATE SET data=json_object('status','detached',
                 'kept',json_insert(coalesce(data -> '$.kept','[]'),'$[#]',?3))",
                params![key.source_id, key.id, binding],
            )?;
            self.clear_hold(key)?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn check_failed_blocks_now(&self) -> Result<()> {
        self.0.execute(
            "UPDATE block_seen SET data=json_set(data,'$.due',0) WHERE json_extract(data,'$.failures')>0",
            [],
        )?;
        Ok(())
    }

    pub fn check_block_now(&self, key: &Key) -> Result<()> {
        self.0.execute(
            "UPDATE block_seen SET data=json_set(data,'$.due',0,'$.checkedAt',-1) WHERE source_id=? AND id=?",
            [&key.source_id, &key.id],
        )?;
        Ok(())
    }

    /// For the blocks of one event, or with `calendar` those of its whole calendar.
    pub fn check_blocks_of(&self, cal: &str, id: &str, calendar: bool) -> Result<()> {
        self.0.execute(
            "UPDATE block_seen SET data=json_set(data,'$.due',0,'$.checkedAt',-1)
             WHERE json_extract(data,'$.tag.cal')=? AND (json_extract(data,'$.tag.id')=? OR ?)",
            params![cal, id, calendar],
        )?;
        Ok(())
    }

    pub fn check_block_at(&self, key: &Key, due: i64) -> Result<()> {
        self.0.execute(
            "UPDATE block_seen SET data=json_set(data,'$.due',?) WHERE source_id=? AND id=?",
            params![due, key.source_id, key.id],
        )?;
        Ok(())
    }

    pub fn save_block_delete(&self, key: &Key, record: &Value) -> Result<()> {
        self.0.execute(
            "INSERT OR REPLACE INTO block_deletes VALUES(?,?,?)",
            params![key.source_id, key.id, record.to_string()],
        )?;
        Ok(())
    }

    pub fn clear_hold(&self, key: &Key) -> Result<()> {
        self.0.execute(
            "DELETE FROM block_deletes WHERE source_id=? AND id=? AND json_extract(data,'$.state')='held'",
            [&key.source_id, &key.id],
        )?;
        Ok(())
    }

    pub fn hold_block_delete(&self, key: &Key) -> Result<()> {
        self.0.execute(
            "UPDATE block_deletes SET data=json_set(data,'$.state','held') WHERE source_id=? AND id=?",
            [&key.source_id, &key.id],
        )?;
        Ok(())
    }

    pub fn remove_block_delete(&self, key: &Key) -> Result<()> {
        self.0.execute(
            "DELETE FROM block_deletes WHERE source_id=? AND id=?",
            [&key.source_id, &key.id],
        )?;
        Ok(())
    }

    pub fn drop_confirmed_deletes(&self, before: i64) -> Result<()> {
        self.0.execute(
            "DELETE FROM block_deletes WHERE json_extract(data,'$.state')='confirmed' AND json_extract(data,'$.at')<?",
            [before],
        )?;
        Ok(())
    }

    pub fn delete_unconfirmed(&self, key: &Key) -> Result<bool> {
        self.exists(
            "SELECT EXISTS(SELECT 1 FROM block_deletes WHERE source_id=? AND id=? AND json_extract(data,'$.state')='maybe-sent')",
            [&key.source_id, &key.id],
        )
    }

    pub fn confirm_block_delete(&self, key: &Key) -> Result<()> {
        let tx = self.0.unchecked_transaction()?;
        // Keep the original timestamp for the rolling deletion limit. A stale copy
        // must not put the same tag back into inventory on the next pass.
        let args = [&key.source_id, &key.id];
        tx.execute(
            "UPDATE block_deletes SET data=json_set(data,'$.state','confirmed')
             WHERE source_id=? AND id=? AND json_extract(data,'$.state')='maybe-sent'",
            args,
        )?;
        tx.execute(
            "DELETE FROM block_deletes WHERE source_id=? AND id=? AND json_extract(data,'$.approved')=1 AND json_extract(data,'$.state')='confirmed'",
            args,
        )?;
        self.delete_event(&key.source_id, &key.id)?;
        self.forget_block(key)?;
        tx.commit()?;
        Ok(())
    }

    pub fn remove_block(&self, key: &Key) -> Result<()> {
        let tx = self.0.unchecked_transaction()?;
        self.delete_event(&key.source_id, &key.id)?;
        self.forget_block(key)?;
        tx.commit()?;
        Ok(())
    }

    pub fn forget_block(&self, key: &Key) -> Result<()> {
        let args = [&key.source_id, &key.id];
        self.0.execute(
            "DELETE FROM block_seen WHERE source_id=? AND id=? AND coalesce(json_array_length(data,'$.kept'),0)=0",
            args,
        )?;
        self.0.execute(
            "UPDATE block_seen SET data=json_set(data,'$.status','detached') WHERE source_id=? AND id=?",
            args,
        )?;
        self.clear_hold(key)
    }

    pub fn block_record(&self, name: &str) -> Result<Option<String>> {
        Ok(self
            .0
            .query_row(
                "SELECT data FROM block_records WHERE name=?",
                [name],
                |row| row.get(0),
            )
            .optional()?)
    }

    pub fn save_block_record(&self, name: &str, data: &str) -> Result<()> {
        self.0.execute(
            "INSERT OR REPLACE INTO block_records VALUES(?,?)",
            [name, data],
        )?;
        Ok(())
    }

    pub fn remove_block_record(&self, name: &str) -> Result<()> {
        self.0
            .execute("DELETE FROM block_records WHERE name=?", [name])?;
        Ok(())
    }
}

fn numbers(v: &Value) -> bool {
    list(v, Value::is_number)
}

fn valid_calendar(c: &Value) -> bool {
    !text(c, "id").is_empty()
        && c["title"].is_string()
        && c["writable"].is_boolean()
        && [
            "primary",
            "canInvite",
            "canAddMeet",
            "canMove",
            "syncCollection",
        ]
        .iter()
        .all(|k| c.get(*k).is_none_or(Value::is_boolean))
        && c.get("color").is_none_or(Value::is_string)
        && c.get("person").is_none_or(|p| p["saved"].is_boolean())
        && c.get("defaultReminders").is_none_or(numbers)
}

fn invitees(v: &Value, room: bool) -> bool {
    v.as_array().is_some_and(|items| {
        items.iter().all(|i| {
            i["email"].is_string()
                && is_reply(&i["response"])
                && (!room || i["name"].is_string())
                && i.get("name").is_none_or(Value::is_string)
                && i.get("self").is_none_or(Value::is_boolean)
                && i.get("organizer").is_none_or(Value::is_boolean)
        })
    })
}

fn valid_event(e: &Value) -> bool {
    !text(e, "id").is_empty()
        && !text(e, "sourceId").is_empty()
        && ["title", "start", "end"].iter().all(|k| e[*k].is_string())
        && ["allDay", "busy", "recurring", "editable"]
            .iter()
            .all(|k| e[*k].is_boolean())
        && [
            "uid",
            "revision",
            "location",
            "description",
            "url",
            "videoUrl",
            "color",
        ]
        .iter()
        .all(|k| e.get(*k).is_none_or(Value::is_string))
        && ["deletable", "pending", "scheduling", "movable", "replyable"]
            .iter()
            .all(|k| e.get(*k).is_none_or(Value::is_boolean))
        && e.get("reminders").is_none_or(numbers)
        && e.get("deleteScope")
            .is_none_or(|v| matches!(v.as_str(), Some("this" | "all")))
        && e.get("kind")
            .is_none_or(|v| matches!(v.as_str(), Some("outOfOffice" | "focusTime")))
        && e.get("workingLocation")
            .is_none_or(|v| matches!(v.as_str(), Some("home" | "office" | "other")))
        && e.get("response").is_none_or(is_reply)
        && e.get("rooms").is_none_or(|rooms| invitees(rooms, true))
        && e.get("guests").is_none_or(|guests| invitees(guests, false))
        && e.get("tag").is_none_or(|v| {
            v.as_object()
                .is_some_and(|tag| tag.values().all(Value::is_string))
        })
}

#[cfg(test)]
fn rows(db: &Connection, sql: &str, args: impl Params) -> Result<Vec<Value>> {
    let mut statement = db.prepare_cached(sql)?;
    let records = statement.query_map(args, |r| r.get::<_, String>(0))?;
    records.map(|s| Ok(serde_json::from_str(&s?)?)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::Context;
    use serde_json::json;
    fn cached(id: &str) -> Value {
        json!({"sourceId":"a","id":id,"title":"One","allDay":true,"busy":true,"recurring":false,
            "start":"2026-03-04","end":"2026-03-05","editable":true,"revision":"1"})
    }

    #[test]
    fn every_statement_fits_the_schema() -> Result<()> {
        let db = Store::open(Path::new(":memory:"))?;
        let (code, _) = include_str!("store.rs").split_once("mod tests").unwrap();
        let sql = regex::Regex::new(r#""((?:SELECT|INSERT|UPDATE|DELETE) [^"]*)""#)?;
        let mut checked = 0;
        for found in sql.captures_iter(code) {
            db.0.prepare(&found[1])
                .with_context(|| found[1].to_owned())?;
            checked += 1;
        }
        assert!(checked > 0);
        Ok(())
    }

    #[test]
    fn opening_pre_migration_storage_preserves_settings_and_rejects_future_versions() -> Result<()>
    {
        let tmp = tempfile::tempdir()?;
        let path = tmp.path().join("events.db");
        Connection::open(&path)?.execute_batch(
            "CREATE TABLE settings(name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
            INSERT INTO settings VALUES('feedMinutes', '30');",
        )?;
        let db = Store::open(&path)?;
        assert_eq!(db.setting("feedMinutes")?.as_deref(), Some("30"));
        let migrations: String = db.0.query_row("SELECT group_concat(name, ',') FROM (SELECT name FROM effect_sql_migrations ORDER BY migration_id)", [], |row| row.get(0))?;
        assert_eq!(migrations, "tables,blocks,indexes,location_index");
        db.0.execute_batch(
            "INSERT INTO effect_sql_migrations (migration_id, name) VALUES (5,'future')",
        )?;
        drop(db);
        assert!(Store::open(&path).is_err());
        Ok(())
    }

    #[test]
    fn a_view_preserves_the_cursor_but_a_new_baseline_can_clear_it() -> Result<()> {
        let db = Store::open(Path::new(":memory:"))?;
        let full = || Snapshot::Reset { unreadable: &[] };
        let month = Range::parse("2026-03-01", "2026-04-01")?;
        let day = Range::parse("2026-03-04", "2026-03-05")?;
        let after = Range::parse("2026-04-01", "2026-04-03")?;
        let mut events = [cached("a"), cached("B")];
        assert!(db.write("a", month, &events, 1, Some("old"), full())?);
        db.0.execute_batch("CREATE TRIGGER no_rewrite BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'unchanged event'); END;")?;
        events.reverse();
        assert!(!db.write(
            "a",
            day,
            &events,
            2,
            None,
            Snapshot::Full { unreadable: &[] }
        )?);
        assert_eq!(db.cursor("a")?, Some((month, "old".to_owned())));
        assert_eq!(db.token("a", day)?, None);
        assert_eq!(db.oldest("a", month)?, Some(1));
        assert_eq!(db.oldest("a", day)?, Some(2));
        assert!(!db.partially_held("a", after)?);
        assert!(db.partially_held(
            "a",
            Range {
                start: day.start,
                end: after.end
            }
        )?);
        assert!(!db.write("a", month, &events, 3, None, full())?);
        assert_eq!(db.token("a", month)?, None);
        assert_eq!(db.oldest("a", month)?, Some(3));
        Ok(())
    }

    #[test]
    fn google_delta_rolls_back_unknown_tombstones_and_drops_moves_out_of_range() -> Result<()> {
        let db = Store::open(Path::new(":memory:"))?;
        let day = Range::parse("2026-03-04", "2026-03-05")?;
        let events = [cached("one"), cached("series/occurrence")];
        db.write(
            "a",
            day,
            &events,
            1,
            Some("old"),
            Snapshot::Reset { unreadable: &[] },
        )?;
        let ids = ["one".into(), "series".into()];
        assert_eq!(db.google_delta("a", day, &[], &ids, "bad")?, None);
        assert_eq!(db.events(&["a"], None)?, events);
        assert_eq!(db.token("a", day)?.as_deref(), Some("old"));
        assert_eq!(db.oldest("a", day)?, Some(1));
        assert_eq!(
            db.google_delta("a", day, &events, &[], "next")?,
            Some(false)
        );
        let mut moved = cached("one");
        moved["start"] = json!("2026-03-05");
        moved["end"] = json!("2026-03-06");
        assert_eq!(
            db.google_delta("a", day, &[moved], &[], "final")?,
            Some(true)
        );
        assert_eq!(db.events(&["a"], None)?, [cached("series/occurrence")]);
        assert_eq!(db.token("a", day)?.as_deref(), Some("final"));
        assert_eq!(db.oldest("a", day)?, Some(1));
        db.invalidate("a", true)?;
        assert_eq!(db.oldest("a", day)?, Some(0));
        db.invalidate("a", false)?;
        assert_eq!(db.oldest("a", day)?, None);
        assert_eq!(db.token("a", day)?.as_deref(), Some("final"));
        Ok(())
    }

    #[test]
    fn bad_cached_rows_do_not_hide_good_data_or_prevent_a_full_refetch() -> Result<()> {
        let db = Store::open(Path::new(":memory:"))?;
        let day = Range::parse("2026-03-04", "2026-03-05")?;
        db.write(
            "a",
            day,
            &[cached("good"), cached("bad")],
            1,
            Some("old"),
            Snapshot::Reset { unreadable: &[] },
        )?;
        db.0.execute_batch(
            r#"
            UPDATE events SET data=json_set(data,'$.title',7) WHERE id='bad';
            INSERT INTO calendars VALUES('a','[{"id":7}]');
            INSERT INTO settings VALUES('colors','{"one":7}');"#,
        )?;
        assert_eq!(db.events(&["a"], None)?, [cached("good")]);
        assert_eq!(db.token("a", day)?, None);
        assert_eq!(db.oldest("a", day)?, Some(0));
        assert!(db.calendars("a")?.is_empty());
        for table in ["events", "calendars"] {
            let count: i64 =
                db.0.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
                    row.get(0)
                })?;
            assert_eq!(count, i64::from(table == "events"));
        }
        assert_eq!(db.json_setting::<HashMap<String, String>>("colors")?, None);
        assert!(db.setting("colors")?.is_some());
        Ok(())
    }

    #[test]
    fn forgetting_icloud_clears_only_its_colors_and_snapshots_on_commit() -> Result<()> {
        let db = Store::open(Path::new(":memory:"))?;
        let names = [
            "icloud-colors:icloud:a",
            "icloud-snapshot:icloud:a/calendar",
            "icloud-colors:icloud:ab",
        ];
        for name in names {
            db.save_setting(name, "{}")?;
        }
        drop(db.begin_forget("icloud:a")?);
        for name in names {
            assert!(db.setting(name)?.is_some());
        }
        db.begin_forget("icloud:a")?.commit()?;
        assert_eq!(db.setting(names[0])?, None);
        assert_eq!(db.setting(names[1])?, None);
        assert_eq!(db.setting(names[2])?.as_deref(), Some("{}"));
        Ok(())
    }

    #[test]
    fn removing_an_original_withdraws_only_unsent_questions() -> Result<()> {
        let db = Store::open(Path::new(":memory:"))?;
        db.save_calendars(
            "google:a",
            &[json!({"id":"one","title":"One","writable":true})],
        )?;
        let cal = crate::blocks::hash("cal", "google:a/one");
        for state in ["held", "maybe-sent", "confirmed"] {
            let row = json!({"state":state,"tag":{"cal":cal}});
            db.0.execute(
                "INSERT INTO block_deletes VALUES('icloud:b/two',?,?)",
                params![state, row.to_string()],
            )?;
        }
        db.begin_forget("google:a")?.commit()?;
        let remaining = rows(&db.0, "SELECT data FROM block_deletes ORDER BY id", [])?;
        assert_eq!(remaining.len(), 2);
        assert_eq!(remaining[0]["state"], "confirmed");
        assert_eq!(remaining[1]["state"], "maybe-sent");
        Ok(())
    }

    #[test]
    fn forgetting_an_account_drops_its_unsent_edits_and_no_others() -> Result<()> {
        let db = Store::open(Path::new(":memory:"))?;
        db.enqueue(crate::queue::queued_create("google:a/one"))?;
        let other = db.enqueue(crate::queue::queued_create("google:ab/one"))?;
        db.begin_forget("google:a")?.commit()?;
        let left: Vec<_> = db.pending()?.iter().map(|row| row.key).collect();
        assert_eq!(left, [other.key]);
        Ok(())
    }

    #[test]
    fn coverage_preserves_edges_and_invalidates_changed_resources() -> Result<()> {
        let store = Store::open(Path::new(":memory:"))?;
        let range = Range::parse("2026-03-01", "2026-04-01")?;
        let inner = Range::parse("2026-03-04", "2026-03-06")?;
        let event = cached("one/2");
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
        assert!(store.events(&["a"], None)?.is_empty());
        Ok(())
    }

    #[test]
    fn confirmed_user_approved_deletes_do_not_count_toward_the_guard() -> Result<()> {
        let db = Store::open(Path::new(":memory:"))?;
        db.0.execute_batch(r#"INSERT INTO block_deletes VALUES('google:a/b','block','{"state":"maybe-sent","approved":true,"at":123}');"#)?;
        db.confirm_block_delete(&Key::from(&json!({"sourceId":"google:a/b","id":"block"}))?)?;
        let remaining: i64 =
            db.0.query_row("SELECT count(*) FROM block_deletes", [], |r| r.get(0))?;
        assert_eq!(remaining, 0);
        Ok(())
    }

    #[test]
    fn confirmation_clears_the_cached_tag_but_preserves_keep_and_the_guard_time() -> Result<()> {
        let db = Store::open(Path::new(":memory:"))?;
        let event = json!({"sourceId":"google:a/b","id":"block","start":"2026-03-04","end":"2026-03-05","tag":{"kind":"block"}});
        let key = Key::from(&event)?;
        db.insert(&event)?;
        db.0.execute_batch(r#"
            INSERT INTO block_seen VALUES('google:a/b','block','{"status":"managed","kept":["prior"]}');
            INSERT INTO block_deletes VALUES('google:a/b','block','{"state":"maybe-sent","at":123}');
        "#)?;
        db.confirm_block_delete(&key)?;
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
