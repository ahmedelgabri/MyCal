mod auth;
mod event;
mod writes;
pub use event::{attendees, body, google_time, location, normalize};
pub use writes::Calendar;

use crate::{
    iso, items,
    network::{answer, client, local, status},
    profile::{Client, Profile},
    text, Range,
};
use anyhow::{ensure, Context, Result};
use reqwest::Method;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex as StdMutex},
};
use tokio::sync::Mutex;
use url::Url;

pub struct Google {
    profile: Arc<Profile>,
    builtin: Option<Client>,
    http: reqwest::Client,
    fixture: Option<String>,
    signing: Mutex<()>,
    tokens: Mutex<HashMap<String, auth::Token>>,
    expired: Mutex<HashSet<String>>,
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

pub fn events_path(calendar: &str, id: Option<&str>) -> String {
    let base = format!("/calendar/v3/calendars/{}/events", escape(calendar));
    match id {
        Some(key) => format!("{base}/{}", escape(key)),
        None => base,
    }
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
            browser: StdMutex::default(),
        })
    }
    fn endpoint(&self, host: &str, path: &str) -> String {
        match &self.fixture {
            Some(base) => format!("{base}{path}"),
            None => format!("https://{host}{path}"),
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
            let token = self.access(account).await?;
            let mut req = self.http.request(method.clone(), &url).bearer_auth(token);
            if let Some(value) = data {
                req = req.json(value);
            }
            if let Some(revision) = etag {
                req = req.header("If-Match", revision);
            }
            let response = req.send().await.map_err(reqwest::Error::without_url)?;
            if response.status() != 401 || !retry {
                return answer(response).await;
            }
            self.tokens.lock().await.remove(account);
            retry = false;
        }
    }

    pub async fn get(&self, account: &str, path: &str) -> Result<Value> {
        self.request(account, Method::GET, path, None, None).await
    }

    async fn pages(&self, account: &str, path: &str, key: &str) -> Result<Page> {
        let mut rows = vec![];
        let mut next = path.to_owned();
        let mut visited = HashSet::new();
        loop {
            let data = self.get(account, &next).await?;
            ensure!(
                data.is_object() && (data.get(key).is_none() || data[key].is_array()),
                "Invalid Google response"
            );
            rows.extend_from_slice(items(&data[key]));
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
            .pages(account, "/calendar/v3/users/me/calendarList", "items")
            .await?
            .rows;
        rows.sort_by_key(|e| e["primary"] != true);
        rows.into_iter().map(|e|{
            ensure!(!text(&e,"id").is_empty(),"Calendar without an ID");
            let mut cal=json!({"id":e["id"],"title":e.get("summaryOverride").unwrap_or(&e["summary"]),"writable":matches!(text(&e,"accessRole"),"owner"|"writer")});
            if e["primary"]==true{cal["primary"]=json!(true)}
            if e["backgroundColor"].is_string(){cal["color"]=e["backgroundColor"].clone()}
            if let Some(solutions)=e["conferenceProperties"]["allowedConferenceSolutionTypes"].as_array(){cal["canAddMeet"]=json!(solutions.iter().any(|x|x=="hangoutsMeet"))}
            let reminders=event::popup(&e["defaultReminders"]);
            if !items(&reminders).is_empty(){cal["defaultReminders"]=reminders}
            Ok(cal)
        }).collect()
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
                "{}?{query}&singleEvents=true&maxResults=2500",
                events_path(calendar, None)
            ),
            "items",
        )
        .await
    }

    pub async fn busy(&self, account: &str, ids: &[&str], range: Range) -> Result<Value> {
        let data = json!({"timeMin":iso(range.start)?,"timeMax":iso(range.end)?,"items":ids.iter().map(|id|json!({"id":id})).collect::<Vec<_>>()});
        let mut response = self
            .request(
                account,
                Method::POST,
                "/calendar/v3/freeBusy",
                Some(&data),
                None,
            )
            .await?;
        ensure!(response["calendars"].is_object(), "Missing availability");
        Ok(response["calendars"].take())
    }

    pub async fn rooms(&self, account: &str) -> Result<Vec<Value>> {
        let page = self
            .pages(
                account,
                "/admin/directory/v1/customer/my_customer/resources/calendars?maxResults=500",
                "items",
            )
            .await;
        if page
            .as_ref()
            .is_err_and(|e| matches!(status(e), Some(400 | 403 | 404)))
        {
            return Ok(vec![]);
        }
        Ok(page?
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
            self.pages(account,"/people/v1/people/me/connections?personFields=names,emailAddresses&pageSize=1000","connections"),
            self.pages(account,"/people/v1/otherContacts?readMask=names,emailAddresses&pageSize=1000","otherContacts"),
            self.pages(account,"/people/v1/people:listDirectoryPeople?readMask=names,emailAddresses&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_CONTACT&pageSize=1000","people")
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
                        let entry = contacts.entry(email).or_insert_with(String::new);
                        if entry.is_empty() {
                            *entry = name.into()
                        }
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
