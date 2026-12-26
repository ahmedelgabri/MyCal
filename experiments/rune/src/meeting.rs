//! What the details of an event show about its meeting: the app, its ID and its passcode, as
//! `src/shared/meeting.ts`. The link itself comes from the backend.

use std::sync::LazyLock;

use regex::Regex;
use serde_json::json;
use url::Url;

use crate::model::Event;

#[derive(Debug, PartialEq)]
pub struct Meeting {
    pub url: String,
    pub app: Option<&'static str>,
    /// Close to the app's brand color, for the join button.
    pub color: u32,
    /// "Code" at Google Meet, "ID" at the others, and the ID as the app writes it.
    pub id: Option<(&'static str, String)>,
    pub passcode: Option<String>,
}

fn color(app: &str) -> u32 {
    match app {
        "Google Meet" => 0x00897b,
        "Zoom" => 0x0b5cff,
        "Microsoft Teams" => 0x5b5fc7,
        "Webex" => 0x049fd9,
        "Whereby" => 0x6a5acd,
        _ => 0x34c759,
    }
}

fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a valid pattern")
}

/// The groups of digits, parted by spaces.
fn grouped(digits: &str, sizes: &[usize]) -> String {
    let mut rest = digits;
    let mut parts = vec![];
    for size in sizes.iter().copied().chain(std::iter::repeat(3)) {
        if rest.is_empty() {
            break;
        }
        let (part, after) = rest.split_at(size.min(rest.len()));
        parts.push(part);
        rest = after;
    }
    parts.join(" ")
}

/// The ID and passcode written in the invitation, which may be HTML, as Zoom and Teams write them.
fn written(invitation: &str) -> (Option<String>, Option<String>) {
    static TAG: LazyLock<Regex> = LazyLock::new(|| regex("<[^>]*>"));
    static ID: LazyLock<Regex> =
        LazyLock::new(|| regex(r"(?i)Meeting ID:?[ \u00A0]*(\d[\d \u00A0]{7,}\d)"));
    static PASSCODE: LazyLock<Regex> =
        LazyLock::new(|| regex(r"(?i)\bPass(?:code|word):[ \u00A0]*([^\s<]+)"));
    let text = TAG.replace_all(invitation, " ").replace("&nbsp;", " ");
    let id = ID
        .captures(&text)
        .map(|found| found[1].split_whitespace().collect::<Vec<_>>().join(" "));
    (
        id,
        PASSCODE.captures(&text).map(|found| found[1].to_owned()),
    )
}

pub fn of(event: &Event) -> Option<Meeting> {
    static MEET: LazyLock<Regex> = LazyLock::new(|| regex(r"(?i)^/([a-z]{3}-[a-z]{4}-[a-z]{3})$"));
    static ZOOM: LazyLock<Regex> = LazyLock::new(|| regex(r"^/[jw]/(\d{9,11})$"));
    static TEAMS: LazyLock<Regex> = LazyLock::new(|| regex(r"^/meet/(\d{9,})$"));
    let url = mycal::commands::meeting(&json!({
        "videoUrl": event.video_url, "location": event.location, "description": event.description,
    }))?;
    let app = mycal::commands::meeting_app(&url);
    let link = Url::parse(&url).ok()?;
    let invitation = format!(
        "{} {}",
        event.location.as_deref().unwrap_or_default(),
        event.description.as_deref().unwrap_or_default()
    );
    let in_path = |pattern: &Regex| {
        pattern
            .captures(link.path())
            .map(|found| found[1].to_owned())
    };
    let (id, passcode) = match app {
        Some("Google Meet") => (
            in_path(&MEET).map(|code| ("Code", code.to_lowercase())),
            None,
        ),
        Some("Zoom") => {
            let (id, passcode) = written(&invitation);
            // Zoom writes 9 digits as 3 3 3, 10 as 3 3 4, and 11 as 3 4 4.
            let own = in_path(&ZOOM).map(|digits| match digits.len() {
                9 => grouped(&digits, &[3, 3, 3]),
                10 => grouped(&digits, &[3, 3, 4]),
                _ => grouped(&digits, &[3, 4, 4]),
            });
            (own.or(id).map(|id| ("ID", id)), passcode)
        }
        // Only the newer links have them; the older ones are only in the invitation.
        Some("Microsoft Teams") => match in_path(&TEAMS) {
            Some(digits) => {
                let passcode = link
                    .query_pairs()
                    .find(|(key, _)| key == "p")
                    .map(|(_, value)| value.into_owned());
                (Some(("ID", grouped(&digits, &[]))), passcode)
            }
            None => {
                let (id, passcode) = written(&invitation);
                (id.map(|id| ("ID", id)), passcode)
            }
        },
        _ => (None, None),
    };
    Some(Meeting {
        color: app.map_or(0, color),
        url,
        app,
        id,
        passcode,
    })
}

