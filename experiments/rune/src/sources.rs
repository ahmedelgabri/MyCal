//! The calendars of the window: their groups in the sidebar, their order, names and colors. As
//! `src/renderer/sources.ts` and `sidebar-order.ts`.

use std::collections::{BTreeMap, HashMap};

use crate::model::{Account, Accounts, Calendar, Feed, SourceError, is_mac};
use crate::theme::{FALLBACK_COLOR, PALETTE};

/// A calendar in a list to choose from.
#[derive(Clone, Debug, PartialEq)]
pub struct Choice {
    pub id: String,
    pub title: String,
    /// The account's mail address, or the host of a link. Empty for another person's calendar: it is
    /// named by its address already.
    pub account: String,
    /// "Google", "iCloud" or "From a link".
    pub from: &'static str,
    pub color: String,
    pub writable: bool,
    pub can_invite: bool,
    pub can_move: bool,
    pub can_add_meet: Option<bool>,
    /// An account's main calendar: the only one that takes out of office and the like.
    pub primary: bool,
    /// Another person's calendar, and whether it is kept.
    pub person: Option<bool>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Group {
    Account {
        account: Account,
        calendars: Vec<String>,
    },
    People(Vec<String>),
    Feeds(Vec<String>),
}

impl Group {
    pub fn key(&self) -> String {
        match self {
            Self::Account { account, .. } => format!("account:{}", account.id),
            Self::People(_) => "people".into(),
            Self::Feeds(_) => "feeds".into(),
        }
    }

    pub fn calendars(&self) -> &[String] {
        match self {
            Self::Account { calendars, .. } | Self::People(calendars) | Self::Feeds(calendars) => {
                calendars
            }
        }
    }
}

/// The lists as the backend gave them, and what follows from them. `None` until the first answer.
#[derive(Default)]
pub struct Sources {
    pub accounts: Option<Accounts>,
    pub feeds: Option<Vec<Feed>>,
    /// What went wrong for a calendar in the last load of events.
    pub event_errors: Vec<SourceError>,
    pub groups: Vec<Group>,
    /// Every calendar, in the order of the sidebar.
    pub all: Vec<Choice>,
    places: HashMap<String, usize>,
    /// Colors of the last start, for the events that show before the lists are there.
    remembered: BTreeMap<String, String>,
}

/// What the user gave a place comes first, in that order. The rest follows as it was.
fn in_order<T>(items: &mut [T], key: impl Fn(&T) -> String, order: &[String]) {
    items.sort_by_key(|item| {
        order
            .iter()
            .position(|moved| *moved == key(item))
            .unwrap_or(order.len())
    });
}

/// `keys` with one key moved to just before, or just after, another.
pub fn moved(keys: &[String], key: &str, target: &str, after: bool) -> Vec<String> {
    let mut rest: Vec<String> = keys.iter().filter(|other| *other != key).cloned().collect();
    let at = rest
        .iter()
        .position(|other| other == target)
        .map_or(rest.len(), |at| at + usize::from(after));
    rest.insert(at, key.into());
    rest
}

/// The calendars of one account together, the accounts in the order they first come.
pub fn by_account(mut calendars: Vec<&Choice>) -> Vec<&Choice> {
    let mut accounts: Vec<&str> = vec![];
    for choice in &calendars {
        if !accounts.contains(&choice.account.as_str()) {
            accounts.push(&choice.account);
        }
    }
    calendars.sort_by_key(|choice| accounts.iter().position(|one| *one == choice.account));
    calendars
}

fn color_for(index: usize) -> String {
    PALETTE[index % PALETTE.len()].into()
}

fn choice(account: &Account, calendar: &Calendar, fallback: usize) -> Choice {
    Choice {
        id: calendar.id.clone(),
        title: calendar.title.clone(),
        account: if calendar.person.is_some() {
            String::new()
        } else {
            account.email.clone()
        },
        from: account.provider.label(),
        color: calendar
            .color
            .clone()
            .unwrap_or_else(|| color_for(fallback)),
        writable: calendar.writable,
        can_invite: calendar.can_invite,
        can_move: calendar.can_move,
        can_add_meet: calendar.can_add_meet,
        primary: calendar.primary,
        person: calendar.person.as_ref().map(|person| person.saved),
    }
}

impl Sources {
    pub fn new(remembered: BTreeMap<String, String>) -> Self {
        Self {
            remembered,
            ..Self::default()
        }
    }

