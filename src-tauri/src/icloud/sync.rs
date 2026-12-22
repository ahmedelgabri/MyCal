use super::*;
use crate::{ics::Calendar, Range};
use chrono::DateTime;
use serde_json::Map;

pub struct Report {
    pub events: Vec<Value>,
    pub token: Option<String>,
    pub changed: Option<Vec<String>>,
    pub unreadable: Vec<String>,
}

fn counter(xml: &str) -> Result<String> {
    let doc = Document::parse(xml)?;
    let records = rows(&doc)?;
    ensure!(records.len() == 1, INVALID);
    Ok(prop(records[0], "sync-token")
        .and_then(|n| n.text())
        .context(INVALID)?
        .to_string())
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
        let collection = self.collection(source)?;
        let calendar = Calendar::parse(data)?;
        let first = calendar.events.first().context(INVALID)?;
        let uid = first.value("UID");
        ensure!(
            !uid.is_empty()
                && calendar
                    .events
                    .iter()
                    .all(|e| e.value("UID") == uid && e.all("UID").len() == 1),
            INVALID
        );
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
                .or_else(|| {
                    calendar
                        .events
                        .iter()
                        .find(|e| e.prop("RECURRENCE-ID").is_none())
                })
                .context(INVALID)?;
            let tag: Map<_, _> = event
                .props
                .iter()
                .filter_map(|p| {
                    Some((
                        p.name.strip_prefix("X-MYCAL-")?.to_ascii_lowercase(),
                        json!(p.value),
                    ))
                })
                .collect();
            if !tag.is_empty() {
                row["tag"] = Value::Object(tag)
            }
            let organizer = event.prop("ORGANIZER").and_then(|p| p.address());
            let mine = organizer
                .as_ref()
                .is_some_and(|email| self.addresses.contains(email));
            let meeting = calendar
                .events
                .iter()
                .any(|e| e.prop("ORGANIZER").is_some() || e.prop("ATTENDEE").is_some());
            let recurring = row["recurring"] == true;
            let mut replies = vec![];
            if let Some(guests) = row.get_mut("guests").and_then(Value::as_array_mut) {
                for g in guests {
                    if self.addresses.contains(text(g, "email")) {
                        g["self"] = json!(true);
                        replies.push(g["response"].clone());
                    }
                    if organizer.as_deref() == Some(text(g, "email")) {
                        g["organizer"] = json!(true)
                    }
                }
            }
            let invited = organizer.is_some() && !mine && replies.len() == 1;
            if invited {
                row["response"] = replies[0].clone()
            }
            let versioned = strong(etag);
            if versioned {
                row["revision"] = json!(etag)
            }
            let changeable = versioned
                && (!meeting || (mine && collection.own && collection.invite && !recurring));
            row["editable"] = json!(changeable && collection.edit);
            row["deletable"] =
                json!(changeable && (collection.remove || recurring && collection.edit));
            row["movable"] = json!(
                !meeting && !recurring && versioned && collection.remove && collection.movable
            );
            row["replyable"] = json!(invited && collection.reply && collection.edit && versioned);
            row["scheduling"] = json!(meeting);
            if recurring && changeable && collection.edit != collection.remove {
                row["deleteScope"] = json!(if collection.remove { "all" } else { "this" })
            }
        }
        Ok(events)
    }

    async fn report(&self, c: &Collection, xml: String) -> Result<String> {
        let res = response(
            self.dav
                .request("REPORT", &c.url)?
                .header("Depth", "1")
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
            ensure!(child(row, "status").is_none(), INVALID);
            let name = name_of(c, row)?;
            ensure!(received.insert(name.clone()), INVALID);
            let etag = prop(row, "getetag")
                .and_then(|p| p.text())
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
        let token = token
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        let xml=self.report(c,format!("<d:sync-collection {NS}><d:sync-token>{token}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>")).await?;
        let (token, changed, present) = {
            let doc = Document::parse(&xml)?;
            let token = field(doc.root_element(), "sync-token")
                .context(INVALID)?
                .to_owned();
            let mut changed = HashSet::new();
            let mut present = HashSet::new();
            for row in rows(&doc)? {
                let name = name_of(c, row)?;
                ensure!(changed.insert(name.clone()), INVALID);
                if let Some(status) = field(row, "status") {
                    ensure!(status.split_whitespace().nth(1) == Some("404"), INVALID)
                } else {
                    ensure!(prop(row, "getetag").is_some(), INVALID);
                    present.insert(name);
                }
            }
            (token, changed, present)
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
            let xml=self.report(c,format!("<c:calendar-multiget {NS}><d:prop><d:getetag/><c:calendar-data/></d:prop>{hrefs}</c:calendar-multiget>")).await?;
            report.events.extend(
                self.decode(source, &xml, range, Some(&chunk.iter().cloned().collect()))?
                    .events,
            );
        }
        Ok(report)
    }

    pub async fn fetch(&self, source: &str, range: Range, token: Option<&str>) -> Result<Report> {
        let c = self.collection(source)?;
        if let Some(token) = token.filter(|_| c.delta) {
            match self.delta(source, range, token).await {
                Err(e) if matches!(network::status(&e), Some(403 | 409 | 410)) => (),
                other => return other,
            }
        }
        let token = if c.delta {
            Some(counter(
                &self
                    .dav
                    .props(c.url.clone(), "<d:sync-token/>", false, false)
                    .await?
                    .1,
            )?)
        } else {
            None
        };
        let start = stamp(range.start)?;
        let end = stamp(range.end)?;
        let xml=self.report(c,format!(r#"<c:calendar-query {NS}><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="{start}" end="{end}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>"#)).await?;
        let mut report = self.decode(source, &xml, range, None)?;
        if report.unreadable.is_empty() {
            report.token = token
        }
        Ok(report)
    }
}
