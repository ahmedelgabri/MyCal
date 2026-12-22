pub mod changes;
mod sync;

use crate::{
    network::{self, Refusal},
    text,
};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::{Client, RequestBuilder, Response};
use roxmltree::{Document, Node};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use url::Url;

const NS: &str =
    r#"xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/""#;
const ROOT: &str = "https://caldav.icloud.com/";
const INVALID: &str = "iCloud did not return a complete calendar.";
pub const CHANGED: &str = "The iCloud event changed. Refresh it and confirm the action again.";

pub fn password(email: &str, value: &str) -> Result<String> {
    ensure!(
        email.len() <= 254
            && regex::Regex::new(r"^[^\s:@]+@[^\s:@]+$")?.is_match(email)
            && regex::Regex::new(r"(?i)^(?:[a-z]{16}|[a-z]{4}(?:-[a-z]{4}){3})$")?.is_match(value),
        "Enter the Apple Account email and a MyCal app-specific password."
    );
    let plain = value.replace('-', "");
    Ok(plain
        .as_bytes()
        .chunks_exact(4)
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
            && !regex::Regex::new(r"(?i)[\\\x00-\x20]|%(?:25)*(?:2f|5c|00)")?.is_match(href),
        "Invalid iCloud CalDAV URL."
    );
    Ok(url)
}

fn member(parent: &Url, name: &str) -> Result<Url> {
    ensure!(
        !matches!(name, "" | "." | "..")
            && regex::Regex::new(r"^(?:[a-zA-Z0-9_.!~*'()+@,:;=$&-]|%[\da-fA-F]{2})+$")?
                .is_match(name),
        INVALID
    );
    let url = checked(parent, name)?;
    ensure!(
        url.origin() == parent.origin() && url.path() == format!("{}{name}", path(parent)),
        INVALID
    );
    Ok(url)
}

fn child<'a>(node: Node<'a, 'a>, key: &str) -> Option<Node<'a, 'a>> {
    node.children().find(|c| c.has_tag_name(key))
}
fn field<'a>(node: Node<'a, 'a>, key: &str) -> Option<&'a str> {
    child(node, key)?.text()
}
fn prop<'a>(row: Node<'a, 'a>, key: &str) -> Option<Node<'a, 'a>> {
    row.children()
        .filter(|n| {
            n.has_tag_name("propstat")
                && field(*n, "status").is_some_and(|s| s.split_whitespace().nth(1) == Some("200"))
        })
        .find_map(|s| child(child(s, "prop")?, key))
}
fn href<'a>(row: Node<'a, 'a>, key: &str) -> Option<&'a str> {
    field(prop(row, key)?, "href")
}
fn has(node: Node<'_, '_>, key: &str) -> bool {
    node.descendants().any(|n| n.has_tag_name(key))
}
fn rows<'a>(doc: &'a Document<'a>) -> Result<Vec<Node<'a, 'a>>> {
    let root = doc.root_element();
    ensure!(root.has_tag_name(("DAV:", "multistatus")), INVALID);
    Ok(root
        .children()
        .filter(|n| n.has_tag_name(("DAV:", "response")))
        .collect())
}
fn privileges(row: Node<'_, '_>) -> HashSet<String> {
    let mut set = HashSet::new();
    if let Some(node) = prop(row, "current-user-privilege-set") {
        for p in node.children().filter(|n| n.has_tag_name("privilege")) {
            for right in p.children().filter(Node::is_element) {
                set.insert(right.tag_name().name().into());
            }
        }
    }
    set
}
async fn response(request: RequestBuilder) -> Result<Response> {
    Ok(request.send().await.map_err(reqwest::Error::without_url)?)
}
async fn accepted(reply: Response, expected: &[u16]) -> Result<Response> {
    let status = reply.status().as_u16();
    if !expected.contains(&status) {
        let reason = match status {
            401 => "Sign in again to iCloud.",
            412 => CHANGED,
            429 => "iCloud is busy. Try again later.",
            _ => "iCloud refused the calendar request.",
        };
        return Err(Refusal(status, reason.into()).into());
    }
    Ok(reply)
}

