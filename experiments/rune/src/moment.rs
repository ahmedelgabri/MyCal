//! A date or a time in parts, each typed by itself, as the date and time fields of a browser take it.

use std::sync::OnceLock;

use chrono::{Datelike, NaiveDate, NaiveTime, Timelike};
use rune::{Key, KeyEvent};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Part {
    Day,
    Month,
    Year,
    Hour24,
    Hour12,
    Minute,
    Half,
}

impl Part {
    const fn range(self) -> (u32, u32) {
        match self {
            Self::Day => (1, 31),
            Self::Month | Self::Hour12 => (1, 12),
            Self::Year => (1, 9999),
            Self::Hour24 => (0, 23),
            Self::Minute => (0, 59),
            Self::Half => (0, 1),
        }
    }

    pub const fn name(self) -> &'static str {
        match self {
            Self::Day => "Day",
            Self::Month => "Month",
            Self::Year => "Year",
            Self::Hour24 | Self::Hour12 => "Hours",
            Self::Minute => "Minutes",
            Self::Half => "AM/PM",
        }
    }

    /// What Chromium keeps room for in a time.
    pub const fn widest(self) -> &'static str {
        match self {
            Self::Hour24 => "23",
            Self::Hour12 => "12",
            Self::Minute => "59",
            _ => "PM",
        }
    }

    const fn empty(self) -> &'static str {
        match self {
            Self::Day => "dd",
            Self::Month => "mm",
            Self::Year => "yyyy",
            _ => "--",
        }
    }
}

/// How dates are written in the region of this Mac: the order of the parts and what stands between them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Order(pub [Part; 3], pub &'static str);

impl Order {
    fn of(region: &str) -> Self {
        use Part::{Day, Month, Year};
        match region {
            "US" => Self([Month, Day, Year], "/"),
            "CA" | "SE" => Self([Year, Month, Day], "-"),
            "ZA" => Self([Year, Month, Day], "/"),
            "CH" => Self([Day, Month, Year], "."),
            _ => Self([Day, Month, Year], "/"),
        }
    }

    pub fn here() -> Self {
        static HERE: OnceLock<Order> = OnceLock::new();
        *HERE.get_or_init(|| {
            let locale = std::process::Command::new("/usr/bin/defaults")
                .args(["read", "-g", "AppleLocale"])
                .output()
                .map(|answer| String::from_utf8_lossy(&answer.stdout).trim().to_owned())
                .unwrap_or_default();
            Self::of(&region(&locale))
        })
    }
}

/// The region in the name of a locale. "en_US@rg=nlzzzz" is English as in the Netherlands.
fn region(locale: &str) -> String {
    let (name, extra) = locale.split_once('@').unwrap_or((locale, ""));
    let set = extra.split(';').find_map(|one| one.strip_prefix("rg="));
    let region = set
        .and_then(|set| set.get(..2))
        .or_else(|| name.rsplit(['_', '-']).next())
        .unwrap_or("US");
    region.to_uppercase()
}

/// Where the focus goes after a key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Go {
    Stay,
    Next,
    Back,
}

/// The parts, `None` where nothing is typed yet.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Moment {
    pub parts: Vec<(Part, Option<u32>)>,
    pub between: &'static str,
}

impl Moment {
    pub fn date(day: Option<NaiveDate>, Order(parts, between): Order) -> Self {
        let value = |part| {
            day.map(|day| match part {
                Part::Day => day.day(),
                Part::Month => day.month(),
                _ => day.year().unsigned_abs(),
            })
        };
        Self {
            parts: parts.map(|part| (part, value(part))).to_vec(),
            between,
        }
    }

    pub fn time(at: NaiveTime, use_24_hour: bool) -> Self {
        let minute = (Part::Minute, Some(at.minute()));
        let parts = if use_24_hour {
            vec![(Part::Hour24, Some(at.hour())), minute]
        } else {
            let (afternoon, hour) = at.hour12();
            let half = (Part::Half, Some(u32::from(afternoon)));
            vec![(Part::Hour12, Some(hour)), minute, half]
        };
        Self {
            parts,
            between: ":",
        }
    }

    fn value(&self, wanted: Part) -> Option<u32> {
        self.parts.iter().find(|(part, _)| *part == wanted)?.1
    }

    /// The day, once every part is there and there is such a day.
    pub fn day(&self) -> Option<NaiveDate> {
        let year = i32::try_from(self.value(Part::Year)?).ok()?;
        NaiveDate::from_ymd_opt(year, self.value(Part::Month)?, self.value(Part::Day)?)
    }

    pub fn clock(&self) -> Option<NaiveTime> {
        let hour = match self.value(Part::Hour24) {
            Some(hour) => hour,
            None => self.value(Part::Hour12)? % 12 + 12 * self.value(Part::Half)?,
        };
        NaiveTime::from_hms_opt(hour, self.value(Part::Minute)?, 0)
    }

    pub fn is_date(&self) -> bool {
        self.parts.iter().any(|(part, _)| *part == Part::Year)
    }

    /// What a part shows.
    pub fn shown(&self, at: usize) -> String {
        match self.parts[at] {
            (part, None) => part.empty().into(),
            (Part::Year, Some(year)) => format!("{year:04}"),
            (Part::Half, Some(half)) => if half == 0 { "AM" } else { "PM" }.into(),
            (Part::Hour12, Some(hour)) => hour.to_string(),
            (_, Some(value)) => format!("{value:02}"),
        }
    }

