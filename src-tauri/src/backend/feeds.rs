use super::*;
use mycal::ics::{Calendar, MAX_BYTES};
use reqwest::header::{HeaderMap, ETAG, IF_MODIFIED_SINCE, IF_NONE_MATCH, LAST_MODIFIED};
use rusqlite::{params, OptionalExtension};
use std::io::Read;
use url::{Position, Url};

const IMPORT_LIMIT: usize = 20 * 1024 * 1024;

const TIMEOUT: &str = "The link did not answer within 30 seconds.";
const OFFLINE: &str = "No connection to the calendar's link.";
const TOO_LARGE: &str = "The calendar at that link is too large.";
const INVALID_REDIRECT: &str = "The calendar link redirected to an invalid address.";

fn bad(message: impl ToString) -> anyhow::Error {
    failed("BadAnswer", message)
}
fn interrupted(error: reqwest::Error) -> anyhow::Error {
    // Never expose the bearer link in an error or the sidebar.
    if error.is_timeout() {
        failed("TimedOut", TIMEOUT)
    } else {
        failed("Offline", OFFLINE)
    }
}

// Source IDs alone are not sufficient: an in-flight read may finish after
// a refresh. Look up by content too, and never cache a failed read.
#[derive(Default)]
pub(super) struct Cache {
    links: Mutex<HashMap<String, (String, Url)>>,
    parsed: Mutex<HashMap<String, Arc<Parsed>>>,
}
struct Parsed {
    digest: String,
    size: usize,
    calendar: Calendar,
    window: Mutex<Option<(Range, Vec<Value>)>>,
}
impl Parsed {
    fn events(&self, id: &str, range: Range) -> Result<Vec<Value>> {
        const PAD: i64 = 45 * 86400000;
        let mut cache = self.window.lock().unwrap();
        if !cache
            .as_ref()
            .is_some_and(|(span, _)| span.start <= range.start && span.end >= range.end)
        {
            let span = Range {
                start: range.start.saturating_sub(PAD),
                end: range.end.saturating_add(PAD),
            };
            let rows = match self.calendar.expand(id, span) {
                Ok(rows) => rows,
                // A dense series may exceed the safety cap only with padding.
                Err(_) => return self.calendar.expand(id, range),
            };
            *cache = Some((span, rows));
        }
        Ok(cache
            .as_ref()
            .unwrap()
            .1
            .iter()
            .filter(|v| range.overlaps(v))
            .cloned()
            .collect())
    }
}
impl Cache {
    pub(super) fn remove(&self, id: &str) {
        self.links.lock().unwrap().remove(id);
        self.parsed.lock().unwrap().remove(id);
    }
    fn remember(&self, id: &str, secret: &str, url: &Url) {
        let mut links = self.links.lock().unwrap();
        if links.len() >= 256 {
            links.clear();
        }
        links.insert(id.to_owned(), (secret.to_owned(), url.clone()));
    }
    fn url(&self, id: &str, secret: &str, decrypt: impl FnOnce() -> Result<String>) -> Result<Url> {
        if let Some((_, url)) = self
            .links
            .lock()
            .unwrap()
            .get(id)
            .filter(|(stored, _)| stored == secret)
        {
            return Ok(url.clone());
        }
        let url = feed_url(&decrypt()?)?;
        self.remember(id, secret, &url);
        Ok(url)
    }
    fn calendar(&self, id: &str, data: &str) -> Result<Arc<Parsed>> {
        let digest = mycal::digest(data);
        if let Some(parsed) = self
            .parsed
            .lock()
            .unwrap()
            .get(id)
            .filter(|p| p.digest == digest)
        {
            return Ok(Arc::clone(parsed));
        }
        let calendar = Calendar::parse(data).map_err(bad)?;
        Ok(self.remember_calendar(id, digest, data.len(), calendar))
    }
    fn remember_calendar(
        &self,
        id: &str,
        digest: String,
        size: usize,
        calendar: Calendar,
    ) -> Arc<Parsed> {
        let parsed = Arc::new(Parsed {
            digest,
            size,
            calendar,
            window: Mutex::default(),
        });
        let mut entries = self.parsed.lock().unwrap();
        entries.remove(id);
        if entries.len() >= 64 || entries.values().map(|p| p.size).sum::<usize>() + size > MAX_BYTES
        {
            entries.clear();
        }
        entries.insert(id.to_owned(), Arc::clone(&parsed));
        parsed
    }
}

