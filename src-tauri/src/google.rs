mod auth;
mod decode;
mod event;
#[cfg(test)]
mod regression;
mod writes;
pub use event::{attendees, body, google_time, location, normalize};
pub use writes::Calendar;

use crate::{
    iso, items,
    network::{answer, client, local},
    profile::{Client, Profile},
    text, Range,
};
use anyhow::{ensure, Context, Result};
use reqwest::Method;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex as StdMutex, OnceLock},
};
use tokio::sync::Mutex;
use url::Url;

// Do not download private event fields the app never reads (e.g. attachments).
const EVENT_LIST_FIELDS: &str = concat!(
    "nextPageToken,nextSyncToken,defaultReminders,items(id,etag,status,summary,start,end,",
    "transparency,attendees,organizer/self,guestsCanModify,recurringEventId,iCalUID,reminders,",
    "originalStartTime,recurrence,location,description,htmlLink,hangoutLink,",
    "conferenceData/entryPoints(entryPointType,uri),eventType,colorId,workingLocationProperties/type,",
    "extendedProperties/private)"
);

pub struct Google {
    profile: Arc<Profile>,
    builtin: Option<Client>,
    http: reqwest::Client,
    fixture: Option<String>,
    signing: Mutex<()>,
    tokens: Mutex<HashMap<String, auth::Token>>,
    expired: Mutex<HashSet<String>>,
    on_expired: OnceLock<Box<dyn Fn() + Send + Sync>>,
    pub browser: StdMutex<Option<Url>>,
}

pub struct Page {
    pub rows: Vec<Value>,
    pub token: Option<String>,
    pub reminders: Option<Value>,
}

pub fn escape(id: &str) -> String {
    const COMPONENT: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'.')
        .remove(b'_')
        .remove(b'~')
        .remove(b'!')
        .remove(b'\'')
        .remove(b'(')
        .remove(b')')
        .remove(b'*');
    percent_encoding::utf8_percent_encode(id, COMPONENT).to_string()
}

fn events_path(calendar: &str, id: Option<&str>) -> Result<String> {
    ensure!(
        !matches!(calendar, "" | "." | "..") && !matches!(id, Some("" | "." | "..")),
        "Invalid Google calendar or event ID."
    );
    let base = format!("/calendar/v3/calendars/{}/events", escape(calendar));
    Ok(match id {
        Some(key) => format!("{base}/{}", escape(key)),
        None => base,
    })
}

impl Google {
    pub fn new(
        profile: Arc<Profile>,
        builtin: Option<Client>,
        fixture: Option<String>,
    ) -> Result<Self> {
        if let Some(base) = &fixture {
            ensure!(
                cfg!(debug_assertions) && local(&Url::parse(base)?),
                "Expected local Google fixture"
            )
        }
        Ok(Self {
            profile,
            builtin,
            http: client(fixture.is_some())?,
            fixture,
            signing: Mutex::default(),
            tokens: Mutex::default(),
            expired: Mutex::default(),
            on_expired: OnceLock::new(),
            browser: StdMutex::default(),
        })
    }
    fn endpoint(&self, host: &str, path: &str) -> String {
        match &self.fixture {
            Some(base) => format!("{base}{path}"),
            None => format!("https://{host}{path}"),
        }
    }

    async fn fetch(
        &self,
        account: &str,
        method: Method,
        path: &str,
        data: Option<&Value>,
        etag: Option<&str>,
    ) -> Result<reqwest::Response> {
        let url = if let Some(rest) = path.strip_prefix("/people/") {
            if self.fixture.is_some() {
                self.endpoint("", path)
            } else {
                self.endpoint("people.googleapis.com", &format!("/{rest}"))
            }
        } else if path.starts_with("/admin/") {
            self.endpoint("admin.googleapis.com", path)
        } else {
            ensure!(path.starts_with("/calendar/v3/"), "Invalid calendar path");
            self.endpoint("www.googleapis.com", path)
        };
        let mut retry = true;
        loop {
            let token = self
                .access(account)
                .await
                .map_err(crate::network::unavailable)?;
            let mut req = self.http.request(method.clone(), &url).bearer_auth(&token);
            if let Some(value) = data {
                req = req.json(value);
            }
            if let Some(revision) = etag {
                req = req.header("If-Match", revision);
            }
            let response = req
                .send()
                .await
                .map_err(reqwest::Error::without_url)
                .context("fetch failed")?;
            if response.status() != 401 || !retry {
                // Only 204 is a finished delete. A 202 with an empty body or
                // JSON null must not be used as evidence the event is gone.
                ensure!(
                    method != Method::DELETE
                        || !response.status().is_success()
                        || response.status() == 204,
                    "Google did not confirm the delete."
                );
                return Ok(response);
            }
            self.invalidate(account, &token).await;
            retry = false;
        }
    }

    pub async fn request(
        &self,
        account: &str,
        method: Method,
        path: &str,
        data: Option<&Value>,
        etag: Option<&str>,
    ) -> Result<Value> {
        answer(self.fetch(account, method, path, data, etag).await?).await
    }

    pub async fn get(&self, account: &str, path: &str) -> Result<Value> {
        self.request(account, Method::GET, path, None, None).await
    }

