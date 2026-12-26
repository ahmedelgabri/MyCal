pub mod changes;
#[cfg(test)]
mod regression;
mod series;
mod sync;
pub use sync::Report;

use crate::{
    ics::{Calendar, Event, Property},
    network::{self, Refusal},
    text,
};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use futures_util::{stream, StreamExt};
use reqwest::{Client, RequestBuilder, Response};
use roxmltree::{Document, Node};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    sync::LazyLock,
};
use url::Url;

const NS: &str =
    r#"xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/""#;
const ROOT: &str = "https://caldav.icloud.com/";
const INVALID: &str = "iCloud returned an incomplete or invalid calendar response.";
pub const CHANGED: &str = "The iCloud event changed. Refresh it and confirm the action again.";

pub fn password(email: &str, value: &str) -> Result<String> {
    ensure!(
        value.is_ascii()
            && email.encode_utf16().count() <= 254
            && regex::Regex::new(r"^[^\s:@]+@[^\s:@]+$")?.is_match(email)
            && regex::Regex::new(r"(?i)^(?:[a-z]{16}|[a-z]{4}(?:-[a-z]{4}){3})$")?.is_match(value),
        "Enter the Apple Account email and a MyCal app-specific password."
    );
    let plain = value.replace('-', "");
    Ok(plain
        .as_bytes()
        .as_chunks::<4>()
        .0
        .iter()
        .map(|part| std::str::from_utf8(part).unwrap())
        .collect::<Vec<_>>()
        .join("-"))
}

pub fn strong(tag: &str) -> bool {
    tag.len() > 2
        && tag.starts_with('"')
        && tag.ends_with('"')
        && tag.as_bytes()[1..tag.len() - 1]
            .iter()
            .all(|&b| b == 33 || (35..=126).contains(&b))
}

fn stable(path: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(path.as_bytes()))
}
fn path(url: &Url) -> String {
    format!("{}/", url.path().trim_end_matches('/'))
}

fn checked(base: &Url, href: &str) -> Result<Url> {
    static UNSAFE: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new(r"(?i)[\\\x00-\x20]|%(?:25)*(?:2f|5c|00)").unwrap());
    ensure!(!href.is_empty(), "Invalid iCloud CalDAV URL.");
    let url = base.join(href)?;
    let host = url.host_str().unwrap_or_default();
    let partition = host
        .strip_prefix('p')
        .and_then(|s| s.strip_suffix("-caldav.icloud.com"))
        .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()));
    ensure!(
        (host == "caldav.icloud.com" || partition)
            && url.scheme() == "https"
            && url.port().is_none()
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
            && !UNSAFE.is_match(href),
        "Invalid iCloud CalDAV URL."
    );
    Ok(url)
}

fn valid_name(name: &str) -> bool {
    static NAME: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"^(?:[a-zA-Z0-9_.!~*'()+@,:;=$&-]|%[0-9a-fA-F]{2})+$").unwrap()
    });
    !matches!(name, "." | "..") && NAME.is_match(name)
}

fn split_event_id(id: &str) -> Result<(&str, Option<&str>)> {
    static SLOT: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}(?:T[0-9]{2}:[0-9]{2}:[0-9]{2}\.000Z)?$")
            .unwrap()
    });
    let (name, key) = id.split_once('/').map_or((id, None), |(n, k)| (n, Some(k)));
    ensure!(
        valid_name(name) && key.is_none_or(|k| SLOT.is_match(k)),
        INVALID
    );
    Ok((name, key))
}

fn member(parent: &Url, name: &str) -> Result<Url> {
    ensure!(valid_name(name), INVALID);
    let url = checked(parent, &format!("{}{name}", path(parent)))?;
    ensure!(
        url.origin() == parent.origin() && url.path() == format!("{}{name}", path(parent)),
        INVALID
    );
    Ok(url)
}

