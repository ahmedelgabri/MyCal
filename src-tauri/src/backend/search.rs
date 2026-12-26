use super::*;
use icu_normalizer::DecomposingNormalizer;
use regex::Regex;
use rusqlite::params;
use std::{sync::LazyLock, time::Instant};

const MAX_SUGGESTIONS: usize = 8;
const PEOPLE_ASKED: usize = 50;
const INDEX_AGE: Duration = Duration::from_secs(30);
const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 24 * HOUR_MS;

// Like shared/search.ts: exact and prefix matches outrank words anywhere in the
// title, then details, then a typo or an abbreviation within a single word.
fn fold(text: &str) -> String {
    if text.is_ascii() {
        return text.to_ascii_lowercase();
    }
    static MARKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\p{M}+").unwrap());
    let lower = text.to_lowercase();
    let decomposed = DecomposingNormalizer::new_nfd().normalize(&lower);
    MARKS.replace_all(&decomposed, "").into_owned()
}

fn close_prefix(word: &str, typed: &str) -> bool {
    let mut word = word.chars();
    let mut typed = typed.chars();
    while let Some(letter) = typed.next() {
        let Some(actual) = word.next() else {
            return typed.as_str().is_empty();
        };
        if actual == letter {
            continue;
        }
        let rest = typed.as_str();
        // One changed, extra, missing or transposed letter.
        return word.as_str().starts_with(rest)
            || (rest.starts_with(actual) && word.as_str().starts_with(&rest[actual.len_utf8()..]))
            || (word.next() == Some(letter)
                && (word.as_str().starts_with(rest)
                    || (typed.next() == Some(actual)
                        && word.as_str().starts_with(typed.as_str()))));
    }
    true
}

fn abbreviated(word: &str, typed: &str) -> bool {
    let mut letters = word.chars();
    let mut query = typed.chars();
    letters.next() == query.next() && query.all(|letter| letters.any(|c| c == letter))
}

struct SearchText {
    name: String,
    extra: String,
}

impl SearchText {
    fn rank(&self, typed: &str) -> Option<u8> {
        if self.name == typed {
            return Some(0);
        }
        if self.name.starts_with(typed) {
            return Some(1);
        }
        let mut rank = 2;
        for word in typed.split_whitespace() {
            if self.name.contains(word) {
                continue;
            }
            if self.extra.contains(word) {
                rank = rank.max(3);
                continue;
            }
            if word.encode_utf16().take(4).count() < 4 {
                return None;
            }
            static PART: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{L}\p{N}]+").unwrap());
            if ![&self.name, &self.extra].into_iter().any(|field| {
                PART.find_iter(field).any(|part| {
                    close_prefix(part.as_str(), word) || abbreviated(part.as_str(), word)
                })
            }) {
                return None;
            }
            rank = 4;
        }
        Some(rank)
    }
}

struct SearchEvent {
    event: Value,
    fields: SearchText,
    start: i64,
    end: i64,
}

impl SearchEvent {
    fn new(event: Value) -> Self {
        let mut details = format!(
            "{} {}",
            text(&event, "location"),
            text(&event, "description")
        );
        for guest in items(&event["guests"]) {
            details.push(' ');
            details.push_str(text(guest, "name"));
            details.push(' ');
            details.push_str(text(guest, "email"));
        }
        Self {
            start: time(text(&event, "start")).unwrap_or_default(),
            end: time(text(&event, "end")).unwrap_or_default(),
            fields: SearchText {
                name: fold(text(&event, "title")),
                extra: fold(&details),
            },
            event,
        }
    }
}

fn matching_events(events: &[SearchEvent], typed: &str, now: i64) -> Vec<Value> {
    let query = fold(typed);
    let mut matches: Vec<_> = events
        .iter()
        .filter_map(|e| {
            let rank = e.fields.rank(&query)?;
            let past = e.end <= now;
            Some((
                (rank, past, if past { -e.start } else { e.start }),
                &e.event,
            ))
        })
        .collect();
    matches.sort_by_key(|(key, _)| *key);
    matches
        .into_iter()
        .take(20)
        .map(|(_, event)| event.clone())
        .collect()
}

struct EventIndex {
    at: Instant,
    entries: Vec<SearchEvent>,
}