async fn body(mut response: Response) -> Result<String> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(reqwest::Error::without_url)?
    {
        ensure!(
            bytes.len() + chunk.len() <= 64 * 1024 * 1024,
            "iCloud response too large"
        );
        bytes.extend_from_slice(&chunk);
    }
    Ok(String::from_utf8(bytes)?)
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
            .basic_auth(&self.email, Some(&self.password)))
    }

    async fn props(
        &self,
        mut url: Url,
        fields: &str,
        depth: bool,
        discovery: bool,
    ) -> Result<(Url, String)> {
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
            if discovery && reply.status().is_redirection() {
                url = checked(
                    &url,
                    reply.headers().get("location").context(INVALID)?.to_str()?,
                )?;
                continue;
            }
            return Ok((url, body(accepted(reply, &[207]).await?).await?));
        }
        anyhow::bail!("Too many iCloud redirects")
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
                true,
            )
            .await;
        let (base, data) = match first {
            Err(e) if matches!(network::status(&e), Some(404 | 405)) => {
                dav.props(root, "<d:current-user-principal/>", false, true)
                    .await?
            }
            other => other?,
        };
        let principal = {
            let doc = Document::parse(&data)?;
            let found = rows(&doc)?
                .into_iter()
                .filter_map(|row| href(row, "current-user-principal"))
                .collect::<HashSet<_>>();
            ensure!(found.len() == 1, INVALID);
            checked(&base, found.into_iter().next().context(INVALID)?)?
        };
        ensure!(principal.path() != "/", INVALID);
        let account = format!("icloud:{}", stable(&path(&principal)));
        ensure!(
            expected.is_none_or(|id| account == id),
            "Sign in with the same iCloud account."
        );
        let (_, data) = dav
            .props(
                principal.clone(),
                "<c:calendar-home-set/><c:calendar-user-address-set/><c:schedule-outbox-URL/>",
                false,
                false,
            )
            .await?;
        let (home, addresses, outbox) = {
            let doc = Document::parse(&data)?;
            let row = rows(&doc)?
                .into_iter()
                .find(|r| {
                    field(*r, "href")
                        .and_then(|s| checked(&principal, s).ok())
                        .is_some_and(|u| path(&u) == path(&principal))
                })
                .context(INVALID)?;
            let home = checked(&principal, href(row, "calendar-home-set").context(INVALID)?)?;
            let mut addresses = HashSet::new();
            if let Some(set) = prop(row, "calendar-user-address-set") {
                for address in set
                    .children()
                    .filter(|n| n.has_tag_name("href"))
                    .filter_map(|n| n.text())
                {
                    if let Some(mail) = address.to_lowercase().strip_prefix("mailto:") {
                        addresses.insert(mail.to_owned());
                    }
                }
            }
            let outbox = href(row, "schedule-outbox-URL")
                .map(|s| checked(&principal, s))
                .transpose()?;
            (home, addresses, outbox)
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
        session.discover().await?;
        Ok(session)
    }

    async fn discover(&mut self) -> Result<()> {
        let mut send = HashSet::new();
        if let Some(url) = &self.outbox {
            if let Ok((_, xml)) = self
                .dav
                .props(url.clone(), "<d:current-user-privilege-set/>", false, false)
                .await
            {
                let doc = Document::parse(&xml)?;
                if let Some(row) = rows(&doc)?.first() {
                    send = privileges(*row)
                }
            }
        }
        let (_,xml)=self.dav.props(self.home.clone(),"<d:resourcetype/><d:displayname/><d:owner/><d:current-user-privilege-set/><d:supported-report-set/><c:supported-calendar-component-set/><a:calendar-color/>",true,false).await?;
        {
            let doc = Document::parse(&xml)?;
            for row in rows(&doc)? {
                ensure!(child(row, "status").is_none(), INVALID);
                if !has(prop(row, "resourcetype").context(INVALID)?, "calendar") {
                    continue;
                }
                if prop(row, "supported-calendar-component-set").is_some_and(|node| {
                    !node
                        .children()
                        .any(|n| n.attribute("name") == Some("VEVENT"))
                }) {
                    continue;
                }
                let mut url = checked(&self.home, field(row, "href").context(INVALID)?)?;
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
                let own = href(row, "owner")
                    .and_then(|s| checked(&self.home, s).ok())
                    .is_some_and(|u| format!("icloud:{}", stable(&path(&u))) == self.account);
                let create = can("bind");
                let delta =
                    prop(row, "supported-report-set").is_some_and(|n| has(n, "sync-collection"));
                let collection = Collection {
                    url,
                    create,
                    edit: can("write-content"),
                    remove: can("unbind"),
                    own,
                    delta,
                    invite: own && send.contains("schedule-send-invite"),
                    reply: send.contains("schedule-send-reply"),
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
                    .and_then(|v| v.get(..7))
                    .filter(|s| s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit()))
                {
                    cal["color"] = json!(color)
                }
                ensure!(self.collections.insert(id, collection).is_none(), INVALID);
                self.calendars.push(cal);
            }
        }
        for cal in &mut self.calendars {
            let c = self.collections.get_mut(text(cal, "id")).context(INVALID)?;
            // A dropped request is not a new set of calendar capabilities.
            let reply = response(self.dav.request("OPTIONS", &c.url)?).await?;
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
                c.invite &= scheduling;
                c.reply &= scheduling;
            } else {
                c.invite = false;
                c.reply = false;
            }
            cal["canInvite"] = json!(c.invite && c.create);
            cal["canMove"] = json!(c.movable && c.create);
        }
        Ok(())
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