    /// Works out the groups, names and colors again, after a new list or a new order.
    pub fn arrange(&mut self, order: &[String]) {
        let accounts = self
            .accounts
            .as_ref()
            .map(|list| list.accounts.as_slice())
            .unwrap_or_default();
        let feeds = self.feeds.as_deref().unwrap_or_default();
        let mut choices = vec![];
        let (mut people, mut groups) = (vec![], vec![]);
        // Each person looked up takes the next palette color after the accounts.
        let mut person = accounts.len();
        for (index, account) in accounts.iter().enumerate() {
            let mut own = vec![];
            for calendar in &account.calendars {
                let is_person = calendar.person.is_some();
                choices.push(choice(
                    account,
                    calendar,
                    if is_person { person } else { index },
                ));
                person += usize::from(is_person);
                if is_person { &mut people } else { &mut own }.push(calendar.id.clone());
            }
            in_order(&mut own, Clone::clone, order);
            groups.push(Group::Account {
                account: account.clone(),
                calendars: own,
            });
        }
        in_order(&mut people, Clone::clone, order);
        let mut links = vec![];
        for (index, feed) in feeds.iter().enumerate() {
            links.push(feed.id.clone());
            choices.push(Choice {
                id: feed.id.clone(),
                title: feed.title.clone(),
                account: feed.host.clone(),
                from: "From a link",
                color: feed
                    .color
                    .clone()
                    .unwrap_or_else(|| color_for(accounts.len() + index)),
                writable: false,
                can_invite: false,
                can_move: false,
                can_add_meet: None,
                primary: false,
                person: None,
            });
        }
        in_order(&mut links, Clone::clone, order);
        if !people.is_empty() {
            groups.push(Group::People(people));
        }
        if !links.is_empty() {
            groups.push(Group::Feeds(links));
        }
        in_order(&mut groups, Group::key, order);
        self.places = groups
            .iter()
            .flat_map(Group::calendars)
            .enumerate()
            .map(|(at, id)| (id.clone(), at))
            .collect();
        choices.sort_by_key(|choice| self.places.get(&choice.id).copied());
        self.all = choices;
        self.groups = groups;
    }

    /// The colors to remember for the next start, once every list is there.
    pub fn colors(&self) -> Option<BTreeMap<String, String>> {
        self.accounts.as_ref().and(self.feeds.as_ref())?;
        Some(
            self.all
                .iter()
                .map(|choice| (choice.id.clone(), choice.color.clone()))
                .collect(),
        )
    }

    pub fn find(&self, id: &str) -> Option<&Choice> {
        self.places.get(id).and_then(|at| self.all.get(*at))
    }

    pub fn color_of(&self, id: &str) -> &str {
        let known = self
            .find(id)
            .map(|choice| &choice.color)
            .or_else(|| self.remembered.get(id));
        known.map_or(FALLBACK_COLOR, String::as_str)
    }

    /// A calendar's place in the sidebar: the lower, the further up.
    pub fn order_of(&self, id: &str) -> Option<usize> {
        self.places.get(id).copied()
    }

    pub fn title_of(&self, id: &str) -> &str {
        self.find(id).map_or("Calendar", |choice| &choice.title)
    }

    pub fn writable(&self) -> impl Iterator<Item = &Choice> {
        self.all.iter().filter(|choice| choice.writable)
    }

    pub fn accounts(&self) -> &[Account] {
        self.accounts
            .as_ref()
            .map(|list| list.accounts.as_slice())
            .unwrap_or_default()
    }

    pub fn has_google(&self) -> bool {
        self.accounts()
            .iter()
            .any(|account| account.provider == crate::model::Provider::Google)
    }

    /// What is wrong with an account or a calendar, from both lists of errors.
    pub fn errors(&self) -> impl Iterator<Item = &SourceError> {
        let listed = self.accounts.iter().flat_map(|list| &list.errors);
        listed
            .chain(&self.event_errors)
            .filter(|error| !is_mac(&error.source_id))
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use serde_json::json;

    pub fn accounts() -> Accounts {
        serde_json::from_value(json!({ "accounts": [
            { "id": "google:a", "provider": "google", "email": "a@example.org", "calendars": [
                { "id": "google:a/work", "title": "Work", "color": "#3257d6", "writable": true, "primary": true, "canInvite": true },
                { "id": "google:a/holidays", "title": "Holidays" },
                { "id": "google:a/sam", "title": "sam@example.org", "person": { "saved": true } },
            ] },
            { "id": "icloud:b", "provider": "icloud", "email": "b@example.org", "calendars": [
                { "id": "icloud:b/home", "title": "Home", "writable": true },
            ] },
        ], "errors": [] }))
        .unwrap()
    }

    #[test]
    fn calendars_stand_in_the_order_the_user_gave_them() {
        let mut sources = Sources {
            accounts: Some(accounts()),
            ..Sources::default()
        };
        sources.arrange(&[]);
        let ids = |sources: &Sources| {
            sources
                .all
                .iter()
                .map(|choice| choice.id.clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            ids(&sources),
            [
                "google:a/work",
                "google:a/holidays",
                "icloud:b/home",
                "google:a/sam"
            ]
        );
        assert_eq!(
            (
                sources.color_of("google:a/holidays"),
                sources.color_of("google:a/sam")
            ),
            (PALETTE[0], PALETTE[2])
        );
        sources.arrange(&[
            "icloud:b".into(),
            "account:icloud:b".into(),
            "google:a/holidays".into(),
        ]);
        assert_eq!(
            ids(&sources),
            [
                "icloud:b/home",
                "google:a/holidays",
                "google:a/work",
                "google:a/sam"
            ]
        );
        assert_eq!(sources.color_of("gone"), FALLBACK_COLOR);
        assert!(sources.colors().is_none(), "the links are not read yet");
    }

    #[test]
    fn a_moved_calendar_goes_to_the_side_it_was_dropped_on() {
        let keys = ["a", "b", "c"].map(String::from);
        assert_eq!(moved(&keys, "a", "c", true), ["b", "c", "a"]);
        assert_eq!(moved(&keys, "c", "a", false), ["c", "a", "b"]);
    }
}