struct RoomList {
    at: Instant,
    // None means no directory access. An empty directory is authoritative.
    rooms: Option<Vec<Value>>,
}

#[derive(Default)]
struct AccountSearch {
    rooms: AsyncMutex<HashMap<String, RoomList>>,
    seeable: AsyncMutex<HashMap<String, bool>>,
}

// Replace the slot on invalidation: a slow read may finish but cannot refill
// the new cache. Concurrent keystrokes share a single read of each snapshot.
#[derive(Default)]
pub(super) struct SearchCache {
    events: Mutex<Arc<AsyncMutex<Option<EventIndex>>>>,
    accounts: Mutex<Arc<AccountSearch>>,
}

impl SearchCache {
    pub(super) fn invalidate_events(&self) {
        *self.events.lock().unwrap() = Arc::default();
    }

    pub(super) fn invalidate_accounts(&self) {
        *self.accounts.lock().unwrap() = Arc::default();
    }
}

pub(super) fn load_people(db: &Store) -> Result<Vec<Value>> {
    // Decode the entire saved array before making any entry a calendar. A
    // malformed setting is not a reason to crash or discard other settings.
    #[derive(serde::Deserialize, serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    struct SavedPerson {
        account_id: String,
        email: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        color: Option<String>,
    }
    let saved = db
        .json_setting::<Vec<SavedPerson>>("people")?
        .unwrap_or_default();
    saved
        .into_iter()
        .map(|person| {
            let mut row = serde_json::to_value(person)?;
            row["saved"] = json!(true);
            Ok(row)
        })
        .collect()
}

fn saved_people(people: &[Value]) -> Result<String> {
    let mut saved: Vec<_> = people
        .iter()
        .filter(|p| p["saved"] == true)
        .cloned()
        .collect();
    for person in &mut saved {
        if let Some(row) = person.as_object_mut() {
            row.remove("saved");
        }
    }
    Ok(serde_json::to_string(&saved)?)
}

fn store_people(db: &Store, people: &[Value], removed: Option<&str>) -> Result<()> {
    let tx = db.0.unchecked_transaction()?;
    db.save_setting("people", &saved_people(people)?)?;
    if let Some(source) = removed {
        for table in ["events", "sync_tokens", "held"] {
            tx.execute(&format!("DELETE FROM {table} WHERE source_id=?"), [source])?;
        }
    }
    tx.commit()?;
    Ok(())
}

fn availability(answer: &Value, id: &str) -> Option<bool> {
    let slot = &answer[id];
    (slot.is_object() && items(&slot["errors"]).is_empty()).then(|| items(&slot["busy"]).is_empty())
}

fn refused(error: &anyhow::Error) -> bool {
    matches!(network::status(error), Some(403 | 404))
}

fn contact(row: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    let email: String = row.get(0)?;
    let name: String = row.get(1)?;
    Ok(if name.is_empty() {
        json!({"email":email})
    } else {
        json!({"email":email,"name":name})
    })
}

