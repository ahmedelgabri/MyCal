use super::*;
use crate::{ics, Range};
use chrono::DateTime;
use serde_json::Map;

pub struct Report {
    pub events: Vec<Value>,
    pub token: Option<String>,
    pub changed: Option<Vec<String>>,
    pub unreadable: Vec<String>,
}

fn unavailable(e: &anyhow::Error) -> bool {
    matches!(
        network::status(e),
        Some(400 | 403 | 404 | 405 | 409 | 410 | 501 | 507)
    )
}

fn counter(xml: &str, url: &Url) -> Result<Option<String>> {
    let doc = Document::parse(xml)?;
    Ok(prop(row_at(&doc, url)?, "sync-token")
        .and_then(|n| n.text())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned))
}

fn name_of(collection: &Collection, row: Node<'_, '_>) -> Result<String> {
    let url = checked(&collection.url, field(row, "href").context(INVALID)?)?;
    let name = url
        .path()
        .strip_prefix(&path(&collection.url))
        .context(INVALID)?;
    ensure!(member(&collection.url, name)? == url, INVALID);
    Ok(name.into())
}
fn stamp(ms: i64) -> Result<String> {
    Ok(DateTime::from_timestamp_millis(ms)
        .context("Invalid time")?
        .format("%Y%m%dT%H%M%SZ")
        .to_string())
}

impl Session {
    pub fn project(
        &self,
        source: &str,
        name: &str,
        etag: &str,
        data: &str,
        range: Range,
    ) -> Result<Vec<Value>> {
        self.project_calendar(source, name, etag, &Calendar::resource(data)?, range)
    }

    // Follow an event by identity, not by whether it happens to be in the
    // retained sync window. Only an explicit cancellation or EXDATE counts;
    // a slot lost to a rule change is not permission to delete its block.
    pub fn fact(&self, source: &str, id: &str, etag: &str, data: &str) -> Result<Value> {
        ensure!(strong(etag), INVALID);
        let calendar = Calendar::resource(data)?;
        let master = calendar.master().context(INVALID)?;
        let (name, slot) = split_event_id(id)?;
        let changed = calendar
            .events
            .iter()
            .find(|e| slot.is_some() && e.slot().ok().flatten().as_deref() == slot);
        let cancelled = master.cancelled()
            || match (slot, changed) {
                (_, Some(event)) => event.cancelled(),
                (Some(key), None) => master.excludes(key)?,
                _ => false,
            };
        let mut row = if cancelled {
            json!({"uid":master.value("UID"), "cancelled":true})
        } else {
            ensure!(master.recurring() == slot.is_some(), CHANGED);
            let start = match (slot, changed) {
                (Some(key), None) => crate::time(key)?,
                _ => crate::time(text(&changed.unwrap_or(master).times(None)?, "start"))?,
            };
            self.project_calendar(
                source,
                name,
                etag,
                &calendar,
                Range {
                    start,
                    end: start + 1,
                },
            )?
            .into_iter()
            .find(|e| e["id"] == id)
            .context(CHANGED)?
        };
        if let Some(slot) = slot {
            row["series"] = json!(name);
            row["slot"] = json!(slot);
        }
        Ok(row)
    }