const DAV: &str = "DAV:";
const CALDAV: &str = "urn:ietf:params:xml:ns:caldav";
fn namespace(key: &str) -> &'static str {
    match key {
        "calendar"
        | "calendar-data"
        | "calendar-home-set"
        | "calendar-user-address-set"
        | "schedule-inbox-URL"
        | "schedule-outbox-URL"
        | "supported-calendar-component-set" => CALDAV,
        "calendar-color" => "http://apple.com/ns/ical/",
        _ => DAV,
    }
}
fn child<'a>(node: Node<'a, 'a>, key: &str) -> Option<Node<'a, 'a>> {
    node.children()
        .find(|c| c.has_tag_name((namespace(key), key)))
}
fn field<'a>(node: Node<'a, 'a>, key: &str) -> Option<&'a str> {
    child(node, key)?.text().map(str::trim)
}
fn status(node: Node<'_, '_>) -> Result<u16> {
    static STATUS: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"^HTTP/[0-9](?:\.[0-9])?\s+([0-9]{3})(?:\s|$)").unwrap()
    });
    Ok(STATUS
        .captures(field(node, "status").context(INVALID)?)
        .context(INVALID)?[1]
        .parse()?)
}
fn successful(group: Node<'_, '_>) -> bool {
    status(group).is_ok_and(|code| (200..300).contains(&code))
}
fn complete(row: Node<'_, '_>) -> bool {
    row.children()
        .filter(|n| n.has_tag_name((DAV, "propstat")))
        .all(successful)
}
fn prop<'a>(row: Node<'a, 'a>, key: &str) -> Option<Node<'a, 'a>> {
    row.children()
        .filter(|n| n.has_tag_name((DAV, "propstat")) && successful(*n))
        .find_map(|s| child(child(s, "prop")?, key))
}
fn hrefs<'a>(row: Node<'a, 'a>, key: &str) -> Vec<&'a str> {
    prop(row, key)
        .into_iter()
        .flat_map(|node| node.children())
        .filter(|n| n.has_tag_name((DAV, "href")))
        .map(|n| n.text().unwrap_or_default().trim())
        .collect()
}
fn rows<'a>(doc: &'a Document<'a>) -> Result<Vec<Node<'a, 'a>>> {
    let root = doc.root_element();
    ensure!(
        root.has_tag_name((DAV, "multistatus")) && child(root, "error").is_none(),
        INVALID
    );
    ensure!(
        root.children()
            .filter(|n| n.has_tag_name((DAV, "sync-token")))
            .count()
            <= 1,
        INVALID
    );
    let mut found = vec![];
    for row in root
        .children()
        .filter(|n| n.has_tag_name((DAV, "response")))
    {
        ensure!(
            child(row, "error").is_none()
                && field(row, "href").is_some_and(|s| !s.is_empty())
                && row
                    .children()
                    .filter(|n| n.has_tag_name((DAV, "href")))
                    .count()
                    == 1,
            INVALID
        );
        if child(row, "status").is_some() {
            status(row)?;
        }
        let mut keys = HashSet::new();
        for group in row.children().filter(|n| n.has_tag_name((DAV, "propstat"))) {
            let properties = child(group, "prop").context(INVALID)?;
            if (200..300).contains(&status(group)?) {
                for p in properties.children().filter(Node::is_element) {
                    ensure!(
                        keys.insert((p.tag_name().namespace(), p.tag_name().name())),
                        INVALID
                    );
                }
            }
        }
        found.push(row);
    }
    Ok(found)
}
fn privileges(row: Node<'_, '_>) -> HashSet<String> {
    let mut set = HashSet::new();
    if let Some(node) = prop(row, "current-user-privilege-set") {
        for p in node
            .children()
            .filter(|n| n.has_tag_name((DAV, "privilege")))
        {
            for right in p.children().filter(Node::is_element) {
                let tag = right.tag_name();
                let expected = if tag.name().starts_with("schedule-") {
                    CALDAV
                } else {
                    DAV
                };
                if tag.namespace() == Some(expected) {
                    set.insert(tag.name().into());
                }
            }
        }
    }
    set
}
fn row_at<'a>(doc: &'a Document<'a>, url: &Url) -> Result<Node<'a, 'a>> {
    let found = rows(doc)?;
    ensure!(
        found.len() == 1 && child(found[0], "status").is_none(),
        INVALID
    );
    let actual = checked(url, field(found[0], "href").context(INVALID)?)?;
    ensure!(
        actual.origin() == url.origin() && path(&actual) == path(url),
        INVALID
    );
    Ok(found[0])
}

fn outbox_permissions(xml: &str, url: &Url) -> Result<HashSet<String>> {
    let doc = Document::parse(xml)?;
    Ok(privileges(row_at(&doc, url)?))
}

fn meeting(calendar: &Calendar) -> bool {
    calendar
        .events
        .iter()
        .any(|e| e.prop("ORGANIZER").is_some() || e.prop("ATTENDEE").is_some())
}

fn address_key(base: &Url, value: &str) -> Option<String> {
    static MAIL: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new(r"(?i)^mailto:[^\s<>@:;,]+@[^\s<>@:;,]+$").unwrap());
    if MAIL.is_match(value) {
        return Some(value[7..].to_lowercase());
    }
    if !value.starts_with('/') && !value.starts_with("https://") {
        return None;
    }
    Some(format!("principal:{}", path(&checked(base, value).ok()?)))
}

