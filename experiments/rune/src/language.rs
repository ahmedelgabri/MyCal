//! Dates in words, in the language of the Mac, as Chromium writes them for MyCal. English is written
//! here, so that it is the same to the letter; macOS writes the other languages.

use std::sync::LazyLock;

use chrono::{NaiveDate, NaiveDateTime};
use chrono_tz::Tz;

use crate::dates::midnight;

/// What of a date is written: the parts for macOS, and the same in English.
#[derive(Clone, Copy, Debug)]
pub struct Form(&'static str, &'static str);

pub const WEEKDAY: Form = Form("EEEE", "%A");
pub const SHORT_WEEKDAY: Form = Form("EEE", "%a");
pub const NARROW_WEEKDAY: Form = Form("EEEEE", "%a");
pub const MONTH: Form = Form("MMMM", "%B");
pub const SHORT_MONTH: Form = Form("MMM", "%b");
pub const MONTH_AND_YEAR: Form = Form("yMMMM", "%B %Y");
pub const SHORT_MONTH_AND_YEAR: Form = Form("yMMM", "%b %Y");
pub const DAY: Form = Form("MMMd", "%b %-d");
pub const LONG_DAY: Form = Form("MMMMd", "%B %-d");
pub const WEEKDAY_AND_DAY: Form = Form("EEEMMMd", "%a, %b %-d");
pub const LONG_WEEKDAY_AND_DAY: Form = Form("EEEEMMMd", "%A, %b %-d");
pub const DATE: Form = Form("yMMMd", "%b %-d, %Y");
pub const LONG_DATE: Form = Form("yMMMMd", "%B %-d, %Y");
pub const FULL_DATE: Form = Form("yMMMMEEEEd", "%A, %B %-d, %Y");
pub const TIME: Form = Form("HHmm", "%H:%M");
pub const TIME_12: Form = Form("hmm", "%-I:%M %p");
pub const HOUR_12: Form = Form("h", "%-I %p");