    pub(super) fn project_calendar(
        &self,
        source: &str,
        name: &str,
        etag: &str,
        calendar: &Calendar,
        range: Range,
    ) -> Result<Vec<Value>> {
        let collection = self.collection(source)?;
        ensure!(
            calendar
                .events
                .iter()
                .all(|e| !e.value("UID").trim().is_empty()),
            INVALID
        );
        let meeting = meeting(calendar);
        let mut events = calendar.expand(source, range)?;
        let mut ids = HashSet::new();
        for row in &mut events {
            let key = row["slot"].take();
            row.as_object_mut().unwrap().remove("slot");
            let id = if let Some(key) = key.as_str() {
                format!("{name}/{key}")
            } else {
                name.into()
            };
            ensure!(ids.insert(id.clone()), INVALID);
            row["id"] = json!(id);
            let event = calendar
                .events
                .iter()
                .find(|e| e.slot().ok().flatten().as_deref() == key.as_str())
                .or_else(|| calendar.master())
                .context(INVALID)?;
            let mut tag = Map::new();
            for p in &event.props {
                if let Some(key) = p.name.strip_prefix("X-MYCAL-") {
                    ensure!(
                        tag.insert(key.to_ascii_lowercase(), json!(ics::unescape(&p.value)))
                            .is_none(),
                        INVALID
                    );
                }
            }
            if !tag.is_empty() {
                row["tag"] = Value::Object(tag)
            }
            let organizer = event.prop("ORGANIZER");
            let mine = organizer.is_some_and(|p| self.owned(p));
            let recurring = row["recurring"] == true;
            let mut replies = vec![];
            let mut guests = vec![];
            for attendee in event.all("ATTENDEE") {
                let email = attendee
                    .address()
                    .unwrap_or_else(|| attendee.param("EMAIL").to_owned());
                let response = match attendee.param("PARTSTAT").to_ascii_uppercase().as_str() {
                    "ACCEPTED" => "accepted",
                    "DECLINED" => "declined",
                    "TENTATIVE" => "maybe",
                    _ => "pending",
                };
                let own = self.owned(attendee);
                if own {
                    replies.push(response);
                }
                let mut guest = json!({"email":email,"self":own,"response":response});
                if !attendee.param("CN").is_empty() {
                    guest["name"] = json!(attendee.param("CN"));
                }
                guests.push(guest);
            }
            if !guests.is_empty() {
                row["guests"] = Value::Array(guests);
            }
            if let Some(url) = ["CONFERENCE", "X-APPLE-CONFERENCE-URL"]
                .iter()
                .map(|name| event.value(name))
                .find(|value| !value.is_empty())
                .and_then(|value| Url::parse(value).ok())
                .filter(|url| {
                    url.scheme() == "https" && url.username().is_empty() && url.password().is_none()
                })
            {
                row["videoUrl"] = json!(url.as_str());
            }
            let invited = organizer.is_some() && !mine && replies.len() == 1;
            if invited {
                row["response"] = json!(replies[0])
            }
            let versioned = strong(etag) && calendar.master().is_some();
            if versioned {
                row["revision"] = json!(etag)
            }
            let changeable = versioned
                && calendar.master().is_some()
                && (!meeting
                    || (mine
                        && collection.own
                        && collection.invite
                        && !recurring
                        && event.prop("ORGANIZER").is_some_and(server_agent)));
            row["editable"] = json!(changeable && collection.edit);
            row["deletable"] =
                json!(changeable && (collection.remove || recurring && collection.edit));
            row["movable"] = json!(
                !meeting
                    && !recurring
                    && versioned
                    && collection.remove
                    && collection.movable
                    && row["tag"].is_null()
            );
            row["replyable"] = json!(
                self.can_reply(calendar, event) && collection.reply && collection.edit && versioned
            );
            row["scheduling"] = json!(meeting);
            if recurring && changeable && collection.edit != collection.remove {
                row["deleteScope"] = json!(if collection.remove { "all" } else { "this" })
            }
        }
        Ok(events)
    }

    async fn report(&self, c: &Collection, depth: &str, xml: String) -> Result<String> {
        let res = response(
            self.dav
                .request("REPORT", &c.url)?
                .header("Depth", depth)
                .header("Content-Type", "application/xml; charset=utf-8")
                .body(xml),
        )
        .await?;
        body(accepted(res, &[207]).await?).await
    }

    fn decode(
        &self,
        source: &str,
        xml: &str,
        range: Range,
        expected: Option<&HashSet<String>>,
    ) -> Result<Report> {
        let c = self.collection(source)?;
        let doc = Document::parse(xml)?;
        let mut report = Report {
            events: vec![],
            unreadable: vec![],
            token: None,
            changed: None,
        };
        let mut received = HashSet::new();
        for row in rows(&doc)? {
            ensure!(child(row, "status").is_none() && complete(row), INVALID);
            let name = name_of(c, row)?;
            ensure!(received.insert(name.clone()), INVALID);
            let etag = prop(row, "getetag")
                .and_then(|p| p.text())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .context(INVALID)?;
            let data = prop(row, "calendar-data")
                .and_then(|p| p.text())
                .context(INVALID)?;
            match self.project(source, &name, etag, data, range) {
                Ok(events) => report.events.extend(events),
                Err(_) if expected.is_none() => report.unreadable.push(name),
                Err(e) => return Err(e),
            }
        }
        ensure!(expected.is_none_or(|names| *names == received), INVALID);
        Ok(report)
    }

