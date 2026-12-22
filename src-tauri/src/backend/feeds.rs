use super::*;
use mycal::ics::{Calendar, MAX_BYTES};
use reqwest::header::{HeaderMap, ETAG, IF_MODIFIED_SINCE, IF_NONE_MATCH, LAST_MODIFIED};
use rusqlite::params;
use url::Url;

const IMPORT_LIMIT: usize = 20 * 1024 * 1024;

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
    let mut url = Url::parse(raw.trim()).context("That is not a link.")?;
    if url.scheme() == "webcal" {
        url = Url::parse(&format!("https:{}", &url.as_str()[7..]))?
    }
    ensure!(
        url.scheme() == "https",
        "MyCal only reads calendars from https links."
    );
    ensure!(
        url.username().is_empty() && url.password().is_none(),
        "MyCal does not accept credentials in a calendar link."
    );
    Ok(url)
}

pub(super) fn import_file(name: &str, data: &str) -> Result<Value> {
    ensure!(
        data.len() <= IMPORT_LIMIT,
        "{name} is too large to be a calendar."
    );
    Ok(json!({"name":name,"events":Calendar::parse(data)?.import()?}))
}

pub(super) fn opened(file: &Value) -> Result<Value> {
    let Some(path) = file.as_str().map(std::path::Path::new) else {
        return Ok(Value::Null);
    };
    let name = path
        .file_name()
        .context("Missing file name")?
        .to_string_lossy();
    ensure!(
        path.metadata()?.len() <= IMPORT_LIMIT as u64,
        "{name} is too large to be a calendar."
    );
    import_file(&name, &fs::read_to_string(path)?)
}
impl Backend {
    async fn download_feed(
        &self,
        mut url: Url,
        headers: HeaderMap,
    ) -> Result<Option<(String, HeaderMap)>> {
        let client = network::client(self.testing)?;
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
                .map_err(reqwest::Error::without_url)?;
            if response.status() == 304 {
                ensure!(!headers.is_empty(), "Unexpected 304 response.");
                return Ok(None);
            }
            if matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
                let next = url.join(
                    response
                        .headers()
                        .get("Location")
                        .context("Missing redirect")?
                        .to_str()?,
                )?;
                url = feed_url(next.as_str())?;
                continue;
            }
            ensure!(
                response.status().is_success(),
                "Calendar link returned {}.",
                response.status()
            );
            let mut bytes = vec![];
            while let Some(chunk) = response
                .chunk()
                .await
                .map_err(reqwest::Error::without_url)?
            {
                ensure!(bytes.len() + chunk.len() <= MAX_BYTES, "Calendar too large");
                bytes.extend_from_slice(&chunk);
            }
            return Ok(Some((
                String::from_utf8(bytes)?,
                validators(response.headers()),
            )));
        }
        anyhow::bail!("The calendar link redirected too many times.")
    }

    pub(super) async fn add_feed(&self, link: &str, title: Option<&str>) -> Result<Value> {
        let url = feed_url(link)?;
        let (data, headers) = self
            .download_feed(url.clone(), HeaderMap::new())
            .await?
            .context("Unexpected 304 response.")?;
        let cal = Calendar::parse(&data)?;
        let host = url.host_str().context("Missing calendar host")?;
        let name = if cal.name.is_empty() { host } else { &cal.name };
        if let Some(title) = title {
            let name = if title.trim().is_empty() {
                name
            } else {
                title.trim()
            };
            let id = format!("ics:{}", uuid::Uuid::new_v4());
            let secret = self.profile.secret(true, url.as_str())?;
            self.db().0.execute(
                "INSERT INTO feeds VALUES(?,?,NULL,?,?,?)",
                params![id, name, secret, data, now()],
            )?;
            self.feed_headers
                .lock()
                .unwrap()
                .insert(id.clone(), headers);
            self.changed();
            Ok(json!({"id":id,"title":name,"host":host}))
        } else {
            let start = now();
            let rows = cal.expand(
                "",
                Range {
                    start,
                    end: start + 365 * 86400000,
                },
            )?;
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

    async fn refresh_feed(&self, id: &str, secret: &str) -> Result<()> {
        let headers = self
            .feed_headers
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .unwrap_or_default();
        let url = feed_url(&self.profile.secret(false, secret)?)?;
        let modified = self.download_feed(url, headers).await?;
        if let Some((data, headers)) = modified {
            Calendar::parse(&data)?;
            let changed = self.db().0.execute(
                "UPDATE feeds SET text=?,fetched_at=? WHERE source_id=? AND secret_url=? AND text<>?",
                params![data, now(), id, secret, data],
            )? != 0;
            if changed || self.touch_feed(id, secret)? {
                self.feed_headers
                    .lock()
                    .unwrap()
                    .insert(id.to_owned(), headers);
            }
            if changed {
                self.changed()
            }
        } else {
            self.touch_feed(id, secret)?;
        }
        Ok(())
    }

    fn touch_feed(&self, id: &str, secret: &str) -> Result<bool> {
        Ok(self.db().0.execute(
            "UPDATE feeds SET fetched_at=? WHERE source_id=? AND secret_url=?",
            params![now(), id, secret],
        )? != 0)
    }

    pub(super) async fn refresh_feeds(&self, force: bool) -> Result<()> {
        let _refresh = self.feed_refresh.lock().await;
        let feeds = {
            let db = self.db();
            let minutes = db
                .setting("feed-refresh-minutes")?
                .and_then(|v| v.parse::<i64>().ok())
                .filter(|n| (1..=1440).contains(n))
                .unwrap_or(15);
            let mut q =
                db.0.prepare("SELECT source_id,secret_url FROM feeds WHERE fetched_at<?")?;
            let rows = q.query_map(
                [if force {
                    i64::MAX
                } else {
                    now() - minutes * 60000
                }],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        for (id, secret) in feeds {
            let result = self.refresh_feed(&id, &secret).await;
            let mut errors = self.errors.lock().unwrap();
            let old = errors.remove(&id);
            if let Err(e) = result {
                errors.insert(id.clone(), e.to_string());
            }
            if old.as_ref() != errors.get(&id) {
                self.notify("feeds:changed", Value::Null)
            }
        }
        Ok(())
    }

    pub(super) fn feed_events(&self, range: Range) -> Result<Vec<Value>> {
        let db = self.db();
        let mut stmt = db.0.prepare("SELECT source_id,text FROM feeds")?;
        let mut rows = stmt.query([])?;
        let mut result = vec![];
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            match Calendar::parse(&row.get::<_, String>(1)?).and_then(|cal| cal.expand(&id, range))
            {
                Ok(events) => result.extend(events),
                Err(e) => {
                    self.errors.lock().unwrap().insert(id, e.to_string());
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
                    self.google.calendar(source)?.import(event,!again.contains(&event["uid"])).await?;
                    self.db().invalidate(source)?;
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
                .profile
                .secret(false, &secret)
                .and_then(|s| feed_url(&s))
            {
                Ok(url) => item["host"] = json!(url.host_str().unwrap_or_default()),
                Err(e) => {
                    item["error"] = json!(format!("MyCal cannot read this calendar's link: {e}"))
                }
            }
            if let Some(color) = row.get::<_, Option<String>>(2)? {
                item["color"] = json!(color)
            }
            if let Some(error) = self.errors.lock().unwrap().get(&id) {
                item["error"] = json!(error)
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
}
