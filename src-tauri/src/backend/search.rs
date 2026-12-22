use super::*;
use rusqlite::params;

fn matches(query: &str, value: &str) -> bool {
    let value = value.to_lowercase();
    query.split_whitespace().all(|word| {
        if value.contains(word) {
            return true;
        }
        let mut chars: Vec<_> = word.chars().collect();
        if chars.len() < 4 {
            return false;
        }
        for i in 1..chars.len() {
            chars.swap(i - 1, i);
            if value.contains(&chars.iter().collect::<String>()) {
                return true;
            }
            chars.swap(i - 1, i);
        }
        false
    })
}

impl Backend {
    pub(super) async fn refresh_contacts(&self) -> Result<()> {
        let due = {
            let db = self.db();
            let mut query = db.0.prepare(
                "SELECT account_id, fetched_at FROM contact_access WHERE fetched_at <= ?",
            )?;
            let rows = query.query_map([now() - 86_400_000], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        for (id, fetched) in due {
            match self.google.contacts(&id).await {
                Ok(contacts) => {
                    // Revoking access or reconnecting during the fetch supersedes this result.
                    let db = self.db();
                    if db.0.query_row(
                        "SELECT EXISTS(SELECT 1 FROM contact_access WHERE account_id=? AND fetched_at=?)",
                        params![id, fetched], |row| row.get::<_, bool>(0),
                    )? {
                        Self::save_contacts(&db, &id, Some(contacts))?;
                    }
                }
                Err(error) => self.problem(&error.to_string()),
            }
        }
        Ok(())
    }

    pub(super) fn save_contacts(
        db: &Store,
        id: &str,
        contacts: Option<HashMap<String, String>>,
    ) -> Result<()> {
        let tx = db.0.unchecked_transaction()?;
        tx.execute("DELETE FROM contacts WHERE account_id=?", [id])?;
        tx.execute("DELETE FROM contact_access WHERE account_id=?", [id])?;
        if let Some(list) = contacts {
            for (email, name) in list {
                tx.execute("INSERT INTO contacts VALUES(?,?,?)", [id, &email, &name])?;
            }
            tx.execute("INSERT INTO contact_access VALUES(?,?)", params![id, now()])?;
        }
        tx.commit()?;
        Ok(())
    }

    pub(super) fn save_people(&self) -> Result<()> {
        let mut saved: Vec<_> = self
            .people
            .lock()
            .unwrap()
            .iter()
            .filter(|p| p["saved"] == true)
            .cloned()
            .collect();
        for p in &mut saved {
            if let Some(row) = p.as_object_mut() {
                row.remove("saved");
            }
        }
        self.db()
            .save_setting("people", &serde_json::to_string(&saved)?)
    }

    pub(super) async fn person(&self, name: &str, value: &str, saved: bool) -> Result<()> {
        let _lock = self.sync.lock().await;
        if name == "lookUpPerson" {
            let email = value.trim().to_lowercase();
            ensure!(
                email
                    .split_once('@')
                    .is_some_and(|(a, b)| !a.is_empty() && !b.is_empty() && !b.contains('@'))
                    && !email.contains(char::is_whitespace),
                "Not a mail address."
            );
            let mut found = false;
            for account in self
                .profile
                .accounts()?
                .into_iter()
                .filter(|a| a.provider == "google")
            {
                let busy = self
                    .google
                    .busy(&account.id, &[&email], commands::today()?)
                    .await?;
                if !busy[&email].is_object() || !items(&busy[&email]["errors"]).is_empty() {
                    continue;
                }
                let mut people = self.people.lock().unwrap();
                if !people.iter().any(|p| p["email"] == email) {
                    people.push(json!({"accountId":account.id,"email":email,"saved":saved}));
                }
                found = true;
                break;
            }
            ensure!(found, "There is no calendar for {email}.");
        } else {
            let mut people = self.people.lock().unwrap();
            let index = people
                .iter()
                .position(|p| format!("{}/{}", text(p, "accountId"), text(p, "email")) == value)
                .context("Unknown person")?;
            if name == "savePerson" {
                people[index]["saved"] = json!(true)
            } else {
                people.remove(index);
                let db = self.db();
                db.0.execute("DELETE FROM events WHERE source_id=?", [value])?;
                db.invalidate(value)?;
            }
        }
        self.save_people()?;
        self.notify("accounts:changed", Value::Null);
        self.changed();
        Ok(())
    }

    fn contacts(&self, query: &str) -> Result<Vec<Value>> {
        let db = self.db();
        let mut statement = db.0.prepare(
            "SELECT email,max(name) FROM contacts GROUP BY email ORDER BY max(name),email",
        )?;
        let mut rows = statement.query([])?;
        let mut found = vec![];
        while let Some(row) = rows.next()? {
            let email: String = row.get(0)?;
            let name: String = row.get(1)?;
            if email.ends_with("@resource.calendar.google.com")
                || !matches(query, &format!("{name} {email}"))
            {
                continue;
            }
            let mut value = json!({"email":email});
            if !name.is_empty() {
                value["name"] = json!(name)
            }
            found.push(value);
            if found.len() == 50 {
                break;
            }
        }
        Ok(found)
    }

    pub(super) async fn search(&self, name: &str, args: &Value) -> Result<Value> {
        let query = args[if name == "searchRooms" { 1 } else { 0 }]
            .as_str()
            .context("Expected a query")?
            .trim()
            .to_lowercase();
        if query.is_empty() {
            return Ok(json!([]));
        }
        let mut result = match name {
            "searchEvents" => {
                let mut found = self.held(None).await?;
                found.retain(|e| {
                    let details = format!(
                        "{} {} {} {}",
                        text(e, "title"),
                        text(e, "location"),
                        text(e, "description"),
                        items(&e["guests"])
                            .iter()
                            .map(|g| format!("{} {}", text(g, "name"), text(g, "email")))
                            .collect::<Vec<_>>()
                            .join(" ")
                    );
                    matches(&query, &details)
                });
                let now = now();
                found.sort_by_cached_key(|e| {
                    let past = time(text(e, "end")).unwrap_or_default() <= now;
                    let at = time(text(e, "start")).unwrap_or_default();
                    (
                        !text(e, "title").to_lowercase().contains(&query),
                        past,
                        if past { -at } else { at },
                    )
                });
                found.truncate(20);
                return Ok(Value::Array(found));
            }
            "searchPlaces" => {
                let mut found = {
                    let db = self.db();
                    let mut q=db.0.prepare("SELECT trim(json_extract(data,'$.location')) AS place FROM events WHERE json_extract(data,'$.location') IS NOT NULL AND place NOT LIKE 'http%' AND instr(lower(place),?1)>0 GROUP BY place ORDER BY instr(lower(place),?1)=1 DESC,count(*) DESC LIMIT 8")?;
                    let rows = q.query_map([&query], |row| {
                        Ok(json!({"name":row.get::<_,String>(0)?,"from":"past"}))
                    })?;
                    rows.collect::<rusqlite::Result<Vec<Value>>>()?
                };
                if !self.testing && args[1] == true && query.chars().count() >= 3 {
                    if let Ok(places) = self.ask("places", json!(query)).await {
                        for place in items(&places) {
                            if !found.iter().any(|p| {
                                p["name"] == place["title"] && p["address"] == place["subtitle"]
                            }) {
                                found.push(json!({"name":place["title"],"address":place["subtitle"],"from":"maps"}))
                            }
                        }
                    }
                }
                found
            }
            "searchRooms" => {
                let (account, _) = args[0]
                    .as_str()
                    .and_then(|s| s.split_once('/'))
                    .context("Missing account")?;
                let range = Range::parse(
                    args[2].as_str().unwrap_or_default(),
                    args[3].as_str().unwrap_or_default(),
                )?;
                let mut known = self.google.rooms(account).await.unwrap_or_default();
                if known.is_empty() {
                    known = self
                        .db()
                        .calendars(account)?
                        .iter()
                        .filter(|c| text(c, "id").ends_with("@resource.calendar.google.com"))
                        .map(|c| json!({"email":c["id"],"name":c["title"]}))
                        .collect();
                }
                let mut rooms: Vec<_> = known
                    .into_iter()
                    .filter(|r| matches(&query, text(r, "name")))
                    .take(8)
                    .collect();
                let ids: Vec<_> = rooms.iter().map(|r| text(r, "email")).collect();
                if !ids.is_empty() {
                    let availability = self
                        .google
                        .busy(account, &ids, range)
                        .await
                        .unwrap_or_default();
                    for room in &mut rooms {
                        let slot = &availability[text(room, "email")];
                        if slot.is_object() && items(&slot["errors"]).is_empty() {
                            room["free"] = json!(items(&slot["busy"]).is_empty())
                        }
                    }
                }
                rooms
            }
            "searchPeople" => {
                let mut contacts = self.contacts(&query)?;
                let ids: Vec<_> = contacts.iter().map(|c| text(c, "email")).collect();
                let mut visible = HashSet::new();
                if !ids.is_empty() {
                    for a in self
                        .profile
                        .accounts()?
                        .into_iter()
                        .filter(|a| a.provider == "google")
                    {
                        let free = self.google.busy(&a.id, &ids, commands::today()?).await?;
                        for &id in &ids {
                            if free[id].is_object() && items(&free[id]["errors"]).is_empty() {
                                visible.insert(id.to_owned());
                            }
                        }
                    }
                }
                contacts.retain(|c| visible.contains(text(c, "email")));
                contacts
            }
            _ => {
                let mut contacts = self.contacts(&query)?;
                if contacts.len() < 8 {
                    if let Ok(local) = self.mac.contacts(&query, 8).await {
                        for person in items(&local) {
                            if !contacts.iter().any(|c| c["email"] == person["email"]) {
                                contacts.push(person.clone())
                            }
                        }
                    }
                }
                contacts
            }
        };
        result.truncate(8);
        Ok(Value::Array(result))
    }
}