    async fn delta(&self, source: &str, range: Range, token: &str) -> Result<Report> {
        let c = self.collection(source)?;
        let escaped = token
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        // RFC 6578 §3.2: Depth must be zero; sync-level requests the children.
        let xml=self.report(c,"0",format!("<d:sync-collection {NS}><d:sync-token>{escaped}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>")).await?;
        let (token, changed, present) = {
            let doc = Document::parse(&xml)?;
            let next = field(doc.root_element(), "sync-token")
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .context(INVALID)?;
            let mut changed = HashSet::new();
            let mut present = HashSet::new();
            for row in rows(&doc)? {
                ensure!(complete(row), INVALID);
                let name = name_of(c, row)?;
                ensure!(changed.insert(name.clone()), INVALID);
                if child(row, "status").is_some() {
                    ensure!(status(row)? == 404, INVALID)
                } else {
                    ensure!(
                        prop(row, "getetag")
                            .and_then(|p| p.text())
                            .is_some_and(|tag| !tag.trim().is_empty()),
                        INVALID
                    );
                    present.insert(name);
                }
            }
            ensure!(
                present.len() <= 512 && (changed.is_empty() || token != next),
                INVALID
            );
            (next.to_owned(), changed, present)
        };
        let mut report = Report {
            events: vec![],
            unreadable: vec![],
            token: Some(token),
            changed: Some(changed.into_iter().collect()),
        };
        for chunk in present.into_iter().collect::<Vec<_>>().chunks(100) {
            let mut hrefs = String::new();
            for name in chunk {
                let url = member(&c.url, name)?;
                hrefs.push_str(&format!(
                    "<d:href>{}</d:href>",
                    url.path().replace('&', "&amp;")
                ));
            }
            let xml=self.report(c,"1",format!("<c:calendar-multiget {NS}><d:prop><d:getetag/><c:calendar-data/></d:prop>{hrefs}</c:calendar-multiget>")).await?;
            report.events.extend(
                self.decode(source, &xml, range, Some(&chunk.iter().cloned().collect()))?
                    .events,
            );
        }
        Ok(report)
    }

    pub async fn sync(&self, source: &str, range: Range, cursor: &str) -> Result<Option<Report>> {
        // Bad or incomplete deltas (including an unreadable multiget member)
        // are never applied. Network and authentication failures still surface.
        match self.delta(source, range, cursor).await {
            Ok(report) => Ok(Some(report)),
            Err(e)
                if unavailable(&e)
                    || (network::status(&e).is_none() && !e.is::<reqwest::Error>()) =>
            {
                Ok(None)
            }
            Err(e) => Err(e),
        }
    }

    pub async fn collection_token(&self, source: &str) -> Result<Option<String>> {
        let c = self.collection(source)?;
        match self
            .dav
            .props(c.url.clone(), "<d:sync-token/>", false)
            .await
        {
            Ok((url, xml)) => {
                ensure!(
                    path(&url) == path(&c.url) && url.origin() == c.url.origin(),
                    INVALID
                );
                counter(&xml, &url)
            }
            Err(e) if unavailable(&e) => Ok(None),
            Err(e) => Err(e),
        }
    }

    pub async fn verify(&self) -> Result<()> {
        let mut failure =
            anyhow::anyhow!("iCloud did not return an event calendar that MyCal could read.");
        for calendar in &self.calendars {
            let source = format!("{}/{}", self.account, text(calendar, "id"));
            let start = chrono::Utc::now().timestamp_millis();
            match self
                .read_range(
                    &source,
                    Range {
                        start,
                        end: start + 7 * 86_400_000,
                    },
                )
                .await
            {
                Ok(_) => return Ok(()),
                Err(e) if network::status(&e) == Some(401) => return Err(e),
                Err(e) => failure = e,
            }
        }
        Err(failure)
    }

    pub async fn read_range(&self, source: &str, range: Range) -> Result<Report> {
        let c = self.collection(source)?;
        let start = stamp(range.start)?;
        let end = stamp(range.end)?;
        let xml=self.report(c,"1",format!(r#"<c:calendar-query {NS}><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="{start}" end="{end}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>"#)).await?;
        self.decode(source, &xml, range, None)
    }
}