    /// What stands before a part.
    pub fn before(&self, at: usize) -> &'static str {
        match self.parts[at].0 {
            _ if at == 0 => "",
            Part::Half => " ",
            _ => self.between,
        }
    }

    /// Takes a key for one part. `digits` counts those typed since the part has the focus. `None` when the
    /// key is not for this field.
    pub fn press(&mut self, at: usize, digits: &mut u32, event: &KeyEvent) -> Option<Go> {
        let (part, value) = self.parts.get_mut(at)?;
        let (low, high) = part.range();
        let count = high - low + 1;
        if event.mods.cmd || event.mods.ctrl || event.mods.alt {
            return None;
        }
        let stepped = |value: Option<u32>, by: u32, first: u32| {
            Some(value.map_or(first, |now| (now - low + by) % count + low))
        };
        match &event.key {
            Key::Left => return Some(Go::Back),
            Key::Right => return Some(Go::Next),
            Key::Up => *value = stepped(*value, 1, low),
            Key::Down => *value = stepped(*value, count - 1, high),
            Key::Backspace | Key::Delete => *value = None,
            Key::Text(typed) => {
                let typed = typed.chars().next()?;
                if *part == Part::Half {
                    *value = match typed.to_ascii_lowercase() {
                        'a' => Some(0),
                        'p' => Some(1),
                        _ => return None,
                    };
                    return Some(Go::Stay);
                }
                let Some(digit) = typed.to_digit(10) else {
                    let ends = "/.:-, ".contains(typed) && *digits > 0;
                    return ends.then_some(Go::Next);
                };
                let next = if *digits == 0 {
                    digit
                } else {
                    value.unwrap_or(0) * 10 + digit
                };
                let next = if next > high { digit } else { next };
                *digits += 1;
                // A nought alone is only the start of a number.
                *value = Some(next.clamp(if *digits == 1 { 0 } else { low }, high));
                let full = next * 10 > high || *digits >= high.to_string().len() as u32;
                if full && *part != Part::Year {
                    *digits = 0;
                    return Some(Go::Next);
                }
                return Some(Go::Stay);
            }
            _ => return None,
        }
        *digits = 0;
        Some(Go::Stay)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::Mods;

    fn key(key: Key) -> KeyEvent {
        KeyEvent {
            key,
            mods: Mods::default(),
        }
    }

    const DAY_FIRST: Order = Order([Part::Day, Part::Month, Part::Year], "/");

    /// Types into the field from its first part on, as the window does.
    fn typed(moment: &mut Moment, text: &str) {
        let (mut at, mut digits) = (0, 0);
        for letter in text.chars() {
            let event = key(Key::Text(letter.to_string()));
            if moment.press(at, &mut digits, &event) == Some(Go::Next) {
                (at, digits) = ((at + 1).min(moment.parts.len() - 1), 0);
            }
        }
    }

    #[test]
    fn a_date_is_typed_in_one_go() {
        let mut date = Moment::date(None, DAY_FIRST);
        assert_eq!(date.shown(2), "yyyy");
        typed(&mut date, "4122026");
        assert_eq!(date.day(), NaiveDate::from_ymd_opt(2026, 12, 4));
        typed(&mut date, "31/2/2027");
        assert_eq!(date.day(), None, "there is no such day");
        typed(&mut date, "09112026");
        assert_eq!(date.day(), NaiveDate::from_ymd_opt(2026, 11, 9));
    }

    #[test]
    fn a_time_is_typed_on_both_clocks() {
        let noon = NaiveTime::from_hms_opt(12, 0, 0).unwrap();
        let mut time = Moment::time(noon, true);
        typed(&mut time, "930");
        assert_eq!(time.clock(), NaiveTime::from_hms_opt(9, 30, 0));
        let mut time = Moment::time(noon, false);
        assert_eq!((time.shown(0), time.shown(2)), ("12".into(), "PM".into()));
        typed(&mut time, "1205a");
        assert_eq!(time.clock(), NaiveTime::from_hms_opt(0, 5, 0));
    }

    #[test]
    fn the_arrows_go_around_the_end_of_a_part() {
        let day = NaiveDate::from_ymd_opt(2026, 12, 31);
        let mut date = Moment::date(day, DAY_FIRST);
        let mut press = |pressed| date.press(1, &mut 0, &key(pressed));
        assert_eq!(press(Key::Up), Some(Go::Stay));
        assert_eq!(press(Key::Right), Some(Go::Next));
        assert_eq!(date.shown(1), "01");
        date.press(0, &mut 0, &key(Key::Backspace));
        assert_eq!((date.shown(0), date.day()), ("dd".into(), None));
    }

    #[test]
    fn the_region_says_the_order_of_a_date() {
        for (locale, first) in [
            ("en_US", Part::Month),
            ("en_US@rg=nlzzzz", Part::Day),
            ("en_GB", Part::Day),
            ("sv_SE", Part::Year),
        ] {
            assert_eq!(Order::of(&region(locale)).0[0], first, "{locale}");
        }
    }
}