fn validators(headers: &HeaderMap) -> HeaderMap {
    let mut result = HeaderMap::new();
    for (from, to) in [(ETAG, IF_NONE_MATCH), (LAST_MODIFIED, IF_MODIFIED_SINCE)] {
        if let Some(value) = headers.get(from) {
            result.insert(to, value.clone());
        }
    }
    result
}

fn feed_url(raw: &str) -> Result<Url> {
    let raw = raw.trim();
    let secure;
    let raw = if raw
        .get(..9)
        .is_some_and(|s| s.eq_ignore_ascii_case("webcal://"))
    {
        secure = format!("https://{}", &raw[9..]);
        &secure
    } else {
        raw
    };
    let url = Url::parse(raw).map_err(|_| invalid("That is not a link."))?;
    if url.scheme() != "https" {
        return Err(invalid("MyCal only reads calendars from https links."));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(invalid(
            "MyCal does not accept credentials in a calendar link.",
        ));
    }
    Ok(url)
}
fn host(url: &Url) -> &str {
    &url[Position::BeforeHost..Position::AfterPort]
}
fn redirect(base: &Url, headers: &HeaderMap) -> Result<Url> {
    let next = headers
        .get("Location")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| base.join(v).ok())
        .ok_or_else(|| bad(INVALID_REDIRECT))?;
    feed_url(next.as_str()).map_err(bad)
}

fn import_failure(name: &str, message: impl ToString) -> anyhow::Error {
    Failure {
        id: None,
        tag: "ImportFailed",
        message: message.to_string(),
        file: Some(name.to_owned()),
    }
    .into()
}
pub(super) fn import_file(name: &str, data: &str) -> Result<Value> {
    if data.len() > IMPORT_LIMIT {
        return Err(import_failure(
            name,
            format!("{name} is too large to be a calendar."),
        ));
    }
    let events = Calendar::parse(data)
        .and_then(|cal| cal.import())
        .map_err(|e| import_failure(name, e))?;
    Ok(json!({"name":name,"events":events}))
}

pub(super) fn opened(file: &Value) -> Result<Value> {
    let Some(path) = file.as_str().map(std::path::Path::new) else {
        return Ok(Value::Null);
    };
    let name = path
        .file_name()
        .context("Missing file name")?
        .to_string_lossy();
    let read = || -> Result<String> {
        let meta = path.metadata()?;
        ensure!(meta.is_file(), "{name} is not a file.");
        ensure!(
            meta.len() <= IMPORT_LIMIT as u64,
            "{name} is too large to be a calendar."
        );
        // Keep the cap even if the file grows between stat and read.
        let mut bytes = vec![];
        fs::File::open(path)?
            .take(IMPORT_LIMIT as u64 + 1)
            .read_to_end(&mut bytes)?;
        ensure!(
            bytes.len() <= IMPORT_LIMIT,
            "{name} is too large to be a calendar."
        );
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    };
    import_file(&name, &read().map_err(|e| import_failure(&name, e))?)
}

// A user can remove the subscription during the download. Publish neither validators nor
// errors unless it is still the same feed, keeping the database guard through publication.
fn finish_refresh(
    db: &Store,
    id: &str,
    secret: &str,
    download: Result<Option<(String, HeaderMap)>>,
    validators: &Mutex<HashMap<String, HeaderMap>>,
    errors: &Mutex<HashMap<String, String>>,
) -> Result<(bool, bool)> {
    if !db.0.query_row(
        "SELECT EXISTS(SELECT 1 FROM feeds WHERE source_id=? AND secret_url=?)",
        [id, secret],
        |row| row.get::<_, bool>(0),
    )? {
        return Ok((false, false));
    }
    let mut changed = false;
    let result = download.and_then(|modified| {
        if let Some((data, headers)) = modified {
            changed = db.0.execute(
                "UPDATE feeds SET text=?,fetched_at=? WHERE source_id=? AND text<>?",
                params![data, now(), id, data],
            )? != 0;
            validators.lock().unwrap().insert(id.to_owned(), headers);
        }
        if !changed {
            db.0.execute(
                "UPDATE feeds SET fetched_at=? WHERE source_id=?",
                params![now(), id],
            )?;
        }
        Ok(())
    });
    let mut errors = errors.lock().unwrap();
    let old = errors.remove(id);
    if let Err(e) = result {
        errors.insert(id.to_owned(), e.to_string());
    }
    Ok((changed, old.as_ref() != errors.get(id)))
}