// instr(lower(...)) gives SQLite's ASCII case-insensitive substring match
// without interpreting user-entered %, _ or backslash as LIKE syntax.
fn contacts(db: &Store, query: &str) -> Result<Vec<Value>> {
    let mut statement = db.0.prepare(
        "SELECT email, MAX(name) FROM contacts
         WHERE instr(lower(email),lower(?1)) OR instr(lower(name),lower(?1))
         GROUP BY email
         ORDER BY (instr(lower(MAX(name)),lower(?1))=1 OR instr(lower(email),lower(?1))=1) DESC,
                  MAX(name)='', MAX(name), email LIMIT ?2",
    )?;
    let rows = statement.query_map(params![query, MAX_SUGGESTIONS as i64], contact)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn matching_people(db: &Store, typed: &str) -> Result<Vec<Value>> {
    let query = fold(typed);
    let mut statement = db.0.prepare(
        "SELECT email, MAX(name) FROM contacts GROUP BY email ORDER BY MAX(name), email",
    )?;
    let mut found = vec![];
    for row in statement.query_map([], contact)? {
        let person = row?;
        let email = text(&person, "email");
        let fields = SearchText {
            name: fold(person["name"].as_str().unwrap_or(email)),
            extra: fold(email),
        };
        if let Some(rank) = fields.rank(&query) {
            found.push((rank, person));
        }
    }
    found.sort_by_key(|(rank, _)| *rank);
    Ok(found
        .into_iter()
        .take(PEOPLE_ASKED)
        .map(|(_, p)| p)
        .collect())
}

fn past_places(db: &Store, query: &str) -> Result<Vec<Value>> {
    let mut statement = db.0.prepare(
        "SELECT trim(json_extract(data,'$.location')) AS place FROM events
         WHERE json_extract(data,'$.location') IS NOT NULL AND place != '' AND place NOT LIKE 'http%'
               AND instr(lower(place),lower(?1))
         GROUP BY place ORDER BY instr(lower(place),lower(?1))=1 DESC, COUNT(*) DESC, place LIMIT ?2",
    )?;
    let rows = statement.query_map(params![query, MAX_SUGGESTIONS as i64], |row| {
        Ok(json!({"name":row.get::<_,String>(0)?,"from":"past"}))
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn add_map_places(found: &mut Vec<Value>, places: &Value) {
    let mut seen = HashSet::new();
    for place in items(places) {
        let (Some(name), Some(address)) = (place["title"].as_str(), place["subtitle"].as_str())
        else {
            continue;
        };
        if seen.insert((name, address)) {
            let mut item = json!({"name":name,"from":"maps"});
            if !address.is_empty() {
                item["address"] = json!(address);
            }
            found.push(item);
        }
    }
}

impl Backend {
    pub(super) async fn refresh_contacts(&self) -> Result<()> {
        let due = {
            let db = self.db();
            let mut query = db.0.prepare(
                "SELECT account_id, fetched_at FROM contact_access WHERE fetched_at <= ?",
            )?;
            let rows = query.query_map([now() - DAY_MS], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
            })?;
            rows.collect::<rusqlite::Result<HashMap<_, _>>>()?
        };
        if due.is_empty() {
            return Ok(());
        }
        for account in self.google_accounts()? {
            let id = &account.id;
            let Some(fetched) = due.get(id) else { continue };
            let result = async {
                let contacts = self.google.contacts(id).await?;
                // Revoking access or reconnecting during the fetch supersedes this result.
                let db = self.db();
                if db.exists(
                    "contact_access WHERE account_id=? AND fetched_at=?",
                    params![id, fetched],
                )? {
                    Self::save_contacts(&db, id, Some(contacts))?;
                }
                Ok::<_, anyhow::Error>(())
            }
            .await;
            if let Err(error) = result {
                self.problem(&error.to_string());
            }
        }
        Ok(())
    }

    pub(super) fn retry_contacts(db: &Store, id: &str) -> Result<()> {
        Self::replace_contacts(db, id, Some(HashMap::new()), 0)
    }

    pub(super) fn save_contacts(
        db: &Store,
        id: &str,
        contacts: Option<HashMap<String, String>>,
    ) -> Result<()> {
        Self::replace_contacts(db, id, contacts, now())
    }

    fn replace_contacts(
        db: &Store,
        id: &str,
        contacts: Option<HashMap<String, String>>,
        at: i64,
    ) -> Result<()> {
        let tx = db.0.unchecked_transaction()?;
        tx.execute("DELETE FROM contacts WHERE account_id=?", [id])?;
        tx.execute("DELETE FROM contact_access WHERE account_id=?", [id])?;
        if let Some(list) = contacts {
            let mut insert = tx.prepare("INSERT INTO contacts VALUES(?,?,?)")?;
            for (email, name) in list {
                insert.execute([id, &email, &name])?;
            }
            tx.execute("INSERT INTO contact_access VALUES(?,?)", params![id, at])?;
        }
        tx.commit()?;
        Ok(())
    }

    pub(super) fn save_people(&self) -> Result<()> {
        let saved = saved_people(&self.people.lock().unwrap())?;
        self.db().save_setting("people", &saved)
    }

    // Called with the sync lock held; a first lookup may precede the sidebar's list.
    async fn google_sources(&self, account: &str) -> Result<Vec<Value>> {
        let known = self
            .db()
            .exists("calendars WHERE account_id=?", [account])?;
        if !known {
            let calendars = self.google.calendars(account).await?;
            self.db().save_calendars(account, &calendars)?;
        }
        self.sources(account)
    }

    fn google_accounts(&self) -> Result<Vec<Account>> {
        let mut accounts = self.profile.accounts()?;
        accounts.retain(|a| a.provider == "google");
        Ok(accounts)
    }

    async fn person_account(&self, email: &str) -> Result<String> {
        let accounts = self.google_accounts()?;
        ensure!(
            !accounts.iter().any(|a| a.email.to_lowercase() == email),
            invalid(format!("{email} is one of your own calendars."))
        );
        let start = now();
        let range = Range {
            start,
            end: start + DAY_MS,
        };
        for account in accounts {
            let id = account.id;
            let source = format!("{id}/{email}");
            ensure!(
                !self
                    .google_sources(&id)
                    .await?
                    .iter()
                    .any(|c| c["id"] == source),
                invalid(format!("{email} is one of your own calendars."))
            );
            // A shared calendar can be readable even if free/busy is unavailable.
            // Like fetch_google, try free/busy only after an explicit refusal.
            match self.google.events(&id, email, range, None).await {
                Ok(page) => {
                    for raw in page.rows {
                        google::normalize(
                            &raw,
                            &source,
                            false,
                            page.reminders.as_ref().unwrap_or(&Value::Null),
                        )?;
                    }
                    return Ok(id);
                }
                Err(error) if refused(&error) => (),
                Err(error) => return Err(error),
            }
            match self.google.busy(&id, &[email], range).await {
                Ok(answer) if availability(&answer, email).is_some() => return Ok(id),
                Ok(_) => (),
                Err(error) if refused(&error) => (),
                Err(error) => return Err(error),
            }
        }
        Err(invalid(format!("MyCal found no calendar for {email}. It does not exist, or none of your accounts may see when that person is busy.")))
    }

    pub(super) async fn person(&self, name: &str, value: &str, saved: bool) -> Result<()> {
        let _lock = self.sync.lock().await;
        let mut people = self.people.lock().unwrap().clone();
        if name == "lookUpPerson" {
            let address = value.trim();
            let email = address.to_lowercase();
            ensure!(
                email
                    .split_once('@')
                    .is_some_and(|(a, b)| !a.is_empty() && !b.is_empty() && !b.contains('@'))
                    && !email.contains(char::is_whitespace),
                invalid(format!("\"{address}\" is not a mail address."))
            );
            if let Some(person) = people.iter_mut().find(|p| p["email"] == email) {
                if saved {
                    person["saved"] = json!(true);
                }
            } else {
                let account = self.person_account(&email).await?;
                people.push(json!({"accountId":account,"email":email,"saved":saved}));
            }
        } else {
            let Some(index) = people
                .iter()
                .position(|p| format!("{}/{}", text(p, "accountId"), text(p, "email")) == value)
            else {
                // A stale request is a no-op, never permission to erase another source.
                return Ok(());
            };
            if name == "savePerson" {
                people[index]["saved"] = json!(true);
            } else {
                people.remove(index);
            }
        }
        // An in-flight read must not repopulate the removed person's cache.
        let _access = if name == "removePerson" {
            Some(self.account_gate(value).write_owned().await)
        } else {
            None
        };
        store_people(
            &self.db(),
            &people,
            (name == "removePerson").then_some(value),
        )?;
        *self.people.lock().unwrap() = people;
        self.notify("accounts:changed", Value::Null);
        self.changed();
        Ok(())
    }

    async fn search_people(&self, query: &str) -> Result<Vec<Value>> {
        let cache = self.search_cache.accounts.lock().unwrap().clone();
        let mut seeable = cache.seeable.lock().await;
        // Only account contacts: addresses found on this Mac never leave it.
        let mut found = matching_people(&self.db(), query)?;
        let accounts = self.google_accounts()?;
        let own: HashSet<_> = accounts.iter().map(|a| a.email.to_lowercase()).collect();
        let mut asked = HashSet::new();
        let mut unknown = vec![];
        found.retain(|p| {
            let email = text(p, "email").to_lowercase();
            if own.contains(&email) || !asked.insert(email.clone()) {
                return false;
            }
            if !seeable.contains_key(&email) {
                unknown.push(email);
            }
            true
        });
        let start = now();
        let span = Range {
            start,
            end: start + HOUR_MS,
        };
        let mut answered = true;
        for account in accounts {
            if unknown.is_empty() {
                break;
            }
            let ids: Vec<_> = unknown.iter().map(String::as_str).collect();
            let Ok(answer) = self.google.busy(&account.id, &ids, span).await else {
                answered = false;
                continue;
            };
            unknown.retain(|id| {
                if availability(&answer, id).is_some() {
                    seeable.insert(id.clone(), true);
                    return false;
                }
                true
            });
        }
        // Offline is not a negative answer. Retry unanswered addresses next time.
        if answered {
            seeable.extend(unknown.into_iter().map(|id| (id, false)));
        }
        found.retain(|p| seeable.get(&text(p, "email").to_lowercase()) == Some(&true));
        Ok(found)
    }

    async fn search_rooms(&self, source: &str, query: &str, span: Range) -> Result<Vec<Value>> {
        let (account, _) = source
            .split_once('/')
            .context("Invalid calendar source ID.")?;
        let cache = self.search_cache.accounts.lock().unwrap().clone();
        let calendars = {
            let _guard = self.sync.lock().await;
            ensure!(
                self.profile
                    .account(account)?
                    .is_some_and(|a| a.provider == "google"),
                "Unknown account: {account}"
            );
            let calendars = self.google_sources(account).await?;
            ensure!(
                calendars.iter().any(|c| c["id"] == source),
                "This calendar is no longer in the account. Reload and try again."
            );
            calendars
        };
        let mut lists = cache.rooms.lock().await;
        if lists
            .get(account)
            .is_none_or(|list| list.at.elapsed() >= Duration::from_secs(3600))
        {
            let rooms = self.google.rooms(account).await.ok();
            lists.insert(
                account.into(),
                RoomList {
                    rooms,
                    at: Instant::now(),
                },
            );
        }
        let fallback;
        let known = match &lists[account].rooms {
            Some(rooms) => rooms,
            None => {
                fallback = calendars
                    .iter()
                    .filter_map(|cal| {
                        let (_, email) = text(cal, "id").split_once('/')?;
                        email
                            .ends_with("@resource.calendar.google.com")
                            .then(|| json!({"email":email,"name":cal["title"]}))
                    })
                    .collect();
                &fallback
            }
        };
        let typed = query.to_lowercase();
        let mut rooms: Vec<_> = known
            .iter()
            .filter(|room| text(room, "name").to_lowercase().contains(&typed))
            .take(MAX_SUGGESTIONS)
            .cloned()
            .collect();
        drop(lists);
        if !rooms.is_empty() {
            let ids: Vec<_> = rooms.iter().map(|r| text(r, "email")).collect();
            if let Ok(answer) = self.google.busy(account, &ids, span).await {
                for room in &mut rooms {
                    if let Some(free) = availability(&answer, text(room, "email")) {
                        room["free"] = json!(free);
                    }
                }
            }
        }
        Ok(rooms)
    }

    async fn search_events(&self, query: &str) -> Result<Vec<Value>> {
        let slot = self.search_cache.events.lock().unwrap().clone();
        let mut cached = slot.lock().await;
        if cached
            .as_ref()
            .is_none_or(|index| index.at.elapsed() >= INDEX_AGE)
        {
            let events = self.held(None).await?;
            let entries =
                tokio::task::spawn_blocking(|| events.into_iter().map(SearchEvent::new).collect())
                    .await?;
            let at = Instant::now();
            *cached = Some(EventIndex { at, entries });
            // The index holds every event, so it must not wait in memory for a next search.
            let slot = Arc::downgrade(&slot);
            tokio::spawn(async move {
                sleep(INDEX_AGE).await;
                if let Some(slot) = slot.upgrade() {
                    slot.lock().await.take_if(|index| index.at == at);
                }
            });
        }
        Ok(matching_events(
            &cached.as_ref().unwrap().entries,
            query,
            now(),
        ))
    }

    pub(super) async fn search(self: &Arc<Self>, name: &str, args: &Value) -> Result<Value> {
        let string = |i: usize| args[i].as_str().context("Expected text");
        if name == "searchRooms" {
            let source = string(0)?;
            let query = string(1)?.trim();
            let (start, end) = (string(2)?, string(3)?);
            if !source.starts_with("google:") {
                return Ok(json!([]));
            }
            return Ok(Value::Array(
                self.search_rooms(source, query, Range::parse(start, end)?)
                    .await?,
            ));
        }
        let query = string(0)?.trim();
        if query.is_empty() {
            return Ok(json!([]));
        }
        let mut result = match name {
            "searchEvents" => return Ok(Value::Array(self.search_events(query).await?)),
            "searchPeople" => self.search_people(query).await?,
            "searchPlaces" => {
                let mut found = past_places(&self.db(), query)?;
                if args[1] == true
                    && query.encode_utf16().take(3).count() >= 3
                    && found.len() < MAX_SUGGESTIONS
                {
                    let places = if self.testing {
                        self.mac.read(&["places", query]).await
                    } else {
                        self.ask("places", json!(query)).await
                    };
                    if let Ok(places) = places {
                        add_map_places(&mut found, &places);
                    }
                }
                found
            }
            "searchContacts" => {
                let mut found = contacts(&self.db(), query)?;
                // Only the welcome asks for Contacts, and a copied profile skips it. macOS shows its question
                // once at most, and the accounts' suggestions do not wait for the answer.
                if !self.asked_contacts.swap(true, Ordering::SeqCst) {
                    let this = self.clone();
                    tokio::spawn(async move {
                        if let Err(error) = this.mac.read(&["contacts-request"]).await {
                            this.problem(&error.to_string());
                        }
                    });
                }
                if found.len() < MAX_SUGGESTIONS {
                    if let Ok(local) = self.mac.contacts(query, MAX_SUGGESTIONS).await {
                        for person in items(&local) {
                            if !text(person, "email").is_empty()
                                && !found.iter().any(|c| c["email"] == person["email"])
                            {
                                found.push(person.clone());
                            }
                        }
                    }
                }
                found
            }
            _ => anyhow::bail!("Unknown search"),
        };
        result.truncate(MAX_SUGGESTIONS);
        Ok(Value::Array(result))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn memory() -> Result<Store> {
        Store::open(std::path::Path::new(":memory:"))
    }

    #[test]
    fn folds_marks_and_matches_each_word_by_rank() {
        let fields = SearchText {
            name: fold("Márion West"),
            extra: fold("Zürich station"),
        };
        assert_eq!(fields.rank("marion west"), Some(0));
        assert_eq!(fields.rank("mar"), Some(1));
        assert_eq!(fields.rank("west mar"), Some(2));
        assert_eq!(fields.rank("west zurich"), Some(3));
        for query in [
            "maroin",
            "maron",
            "maerion",
            "maryon",
            "mrion",
            "mrio",
            "statn west",
        ] {
            assert_eq!(fields.rank(query), Some(4), "{query}");
        }
        for query in ["mar xyz", "mra", "mwet", "marion downstairs"] {
            assert_eq!(fields.rank(query), None, "{query}");
        }
    }

    #[test]
    fn exact_titles_beat_prefixes_then_details_with_time_as_a_tiebreaker() -> Result<()> {
        let make = |id: &str, title: &str, day: u8| {
            SearchEvent::new(
                json!({"id":id,"title":title,"start":format!("2030-01-{day:02}"),
              "end":format!("2030-01-{:02}",day+1),"guests":[{"name":"Ada", "email":"team@example.test"}]}),
            )
        };
        let events = [
            make("details", "Other", 8),
            make("past", "Team", 2),
            make("future", "Team", 10),
            make("prefix", "Team meeting", 7),
            make("ongoing", "Team", 6),
            make("recent", "Team", 5),
        ];
        let now = time("2030-01-06")?;
        let found = matching_events(&events, "TEAM", now);
        assert_eq!(
            found.iter().map(|e| text(e, "id")).collect::<Vec<_>>(),
            ["ongoing", "future", "recent", "past", "prefix", "details"]
        );
        assert_eq!(matching_events(&events, "meeting ada", now).len(), 1);
        Ok(())
    }

    #[test]
    fn guest_substrings_and_ranked_people_have_different_limits_and_matching() -> Result<()> {
        let db = memory()?;
        let mut list: HashMap<_, _> = (0..60)
            .map(|i| (format!("g{i}@example.test"), format!("A{i} Marion")))
            .collect();
        list.insert("winner@example.test".into(), "Marion".into());
        list.insert("literal@example.test".into(), "100%_".into());
        Backend::save_contacts(&db, "a", Some(list))?;
        let guest = contacts(&db, "MARION")?;
        assert_eq!(guest.len(), 8);
        assert_eq!(guest[0]["email"], "winner@example.test");
        assert_eq!(contacts(&db, "%_")?.len(), 1);
        assert!(contacts(&db, "maroin")?.is_empty());
        let people = matching_people(&db, "marion")?;
        assert_eq!(people.len(), 50);
        assert_eq!(people[0]["name"], "Marion");
        assert_eq!(matching_people(&db, "maroin")?.len(), 50);
        Backend::retry_contacts(&db, "a")?;
        assert!(matching_people(&db, "marion")?.is_empty());
        let fetched: i64 =
            db.0.query_row("SELECT fetched_at FROM contact_access", [], |r| r.get(0))?;
        assert_eq!(fetched, 0);
        Backend::save_contacts(&db, "a", None)?;
        assert!(!db
            .0
            .query_row("SELECT EXISTS(SELECT 1 FROM contact_access)", [], |row| row
                .get::<_, bool>(0))?);
        Ok(())
    }

    #[test]
    fn forgetting_a_person_clears_their_events_sync_and_coverage_together() -> Result<()> {
        let db = memory()?;
        let span = Range::parse("2030-01-06", "2030-01-07")?;
        let source = "google:a/temporary@example.test";
        let event = json!({"sourceId":source,"id":"one","title":"Busy","start":"2030-01-06","end":"2030-01-07",
            "allDay":true,"busy":true,"recurring":false,"editable":false});
        db.write(
            source,
            span,
            &[event],
            1,
            Some("token"),
            Snapshot::Full { unreadable: &[] },
        )?;
        let mut people = vec![
            json!({"accountId":"google:a","email":"temporary@example.test","saved":false}),
            json!({"accountId":"google:a","email":"saved@example.test","color":"#123456","saved":true}),
        ];
        store_people(&db, &people, None)?;
        assert_eq!(
            serde_json::from_str::<Value>(&db.setting("people")?.unwrap())?,
            json!([{"accountId":"google:a","email":"saved@example.test","color":"#123456"}])
        );
        people.remove(0);
        assert_eq!(load_people(&db)?, people);
        store_people(&db, &people, Some(source))?;
        assert!(db.events(&[source], None)?.is_empty());
        assert_eq!(db.token(source, span)?, None);
        assert_eq!(db.oldest(source, span)?, None);
        db.save_setting("people", "[42]")?;
        assert!(load_people(&db)?.is_empty());
        Ok(())
    }

    #[test]
    fn places_sort_by_prefix_frequency_and_name_before_distinct_map_results() -> Result<()> {
        let db = memory()?;
        for (id, place) in [
            "Near Hall",
            "Hall Z",
            "Hall Z",
            "Hall B",
            " Hall A ",
            "https://hall.example.test",
        ]
        .iter()
        .enumerate()
        {
            db.insert(&json!({"id":id.to_string(),"sourceId":"a/b","start":"2030-01-06","end":"2030-01-07","location":place}))?;
        }
        let mut places = past_places(&db, "hall")?;
        assert_eq!(
            places.iter().map(|p| text(p, "name")).collect::<Vec<_>>(),
            ["Hall Z", "Hall A", "Hall B", "Near Hall"]
        );
        add_map_places(
            &mut places,
            &json!([{"title":"Hall A","subtitle":""},{"title":"Hall A","subtitle":""},{"title":"Hall A","subtitle":"West"}]),
        );
        assert_eq!(places.len(), 6);
        assert_eq!(places[4], json!({"name":"Hall A","from":"maps"}));
        assert_eq!(places[5]["address"], "West");
        Ok(())
    }
}