fn server_agent(p: &Property) -> bool {
    matches!(p.param("SCHEDULE-AGENT"), "" | "SERVER")
}

async fn response(request: RequestBuilder) -> Result<Response> {
    Ok(request.send().await.map_err(reqwest::Error::without_url)?)
}
async fn accepted(reply: Response, expected: &[u16]) -> Result<Response> {
    let status = reply.status().as_u16();
    if !expected.contains(&status) {
        let reason = match status {
            401 => "iCloud did not accept the app-specific password.",
            412 => CHANGED,
            429 => "iCloud is busy. Try again later.",
            _ => "iCloud refused the calendar request.",
        };
        return Err(Refusal(status, reason.into()).into());
    }
    Ok(reply)
}

async fn body(response: Response) -> Result<String> {
    capped(response, 24 * 1024 * 1024).await
}
async fn capped(response: Response, max: usize) -> Result<String> {
    Ok(String::from_utf8(network::read(response, max).await?)?)
}

struct Dav {
    http: Client,
    fixture: Option<Url>,
    email: String,
    password: String,
}

impl Dav {
    fn request(&self, method: &str, url: &Url) -> Result<RequestBuilder> {
        let mut target = checked(&Url::parse(ROOT)?, url.as_str())?;
        if let Some(local) = &self.fixture {
            target = local.clone();
            target.set_path(url.path());
        }
        Ok(self
            .http
            .request(method.parse()?, target)
            .timeout(std::time::Duration::from_secs(if method == "REPORT" {
                60
            } else {
                20
            }))
            .basic_auth(&self.email, Some(&self.password)))
    }

    async fn props(&self, mut url: Url, fields: &str, depth: bool) -> Result<(Url, String)> {
        for _ in 0..=5 {
            let reply = response(
                self.request("PROPFIND", &url)?
                    .header("Depth", if depth { "1" } else { "0" })
                    .header("Content-Type", "application/xml; charset=utf-8")
                    .body(format!(
                        "<d:propfind {NS}><d:prop>{fields}</d:prop></d:propfind>"
                    )),
            )
            .await?;
            if matches!(reply.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
                url = checked(
                    &url,
                    reply.headers().get("location").context(INVALID)?.to_str()?,
                )?;
                continue;
            }
            return Ok((url, body(accepted(reply, &[207]).await?).await?));
        }
        anyhow::bail!("Too many iCloud CalDAV redirects.")
    }
}

pub struct Session {
    dav: Dav,
    pub account: String,
    addresses: HashSet<String>,
    home: Url,
    outbox: Option<Url>,
    pub collections: HashMap<String, Collection>,
    pub calendars: Vec<Value>,
}
#[derive(Clone)]
pub struct Collection {
    url: Url,
    pub create: bool,
    pub edit: bool,
    pub remove: bool,
    pub own: bool,
    pub delta: bool,
    pub invite: bool,
    pub reply: bool,
    pub movable: bool,
}

impl Session {
    pub async fn connect(
        email: &str,
        secret: &str,
        expected: Option<&str>,
        fixture: Option<Url>,
    ) -> Result<Self> {
        if let Some(url) = &fixture {
            ensure!(
                cfg!(debug_assertions) && network::local(url),
                "Expected local iCloud fixture"
            )
        }
        let dav = Dav {
            http: network::client(fixture.is_some())?,
            fixture,
            email: email.into(),
            password: secret.into(),
        };
        let root = Url::parse(ROOT)?;
        let first = dav
            .props(
                root.join(".well-known/caldav")?,
                "<d:current-user-principal/>",
                false,
            )
            .await;
        let (base, data) = match first {
            Err(e) if matches!(network::status(&e), Some(404 | 405)) => {
                dav.props(root, "<d:current-user-principal/>", false)
                    .await?
            }
            other => other?,
        };
        let principal = {
            let doc = Document::parse(&data)?;
            let mut found = HashSet::new();
            for row in rows(&doc)? {
                ensure!(child(row, "status").is_none(), INVALID);
                for href in hrefs(row, "current-user-principal") {
                    found.insert(checked(&base, href)?);
                }
            }
            ensure!(found.len() == 1, INVALID);
            found.into_iter().next().context(INVALID)?
        };
        ensure!(principal.path() != "/", INVALID);
        let account = format!("icloud:{}", stable(&path(&principal)));
        ensure!(
            expected.is_none_or(|id| account == id),
            "Sign in to the same iCloud account to reconnect it."
        );
        let (at, data) = dav
            .props(
                principal.clone(),
                "<c:calendar-home-set/><c:calendar-user-address-set/><c:schedule-inbox-URL/><c:schedule-outbox-URL/>",
                false,
            )
            .await?;
        ensure!(path(&at) == path(&principal), INVALID);
        let (home, addresses, inbox, outbox) = {
            let doc = Document::parse(&data)?;
            let row = row_at(&doc, &at)?;
            let resolve = |key| -> Result<Option<Url>> {
                let links = hrefs(row, key);
                ensure!(links.len() <= 1, INVALID);
                links.first().map(|link| checked(&at, link)).transpose()
            };
            let home = resolve("calendar-home-set")?.context(INVALID)?;
            let mut addresses = HashSet::from([format!("principal:{}", path(&at))]);
            for address in hrefs(row, "calendar-user-address-set") {
                if let Some(key) = address_key(&at, address) {
                    addresses.insert(key);
                }
            }
            (
                home,
                addresses,
                resolve("schedule-inbox-URL")?,
                resolve("schedule-outbox-URL")?,
            )
        };
        let mut session = Self {
            dav,
            account,
            home,
            addresses,
            outbox,
            calendars: vec![],
            collections: HashMap::new(),
        };
        session.discover(inbox).await?;
        Ok(session)
    }