impl Backend {
    async fn download_feed(
        &self,
        url: Url,
        headers: HeaderMap,
    ) -> Result<Option<(String, HeaderMap)>> {
        tokio::time::timeout(Duration::from_secs(30), self.fetch_steps(url, headers))
            .await
            .map_err(|_| failed("TimedOut", TIMEOUT))?
    }
    async fn fetch_steps(
        &self,
        mut url: Url,
        mut headers: HeaderMap,
    ) -> Result<Option<(String, HeaderMap)>> {
        let client = network::client(self.testing)?;
        let mut same_origin = true;
        for _ in 0..=5 {
            ensure!(
                !self.testing || network::local(&url),
                "Test mode requires a local feed."
            );
            let mut response = client
                .get(url.clone())
                .header("Accept", "text/calendar")
                .headers(headers.clone())
                .send()
                .await
                .map_err(interrupted)?;
            let status = response.status().as_u16();
            if status == 304 {
                if headers.is_empty() {
                    return Err(bad("Unexpected 304 response."));
                }
                return Ok(None);
            }
            if matches!(status, 301 | 302 | 303 | 307 | 308) {
                let next = redirect(&url, response.headers())?;
                if next.origin() != url.origin() {
                    // Validators can identify a private calendar too.
                    headers.clear();
                    same_origin = false;
                }
                url = next;
                continue;
            }
            if !response.status().is_success() {
                return Err(
                    network::Refusal(status, format!("The link answered {status}.")).into(),
                );
            }
            if response
                .content_length()
                .is_some_and(|n| n > MAX_BYTES as u64)
            {
                return Err(bad(TOO_LARGE));
            }
            let mut bytes = vec![];
            while let Some(chunk) = response.chunk().await.map_err(interrupted)? {
                if chunk.len() > MAX_BYTES - bytes.len() {
                    return Err(bad(TOO_LARGE));
                }
                bytes.extend_from_slice(&chunk);
            }
            let next = if same_origin {
                validators(response.headers())
            } else {
                HeaderMap::new()
            };
            return Ok(Some((String::from_utf8_lossy(&bytes).into_owned(), next)));
        }
        Err(bad("The calendar link redirected too many times."))
    }

    pub(super) async fn add_feed(&self, link: &str, title: Option<&str>) -> Result<Value> {
        let url = feed_url(link)?;
        let (data, headers) = self
            .download_feed(url.clone(), HeaderMap::new())
            .await?
            .ok_or_else(|| bad("Unexpected 304 response."))?;
        let cal = Calendar::parse(&data).map_err(bad)?;
        let host = host(&url);
        let name = if cal.name.is_empty() { host } else { &cal.name };
        if let Some(title) = title {
            let id = format!("ics:{}", uuid::Uuid::new_v4());
            let name = if title.trim().is_empty() {
                name
            } else {
                title.trim()
            }
            .to_owned();
            let secret = self.profile.secret(true, url.as_str())?;
            self.db().0.execute(
                "INSERT INTO feeds VALUES(?,?,NULL,?,?,?)",
                params![id, name, secret, data, now()],
            )?;
            self.feed_cache
                .remember_calendar(&id, mycal::digest(&data), data.len(), cal);
            self.feed_cache.remember(&id, &secret, &url);
            self.feed_headers
                .lock()
                .unwrap()
                .insert(id.clone(), headers);
            self.changed();
            Ok(json!({"id":id,"title":name,"host":host}))
        } else {
            let start = now();
            let rows = cal
                .expand(
                    "",
                    Range {
                        start,
                        end: start + 365 * 86400000,
                    },
                )
                .map_err(bad)?;
            let mut result = json!({"title":name,"events":rows.len()});
            if let Some(first) = rows
                .iter()
                .min_by_key(|e| time(text(e, "start")).unwrap_or_default())
            {
                result["next"] = first["start"].clone()
            }
            Ok(result)
        }
    }

