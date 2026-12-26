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

/// Text with its web links: the text, and the address of a part that is one. Only http and https: the
/// text comes from other people.
pub fn linked(text: &str) -> Vec<(&str, bool)> {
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
            parts.push((&text[at..found.start()], false));
        }
        parts.push((url, true));
        at = found.start() + url.len();
    }
    if at < text.len() {
        parts.push((&text[at..], false));
    }
    parts
}

/// A description from Google can be HTML: the words of it, with its line breaks.
pub fn plain(description: &str) -> String {
    static BREAK: LazyLock<Regex> =
        LazyLock::new(|| regex(r"(?i)<br\s*/?>|</(?:p|div|li|h\d|tr)>"));
    static ITEM: LazyLock<Regex> = LazyLock::new(|| regex(r"(?i)<li[^>]*>"));
    static TAG: LazyLock<Regex> = LazyLock::new(|| regex(r"</?[a-zA-Z][^>]*>"));
    if !TAG.is_match(description) && !description.contains('&') {
        return description.trim().to_owned();
    }
    let text = BREAK.replace_all(description, "\n");
    let text = ITEM.replace_all(&text, "• ");
    let text = TAG.replace_all(&text, "");
    let named = [
        ("&nbsp;", " "),
        ("&lt;", "<"),
        ("&gt;", ">"),
        ("&quot;", "\""),
        ("&#39;", "'"),
        ("&amp;", "&"),
    ];
    let text = named
        .iter()
        .fold(text.into_owned(), |text, (from, to)| text.replace(from, to));
    text.trim().to_owned()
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
        assert_eq!(
            parts,
            [
                ("See ", false),
                ("https://example.com/a_(b)", true),
                (". Then (", false),
                ("http://x.org/", true),
                (").", false)
            ]
        );
        assert_eq!(
            plain("<p>One &amp; two</p><ul><li>Three</li></ul>"),
            "One & two\n• Three"
        );
    }
}