/// A piece of a text, with the address it opens if it is a link.
#[derive(Clone, Debug, PartialEq)]
pub struct Part {
    pub text: String,
    pub url: Option<String>,
}

impl Part {
    pub fn link(text: impl Into<String>, url: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            url: Some(url.into()),
        }
    }

    fn plain(text: &str) -> Self {
        Self {
            text: text.into(),
            url: None,
        }
    }
}

/// Text with its web links. Only http and https: the text comes from other people.
pub fn linked(text: &str) -> Vec<Part> {
    static LINK: LazyLock<Regex> = LazyLock::new(|| regex(r#"\bhttps?://[^\s<>"']+"#));
    let mut parts = vec![];
    let mut at = 0;
    for found in LINK.find_iter(text) {
        let mut url = found
            .as_str()
            .trim_end_matches(['.', ',', ';', ':', '!', '?']);
        // A closing bracket stays only when the address opens one too, as in a Wikipedia link.
        while url.ends_with(')') && url.matches(')').count() > url.matches('(').count() {
            url = url[..url.len() - 1].trim_end_matches(['.', ',', ';', ':', '!', '?']);
        }
        if found.start() > at {
            parts.push(Part::plain(&text[at..found.start()]));
        }
        parts.push(Part::link(url, url));
        at = found.start() + url.len();
    }
    if at < text.len() {
        parts.push(Part::plain(&text[at..]));
    }
    parts
}

/// The characters that HTML writes with a name or a number.
fn decoded(text: &str) -> String {
    static ENTITY: LazyLock<Regex> =
        LazyLock::new(|| regex(r"&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z]+));"));
    const NAMED: [(&str, &str); 20] = [
        ("nbsp", "\u{a0}"),
        ("lt", "<"),
        ("gt", ">"),
        ("quot", "\""),
        ("apos", "'"),
        ("amp", "&"),
        ("ndash", "–"),
        ("mdash", "—"),
        ("hellip", "…"),
        ("lsquo", "‘"),
        ("rsquo", "’"),
        ("ldquo", "“"),
        ("rdquo", "”"),
        ("laquo", "«"),
        ("raquo", "»"),
        ("bull", "•"),
        ("middot", "·"),
        ("euro", "€"),
        ("copy", "©"),
        ("reg", "®"),
    ];
    ENTITY
        .replace_all(text, |found: &regex::Captures| {
            let number = |at: usize, radix| {
                let digits = found.get(at)?.as_str();
                char::from_u32(u32::from_str_radix(digits, radix).ok()?).map(String::from)
            };
            let named = || {
                let name = found.get(3)?.as_str();
                let (_, text) = NAMED.iter().find(|(known, _)| *known == name)?;
                Some((*text).to_owned())
            };
            number(1, 10)
                .or_else(|| number(2, 16))
                .or_else(named)
                .unwrap_or_else(|| found[0].to_owned())
        })
        .into_owned()
}

/// Reads HTML from start to end.
#[derive(Default)]
struct Reader {
    parts: Vec<Part>,
    /// The link that the text is in.
    link: Option<Part>,
    /// The element whose content is no text to read, such as a style sheet.
    skipped: Option<String>,
}

impl Reader {
    fn text(&mut self, text: &str) {
        if self.skipped.is_some() || text.is_empty() {
            return;
        }
        let text = decoded(text);
        match &mut self.link {
            Some(link) => link.text.push_str(&text),
            None => self.parts.extend(linked(&text)),
        }
    }

    fn end_link(&mut self) {
        if let Some(Part { text, url }) = self.link.take() {
            let shown = match text.trim() {
                "" => url.clone().unwrap_or_default(),
                text => text.to_owned(),
            };
            self.parts.push(Part { text: shown, url });
        }
    }

    fn tag(&mut self, name: String, closes: bool, rest: &str) {
        static HREF: LazyLock<Regex> =
            LazyLock::new(|| regex(r#"(?i)\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))"#));
        static SAFE: LazyLock<Regex> = LazyLock::new(|| regex(r"(?i)^(?:https?|mailto):"));
        if let Some(outer) = &self.skipped {
            if closes && *outer == name {
                self.skipped = None;
            }
        } else if !closes && ["style", "script", "noscript", "template"].contains(&name.as_str()) {
            self.skipped = Some(name);
        } else if name == "a" {
            self.end_link();
            let href = HREF.captures(rest).filter(|_| !closes).map(|found| {
                let value = (1..=3).find_map(|at| found.get(at));
                decoded(value.map_or("", |value| value.as_str()))
            });
            self.link = href
                .filter(|href| SAFE.is_match(href))
                .map(|href| Part::link("", href));
        }
    }
}

/// The text of a description from Google, which is HTML from other people: its words and line breaks,
/// and its links if they go to the web or to a mail address.
pub fn html(description: &str) -> Vec<Part> {
    static BREAK: LazyLock<Regex> = LazyLock::new(|| regex(r"(?i)<br\s*/?>|</(?:p|div|li)>"));
    static TAG: LazyLock<Regex> =
        LazyLock::new(|| regex(r"(?s)<!--.*?-->|<(/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>"));
    static BLANK: LazyLock<Regex> = LazyLock::new(|| regex(r"\n{3,}"));
    let description = BREAK.replace_all(description, "\n");
    let mut reader = Reader::default();
    let mut at = 0;
    for tag in TAG.captures_iter(&description) {
        let whole = tag.get(0).expect("a match");
        reader.text(&description[at..whole.start()]);
        at = whole.end();
        if let Some(name) = tag.get(2) {
            reader.tag(name.as_str().to_lowercase(), &tag[1] == "/", &tag[3]);
        }
    }
    reader.text(&description[at..]);
    reader.end_link();
    let mut parts = reader.parts;
    for part in parts.iter_mut().filter(|part| part.url.is_none()) {
        part.text = BLANK.replace_all(&part.text, "\n\n").into_owned();
    }
    if let Some(first) = parts.first_mut().filter(|part| part.url.is_none()) {
        first.text = first.text.trim_start().to_owned();
    }
    if let Some(last) = parts.last_mut().filter(|part| part.url.is_none()) {
        last.text.truncate(last.text.trim_end().len());
    }
    parts.retain(|part| !part.text.is_empty());
    parts
}

#[cfg(test)]
mod tests {
    use super::*;

    fn invited(location: &str, description: &str) -> Meeting {
        of(&Event {
            location: Some(location.into()),
            description: Some(description.into()),
            ..Event::default()
        })
        .unwrap()
    }

    #[test]
    fn a_meeting_names_what_a_room_asks_for() {
        let zoom = invited(
            "https://us02web.zoom.us/j/12345678901?pwd=x",
            "Passcode: 4242",
        );
        assert_eq!(
            (zoom.app, zoom.id, zoom.passcode),
            (
                Some("Zoom"),
                Some(("ID", "123 4567 8901".into())),
                Some("4242".into())
            )
        );
        let teams = invited(
            "",
            "<a href=\"https://teams.microsoft.com/meet/123456789012?p=abc\">Join</a>",
        );
        assert_eq!(
            (teams.id, teams.passcode),
            (Some(("ID", "123 456 789 012".into())), Some("abc".into()))
        );
        let meet = invited("https://meet.google.com/abc-defg-hij", "");
        assert_eq!(meet.id, Some(("Code", "abc-defg-hij".into())));
    }

    #[test]
    fn links_end_where_the_address_ends() {
        let parts = linked("See https://example.com/a_(b). Then (http://x.org/).");
        let link = |url: &str| Part::link(url, url);
        assert_eq!(
            parts,
            [
                Part::plain("See "),
                link("https://example.com/a_(b)"),
                Part::plain(". Then ("),
                link("http://x.org/"),
                Part::plain(")."),
            ]
        );
    }

    #[test]
    fn a_description_keeps_its_words_and_safe_links() {
        let read = |description: &str| {
            let parts = html(description).into_iter();
            parts
                .map(|part| (part.text, part.url.unwrap_or_default()))
                .collect::<Vec<_>>()
        };
        let own = |text: &str, url: &str| (text.to_owned(), url.to_owned());
        assert_eq!(
            read(
                "<style>p{}</style><p>One &amp; <a href=\"https://a.org/?x=1&amp;y=2\"> two </a></p>"
            ),
            [own("One & ", ""), own("two", "https://a.org/?x=1&y=2")]
        );
        assert_eq!(
            read("<a href='javascript:x()'>No</a><br><br><br><br>https://b.org."),
            [
                own("No", ""),
                own("\n\n", ""),
                own("https://b.org", "https://b.org"),
                own(".", "")
            ]
        );
    }
}