    async fn refresh_feed(&self, id: &str, secret: &str) -> Result<Option<(String, HeaderMap)>> {
        let headers = self
            .feed_headers
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .unwrap_or_default();
        let url = self
            .feed_cache
            .url(id, secret, || self.profile.secret(false, secret))?;
        let modified = self.download_feed(url, headers).await?;
        if let Some((data, _)) = &modified {
            self.feed_cache.calendar(id, data)?;
        }
        Ok(modified)
    }

    pub(super) async fn refresh_feeds(self: &Arc<Self>, force: bool) -> Result<()> {
        let _refresh = self.feed_refresh.lock().await;
        let before = if force {
            i64::MAX
        } else {
            now() - self.feed_minutes()? * 60000
        };
        let feeds = {
            let db = self.db();
            let mut q =
                db.0.prepare("SELECT source_id,secret_url FROM feeds WHERE fetched_at<?")?;
            let rows = q.query_map([before], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        let mut pending = tokio::task::JoinSet::new();
        let mut feeds = feeds.into_iter();
        let mut any_changed = false;
        let mut errors_changed = false;
        loop {
            // A silent feed must not delay starting the others. Limit concurrent
            // large downloads and publish each completed download under the DB guard.
            while pending.len() < 4 {
                let Some((id, secret)) = feeds.next() else {
                    break;
                };
                let this = Arc::clone(self);
                pending.spawn(async move {
                    let result = this.refresh_feed(&id, &secret).await;
                    (id, secret, result)
                });
            }
            let Some(answer) = pending.join_next().await else {
                break;
            };
            let (id, secret, result) = answer?;
            let db = self.db();
            let (changed, error_changed) = finish_refresh(
                &db,
                &id,
                &secret,
                result,
                &self.feed_headers,
                &self.feed_errors,
            )?;
            if !db.0.query_row(
                "SELECT EXISTS(SELECT 1 FROM feeds WHERE source_id=?)",
                [&id],
                |row| row.get::<_, bool>(0),
            )? {
                self.feed_cache.remove(&id);
            }
            any_changed |= changed;
            errors_changed |= error_changed;
        }
        if errors_changed {
            self.notify("feeds:changed", Value::Null);
        }
        if any_changed {
            self.changed();
        }
        Ok(())
    }

    pub(super) fn feed_events(&self, range: Range) -> Result<Vec<Value>> {
        let ids = {
            let db = self.db();
            let mut stmt = db.0.prepare("SELECT source_id FROM feeds ORDER BY rowid")?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        let mut result = vec![];
        // Copy one calendar at a time; large recurrence expansions must not hold up writes.
        for id in ids {
            let data = self
                .db()
                .0
                .query_row("SELECT text FROM feeds WHERE source_id=?", [&id], |r| {
                    r.get::<_, String>(0)
                })
                .optional()?;
            let Some(data) = data else { continue };
            let expanded = self
                .feed_cache
                .calendar(&id, &data)
                .and_then(|cal| cal.events(&id, range));
            let db = self.db();
            if !db.0.query_row(
                "SELECT EXISTS(SELECT 1 FROM feeds WHERE source_id=? AND text=?)",
                params![id, data],
                |r| r.get::<_, bool>(0),
            )? {
                self.feed_cache.remove(&id);
                continue;
            }
            match expanded {
                Ok(events) => result.extend(events),
                Err(e) => {
                    self.feed_errors.lock().unwrap().insert(id, e.to_string());
                }
            }
        }
        Ok(result)
    }

    pub(super) async fn import_events(
        &self,
        source: &str,
        events: &[Value],
        again: &[Value],
    ) -> Result<Value> {
        let mut count = 0;
        let mut failed = vec![];
        for event in events {
            let result=async{
                if source.starts_with("mac:"){
                    let mut data=event.clone();
                    let series=&event["series"];
                    let fields=data.as_object_mut().context("Invalid event")?;
                    fields.retain(|k,_|matches!(k.as_str(),"title"|"start"|"end"|"allDay"|"busy"|"location"|"description"));
                    if series.is_object(){
                        ensure!(series["rule"].is_object(),"It repeats in a way that MyCal cannot write to a calendar on this Mac.");
                        data["repeat"]=series["rule"].clone();
                    }
                    let created=self.mac.create(source,data).await?;
                    for skipped in items(&series["skipped"]){
                        self.mac.delete(text(&created,"id"),skipped.as_str().context("Invalid exception")?,"this").await?;
                    }
                }else{
                    if source.starts_with("icloud:"){return self.import_cloud(source,event,!again.contains(&event["uid"])).await}
                    let result = self.google.calendar(source)?.import(event,!again.contains(&event["uid"])).await;
                    self.after_write(source, result)?;
                }
                Ok::<_,anyhow::Error>(())
            }.await;
            match result {
                Ok(()) => count += 1,
                Err(e) => failed.push(json!({"title":event["title"],"message":e.to_string()})),
            }
        }
        self.changed();
        Ok(json!({"imported":count,"failed":failed}))
    }

    pub(super) fn feeds(&self) -> Result<Value> {
        let db = self.db();
        let mut stmt =
            db.0.prepare("SELECT source_id,title,color,secret_url FROM feeds ORDER BY rowid")?;
        let mut rows = stmt.query([])?;
        let mut feeds = vec![];
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let secret: String = row.get(3)?;
            let mut item = json!({"id":id,"title":row.get::<_,String>(1)?,"host":"link"});
            match self
                .feed_cache
                .url(&id, &secret, || self.profile.secret(false, &secret))
            {
                Ok(url) => {
                    item["host"] = json!(host(&url));
                    if let Some(error) = self.feed_errors.lock().unwrap().get(&id) {
                        item["error"] = json!(error);
                    }
                }
                Err(e) => {
                    item["error"] = json!(format!("MyCal cannot read this calendar's link: {e}"))
                }
            }
            if let Some(color) = row.get::<_, Option<String>>(2)? {
                item["color"] = json!(color)
            }
            feeds.push(item);
        }
        Ok(Value::Array(feeds))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn link_and_redirect_targets_require_https_without_credentials() -> Result<()> {
        assert_eq!(
            feed_url("webcal://example.test/team.ics")?.scheme(),
            "https"
        );
        assert!(feed_url("https://user:pass@example.test/team").is_err());
        assert!(feed_url("http://example.test/team").is_err());
        Ok(())
    }
    #[test]
    fn removed_feed_ignores_late_failures_and_downloads() -> Result<()> {
        let db = Store::open(std::path::Path::new(":memory:"))?;
        let headers = Mutex::default();
        let errors = Mutex::default();
        let finish = |result| finish_refresh(&db, "ics:1", "secret", result, &headers, &errors);
        let failed = || Err(anyhow::anyhow!("Feed unreachable"));
        let modified = || Ok(Some(("new".to_owned(), HeaderMap::new())));
        db.0.execute(
            "INSERT INTO feeds VALUES('ics:1','Feed',NULL,'secret','old',0)",
            [],
        )?;
        assert_eq!(finish(failed())?, (false, true));
        assert_eq!(finish(Ok(None))?, (false, true));
        assert_eq!(finish(modified())?, (true, false));
        assert!(headers.lock().unwrap().contains_key("ics:1"));
        db.0.execute("DELETE FROM feeds", [])?;
        headers.lock().unwrap().clear();
        assert_eq!(finish(failed())?, (false, false));
        assert_eq!(finish(modified())?, (false, false));
        assert!(errors.lock().unwrap().is_empty());
        assert!(headers.lock().unwrap().is_empty());
        Ok(())
    }

    #[test]
    fn only_cache_validators_are_sent_back() {
        let mut headers = HeaderMap::new();
        headers.insert(ETAG, "W/\"1\"".parse().unwrap());
        headers.insert(
            LAST_MODIFIED,
            "Wed, 21 Oct 2015 07:28:00 GMT".parse().unwrap(),
        );
        headers.insert("set-cookie", "private".parse().unwrap());
        let next = validators(&headers);
        assert_eq!(next.len(), 2);
        assert_eq!(next[IF_NONE_MATCH], headers[ETAG]);
        assert_eq!(next[IF_MODIFIED_SINCE], headers[LAST_MODIFIED]);
    }

    #[test]
    fn redirects_and_invalid_input_have_distinct_errors() -> Result<()> {
        let base = feed_url(" WEBCAL://example.test:8443/feed ")?;
        assert_eq!(host(&base), "example.test:8443");
        let mut headers = HeaderMap::new();
        assert_eq!(
            redirect(&base, &headers).unwrap_err().to_string(),
            INVALID_REDIRECT
        );
        headers.insert("location", "/final".parse()?);
        assert_eq!(
            redirect(&base, &headers)?.as_str(),
            "https://example.test:8443/final"
        );
        for link in [
            "http://example.test/plain",
            "https://user:pass@example.test/private",
        ] {
            headers.insert("location", link.parse()?);
            let response = typed_failure(&redirect(&base, &headers).unwrap_err()).unwrap();
            assert_eq!(response["error"]["tag"], "BadAnswer");
            assert!(!response.to_string().contains(link));
            assert_eq!(
                typed_failure(&feed_url(link).unwrap_err()).unwrap()["error"]["tag"],
                "InvalidInput"
            );
        }
        assert!(feed_url("webcal:not-a-host").is_err());
        Ok(())
    }

    #[test]
    fn calendar_cache_is_content_scoped_and_never_retains_failures() -> Result<()> {
        let cache = Cache::default();
        let data="BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:test\nDTSTART:20261123T090000Z\nDURATION:PT1H\nRRULE:FREQ=DAILY;COUNT=4\nEND:VEVENT\nEND:VCALENDAR";
        let first = cache.calendar("ics:1", data)?;
        assert!(cache.calendar("ics:1", "<html>Sign in</html>").is_err());
        assert!(Arc::ptr_eq(&first, &cache.calendar("ics:1", data)?));
        let day = Range::parse("2026-11-23T00:00:00Z", "2026-11-24T00:00:00Z")?;
        assert_eq!(first.events("ics:1", day)?.len(), 1);
        let next = Range::parse("2026-11-24T00:00:00Z", "2026-11-25T00:00:00Z")?;
        assert_eq!(
            first.events("ics:1", next)?[0]["start"],
            "2026-11-24T09:00:00.000Z"
        );
        assert!(!Arc::ptr_eq(
            &first,
            &cache.calendar("ics:1", &data.replace("COUNT=4", "COUNT=2"))?
        ));
        let url = cache.url("ics:1", "first", || Ok("https://example.test/feed".into()))?;
        assert_eq!(
            url,
            cache.url("ics:1", "first", || panic!("should already be cached"))?
        );
        assert!(cache
            .url("ics:1", "second", || Err(invalid("test")))
            .is_err());
        cache.remove("ics:1");
        assert!(cache.links.lock().unwrap().is_empty());
        assert!(cache.parsed.lock().unwrap().is_empty());
        Ok(())
    }

    #[test]
    fn opened_files_are_bounded_and_errors_include_only_the_file_name() -> Result<()> {
        assert_eq!(opened(&Value::Null)?, Value::Null);
        let tmp = tempfile::tempdir()?;
        let path = tmp.path().join("invite.ics");
        let file = json!(path);
        for data in [
            "<html>Sign in</html>",
            "BEGIN:VCARD\nVERSION:3.0\nEND:VCARD",
            "BEGIN:VCALENDAR\ninvalid\nEND:VCALENDAR",
        ] {
            fs::write(&path, data)?;
            let response = typed_failure(&opened(&file).unwrap_err()).unwrap();
            assert_eq!(response["error"]["tag"], "ImportFailed");
            assert_eq!(response["error"]["fields"]["file"], "invite.ics");
            assert!(response.to_string().contains("does not give a calendar"));
            assert!(!response.to_string().contains(tmp.path().to_str().unwrap()));
        }
        fs::File::create(&path)?.set_len(IMPORT_LIMIT as u64 + 1)?;
        assert_eq!(
            opened(&file).unwrap_err().to_string(),
            "invite.ics is too large to be a calendar."
        );
        fs::write(&path, "BEGIN:VCALENDAR\nEND:VCALENDAR")?;
        assert_eq!(opened(&file)?, json!({"name":"invite.ics","events":[]}));
        Ok(())
    }
}