    async fn discover(&mut self, inbox: Option<Url>) -> Result<()> {
        let (home,xml)=self.dav.props(self.home.clone(),"<d:resourcetype/><d:displayname/><d:owner/><d:current-user-privilege-set/><d:supported-report-set/><c:supported-calendar-component-set/><a:calendar-color/>",true).await?;
        self.home = home;
        {
            let doc = Document::parse(&xml)?;
            let mut home_rows = 0;
            for row in rows(&doc)? {
                ensure!(child(row, "status").is_none(), INVALID);
                let mut url = checked(&self.home, field(row, "href").context(INVALID)?)?;
                if url.origin() == self.home.origin() && path(&url) == path(&self.home) {
                    home_rows += 1;
                }
                if child(prop(row, "resourcetype").context(INVALID)?, "calendar").is_none()
                    || inbox
                        .iter()
                        .chain(&self.outbox)
                        .any(|b| path(b) == path(&url))
                {
                    continue;
                }
                if prop(row, "supported-calendar-component-set").is_some_and(|node| {
                    !node.children().any(|n| {
                        n.has_tag_name((CALDAV, "comp")) && n.attribute("name") == Some("VEVENT")
                    })
                }) {
                    continue;
                }
                url.set_path(&path(&url));
                let segment = url
                    .path()
                    .trim_end_matches('/')
                    .strip_prefix(&path(&self.home))
                    .context(INVALID)?;
                ensure!(
                    member(&self.home, segment)?.origin() == url.origin(),
                    INVALID
                );
                let id = stable(url.path().trim_end_matches('/'));
                let permissions = privileges(row);
                let can = |key: &str| {
                    permissions.contains("all")
                        || permissions.contains("write")
                        || permissions.contains(key)
                };
                let own = match &hrefs(row, "owner")[..] {
                    [owner] => {
                        format!("icloud:{}", stable(&path(&checked(&self.home, owner)?)))
                            == self.account
                    }
                    _ => false,
                };
                let create = can("bind");
                let delta = prop(row, "supported-report-set").is_some_and(|set| {
                    set.children()
                        .filter(|n| n.has_tag_name((DAV, "supported-report")))
                        .any(|entry| {
                            child(entry, "report")
                                .and_then(|r| child(r, "sync-collection"))
                                .is_some()
                        })
                });
                let collection = Collection {
                    url,
                    create,
                    edit: can("write-content"),
                    remove: can("unbind"),
                    own,
                    delta,
                    invite: false,
                    reply: false,
                    movable: false,
                };
                let title = prop(row, "displayname")
                    .and_then(|n| n.text())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("iCloud Calendar");
                let mut cal =
                    json!({"id":id,"title":title,"writable":create,"syncCollection":delta});
                if let Some(color) = prop(row, "calendar-color")
                    .and_then(|n| n.text())
                    .map(str::trim)
                    .filter(|s| {
                        matches!(s.len(), 7 | 9)
                            && s.starts_with('#')
                            && s[1..].bytes().all(|b| b.is_ascii_hexdigit())
                    })
                    .and_then(|v| v.get(..7))
                {
                    cal["color"] = json!(color)
                }
                ensure!(self.collections.insert(id, collection).is_none(), INVALID);
                self.calendars.push(cal);
            }
            ensure!(home_rows == 1, INVALID);
        }
        let mut send = HashSet::new();
        if let Some(url) = self
            .outbox
            .as_ref()
            .filter(|_| self.collections.values().any(|c| c.own))
        {
            match self
                .dav
                .props(url.clone(), "<d:current-user-privilege-set/>", false)
                .await
            {
                Ok((at, xml)) => send = outbox_permissions(&xml, &at)?,
                Err(e) if matches!(network::status(&e), Some(403 | 404 | 405 | 501)) => (),
                Err(e) => return Err(e),
            }
        }
        let can_send = |name: &str| {
            send.contains("all") || send.contains("schedule-send") || send.contains(name)
        };
        let mut requests = vec![];
        for cal in &self.calendars {
            let c = self.collections.get(text(cal, "id")).context(INVALID)?;
            requests.push(if c.own || c.remove {
                Some(self.dav.request("OPTIONS", &c.url)?)
            } else {
                None
            });
        }
        // Each save waits for these answers, so ask for a few at a time.
        let replies: Vec<_> = stream::iter(requests)
            .map(|request| async move { Some(response(request?).await) })
            .buffered(4)
            .collect()
            .await;
        for (cal, reply) in self.calendars.iter_mut().zip(replies) {
            let c = self.collections.get_mut(text(cal, "id")).context(INVALID)?;
            cal["canMove"] = json!(c.create);
            cal["canInvite"] = json!(false);
            let Some(reply) = reply else { continue };
            // A dropped request is not a new set of calendar capabilities.
            let reply = reply?;
            if reply.status() == 401 || reply.status().is_redirection() {
                accepted(reply, &[200]).await?;
                continue;
            }
            if reply.status().is_success() {
                let includes = |key: &str, word: &str| {
                    reply
                        .headers()
                        .get(key)
                        .and_then(|v| v.to_str().ok())
                        .is_some_and(|v| v.split(',').any(|s| s.trim() == word))
                };
                c.movable = includes("allow", "MOVE");
                let scheduling = includes("dav", "calendar-auto-schedule");
                c.invite = scheduling
                    && c.own
                    && self
                        .addresses
                        .iter()
                        .any(|s| s.contains('@') && !s.starts_with("principal:"))
                    && can_send("schedule-send-invite");
                c.reply = scheduling && c.own && can_send("schedule-send-reply");
            }
            cal["canInvite"] = json!(c.invite && c.create);
        }
        Ok(())
    }