    async fn pages(
        &self,
        account: &str,
        path: &str,
        key: &str,
        valid: fn(&Value) -> bool,
    ) -> Result<Page> {
        let mut rows = vec![];
        let mut next = path.to_owned();
        let mut visited = HashSet::new();
        loop {
            let mut data = self.get(account, &next).await?;
            ensure!(decode::page(&data, key), "Invalid Google response");
            // A malformed row doesn't make its siblings unreadable. Never log the data.
            if let Some(Value::Array(batch)) = data.get_mut(key) {
                let size = batch.len();
                batch.retain(valid);
                if batch.len() < size {
                    eprintln!("Left out {} unreadable Google {key}", size - batch.len());
                }
                rows.append(batch);
            }
            let cursor = text(&data, "nextPageToken");
            if cursor.is_empty() {
                return Ok(Page {
                    rows,
                    token: data["nextSyncToken"].as_str().map(str::to_string),
                    reminders: data.get("defaultReminders").map(event::popup),
                });
            }
            ensure!(visited.insert(cursor.to_string()), "Google repeated a page");
            let separator = if path.contains('?') { '&' } else { '?' };
            next = format!("{path}{separator}pageToken={}", escape(cursor));
        }
    }

    pub async fn calendars(&self, account: &str) -> Result<Vec<Value>> {
        let mut rows = self
            .pages(
                account,
                "/calendar/v3/users/me/calendarList",
                "items",
                decode::calendar,
            )
            .await?
            .rows;
        rows.sort_by_key(|e| e["primary"] != true);
        Ok(rows
            .into_iter()
            .map(|e| {
                let mut cal = json!({
                    "id":e["id"],
                    "title":e.get("summaryOverride").unwrap_or(&e["summary"]),
                    "writable":matches!(text(&e,"accessRole"), "owner" | "writer")
                });
                if e["primary"] == true {
                    cal["primary"] = json!(true)
                }
                if e["backgroundColor"].is_string() {
                    cal["color"] = e["backgroundColor"].clone()
                }
                if let Some(solutions) =
                    e["conferenceProperties"]["allowedConferenceSolutionTypes"].as_array()
                {
                    cal["canAddMeet"] = json!(solutions.iter().any(|x| x == "hangoutsMeet"))
                }
                let reminders = event::popup(&e["defaultReminders"]);
                if !items(&reminders).is_empty() {
                    cal["defaultReminders"] = reminders
                }
                cal
            })
            .collect())
    }

    pub async fn events(
        &self,
        account: &str,
        calendar: &str,
        range: Range,
        token: Option<&str>,
    ) -> Result<Page> {
        let query = if let Some(t) = token {
            format!("syncToken={}", escape(t))
        } else {
            format!(
                "timeMin={}&timeMax={}",
                escape(&iso(range.start)?),
                escape(&iso(range.end)?)
            )
        };
        self.pages(
            account,
            &format!(
                "{}?{query}&singleEvents=true&maxResults=2500&fields={}",
                events_path(calendar, None)?,
                escape(EVENT_LIST_FIELDS)
            ),
            "items",
            decode::listed_event,
        )
        .await
        .map_err(|error| {
            // A 410 invalidates a sync token, not an entire calendar or event.
            if token.is_none() && crate::network::status(&error) == Some(410) {
                anyhow::anyhow!("Google refused to list the events")
            } else {
                error
            }
        })
    }

    pub async fn busy(&self, account: &str, ids: &[&str], range: Range) -> Result<Value> {
        let data = json!({"timeMin":iso(range.start)?,"timeMax":iso(range.end)?,"items":ids.iter().map(|id|json!({"id":id})).collect::<Vec<_>>()});
        let response = self
            .request(
                account,
                Method::POST,
                "/calendar/v3/freeBusy",
                Some(&data),
                None,
            )
            .await?;
        decode::availability(response)
    }

    pub async fn rooms(&self, account: &str) -> Result<Vec<Value>> {
        let page = self
            .pages(
                account,
                "/admin/directory/v1/customer/my_customer/resources/calendars?maxResults=500",
                "items",
                decode::room,
            )
            .await?;
        Ok(page
            .rows
            .into_iter()
            .filter_map(|row| {
                let email = row["resourceEmail"].as_str()?;
                let name = row["generatedResourceName"]
                    .as_str()
                    .or(row["resourceName"].as_str())
                    .unwrap_or(email);
                Some(json!({"email":email,"name":name}))
            })
            .collect())
    }

    pub async fn contacts(&self, account: &str) -> Result<HashMap<String, String>> {
        let (people,others,directory)=tokio::join!(
            self.pages(account,"/people/v1/people/me/connections?personFields=names,emailAddresses&pageSize=1000","connections",decode::person),
            self.pages(account,"/people/v1/otherContacts?readMask=names,emailAddresses&pageSize=1000","otherContacts",decode::person),
            self.pages(account,"/people/v1/people:listDirectoryPeople?readMask=names,emailAddresses&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_CONTACT&pageSize=1000","people",decode::person)
        );
        let mut contacts = HashMap::new();
        let mut success = false;
        let mut failure = None;
        for result in [people, others, directory] {
            let page = match result {
                Ok(p) => p,
                Err(e) => {
                    failure.get_or_insert(e);
                    continue;
                }
            };
            success = true;
            for person in page.rows {
                let name = text(&person["names"][0], "displayName");
                for address in items(&person["emailAddresses"]) {
                    let email = text(address, "value").trim().to_lowercase();
                    if !email.is_empty() {
                        // Own contacts win even if the user left the name blank.
                        contacts.entry(email).or_insert_with(|| name.to_owned());
                    }
                }
            }
        }
        if !success {
            return Err(failure.context("No contacts response")?);
        }
        Ok(contacts)
    }
}