/// The languages of Electron, by the names of its folders: MyCal takes the nearest of these.
const LANGUAGES: [&str; 55] = [
    "af", "am", "ar", "bg", "bn", "ca", "cs", "da", "de", "el", "en", "en_GB", "es", "es_419",
    "et", "fa", "fi", "fil", "fr", "gu", "he", "hi", "hr", "hu", "id", "it", "ja", "kn", "ko",
    "lt", "lv", "ml", "mr", "ms", "nb", "nl", "pl", "pt_BR", "pt_PT", "ro", "ru", "sk", "sl", "sr",
    "sv", "sw", "ta", "te", "th", "tr", "uk", "ur", "vi", "zh_CN", "zh_TW",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Language(&'static str);

const ENGLISH: Language = Language("en");

/// The language of the Mac. The tests speak English on every Mac.
pub fn here() -> Language {
    static HERE: LazyLock<Language> = LazyLock::new(|| {
        let nearest = mycal::native::language(&LANGUAGES);
        let known = LANGUAGES.into_iter().find(|name| *name == nearest);
        known.map_or(ENGLISH, Language)
    });
    if cfg!(test) { ENGLISH } else { *HERE }
}

pub fn day(day: NaiveDate, form: Form) -> String {
    here().write(midnight(day), form)
}

/// What Chromium calls the parts of its month: "Today", "Clear", and the months to choose, after and before.
pub fn date_labels() -> [&'static str; 5] {
    static LABELS: LazyLock<[&'static str; 5]> = LazyLock::new(|| {
        let own = |name: &str| {
            let mut lines = include_str!("../assets/date-labels.txt").lines();
            lines.find_map(|line| line.strip_prefix(name)?.strip_prefix('|'))
        };
        let line = own(here().0).or_else(|| own("en")).unwrap_or_default();
        let mut parts = line.split('|');
        std::array::from_fn(|_| parts.next().unwrap_or_default())
    });
    *LABELS
}

/// The day that weeks start with in the region of this Mac, where 0 is Sunday. The month of a date field
/// has it from there, and not from the settings of MyCal.
pub fn first_weekday() -> u32 {
    if cfg!(test) {
        1
    } else {
        mycal::native::first_weekday()
    }
}

impl Language {
    pub fn write(self, at: NaiveDateTime, Form(parts, english): Form) -> String {
        if self == ENGLISH {
            at.format(english).to_string()
        } else {
            self.ask(parts, "UTC", at, None)
        }
    }

    /// What the two ends share is said once. English has its ranges where they are used.
    pub fn range(
        self,
        parts: &str,
        start: NaiveDateTime,
        end: NaiveDateTime,
        english: impl FnOnce() -> String,
    ) -> String {
        if self == ENGLISH {
            english()
        } else {
            self.ask(parts, "UTC", start, Some(end))
        }
    }

    /// The short name of a time zone at a moment in UTC, or `None` for English.
    pub fn zone(self, zone: Tz, at: NaiveDateTime) -> Option<String> {
        (self != ENGLISH).then(|| self.ask("z", zone.name(), at, None))
    }

    /// "A", "A and B", "A, B, and C".
    pub fn list(self, items: &[&str]) -> String {
        if self != ENGLISH {
            return mycal::native::list(self.0, items);
        }
        match items {
            [] => String::new(),
            [one] => (*one).into(),
            [one, two] => format!("{one} and {two}"),
            [first @ .., last] => format!("{}, and {last}", first.join(", ")),
        }
    }

    /// Whether the day comes before the month, as in 18/11.
    pub fn day_first(self) -> bool {
        if self == ENGLISH {
            return false;
        }
        let day = NaiveDate::from_ymd_opt(2026, 11, 18).unwrap_or_default();
        let written = self.ask("yMd", "UTC", midnight(day), None);
        match (written.find("18"), written.find("11")) {
            (Some(day), Some(month)) => day < month,
            _ => false,
        }
    }

    fn ask(
        self,
        parts: &str,
        zone: &str,
        start: NaiveDateTime,
        end: Option<NaiveDateTime>,
    ) -> String {
        let seconds = |at: NaiveDateTime| at.and_utc().timestamp();
        mycal::native::words(self.0, parts, zone, seconds(start), end.map(seconds))
    }
}

/// The letter of a weekday.
pub fn narrow_weekday(date: NaiveDate) -> String {
    let mut name = day(date, NARROW_WEEKDAY);
    if here() == ENGLISH {
        name.truncate(1);
    }
    name
}

/// The name of a weekday, where 0 is Sunday.
pub fn weekday_as(at: u32, form: Form) -> String {
    // November 1, 2026 is a Sunday.
    let date = NaiveDate::from_ymd_opt(2026, 11, 1 + at % 7);
    day(date.unwrap_or_default(), form)
}

static WEEKDAYS: LazyLock<[String; 7]> =
    LazyLock::new(|| [0, 1, 2, 3, 4, 5, 6].map(|at| weekday_as(at, WEEKDAY)));

/// The full name of a weekday, where 0 is Sunday.
pub fn weekday(day: u32) -> &'static str {
    &WEEKDAYS[day as usize % 7]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn other_languages_have_their_own_words_and_order() {
        let day: NaiveDate = "2026-11-18".parse().unwrap();
        let (dutch, french) = (Language("nl"), Language("fr"));
        let long = |language: Language| language.write(midnight(day), FULL_DATE);
        assert_eq!(long(dutch), "woensdag 18 november 2026");
        assert_eq!(long(french), "mercredi 18 novembre 2026");
        let next = midnight(day.succ_opt().unwrap());
        let range = dutch.range("EEEMMMd", midnight(day), next, String::new);
        assert_eq!(range, "wo 18 – do 19 nov");
        assert_eq!(dutch.list(&["A", "B", "C"]), "A, B en C");
        let zone = dutch.zone(Tz::Europe__Amsterdam, midnight(day));
        assert_eq!(zone.as_deref(), Some("CET"));
        assert!(dutch.day_first() && Language("en_GB").day_first());
        assert!(!ENGLISH.day_first() && !Language("ja").day_first());
    }
}