    fn reply_identity(&self, event: &Event) -> Option<(String, String)> {
        let organizer = address_key(
            &self.home,
            &event.prop("ORGANIZER").filter(|p| server_agent(p))?.value,
        )?;
        if self.addresses.contains(&organizer) || event.cancelled() {
            return None;
        }
        let mut mine = event
            .props
            .iter()
            .filter(|p| p.name == "ATTENDEE" && self.owned(p));
        let attendee = address_key(&self.home, &mine.next().filter(|p| server_agent(p))?.value)?;
        mine.next().is_none().then_some((organizer, attendee))
    }

    fn owned(&self, property: &Property) -> bool {
        address_key(&self.home, &property.value).is_some_and(|s| self.addresses.contains(&s))
    }

    fn can_reply(&self, calendar: &Calendar, event: &Event) -> bool {
        self.reply_identity(event)
            .is_some_and(|id| calendar.master().and_then(|e| self.reply_identity(e)) == Some(id))
    }

    pub fn collection(&self, source: &str) -> Result<&Collection> {
        let (account, id) = source.split_once('/').context(INVALID)?;
        ensure!(account == self.account, "Wrong iCloud account");
        self.collections.get(id).context("Unknown iCloud calendar")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_dav_partitions_and_direct_members_can_receive_credentials() -> Result<()> {
        let root = Url::parse("https://p42-caldav.icloud.com/123/calendar/")?;
        for next in [
            "https://caldav.icloud.com.example.test/",
            "https://user@caldav.icloud.com",
            "http://caldav.icloud.com/",
            "https://p1-caldav.icloud.com:8080/",
            "/x%252fy",
        ] {
            assert!(checked(&root, next).is_err())
        }
        for name in ["..", "%2e%2e", "a/b", "a%5cb", "x?y"] {
            assert!(member(&root, name).is_err())
        }
        assert!(member(&root, "item.ics").is_ok());
        assert_eq!(
            password("user@example.test", "abcdefghijklmnop")?,
            "abcd-efgh-ijkl-mnop"
        );
        Ok(())
    }
}
