//! The event form: what it holds, and what it says as the backend takes it. As `src/renderer/editing.ts`.

use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime};
use rune::TextEdit;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::dates;
use crate::model::{Event, Location};

/// What can be written to an event. Times are instants, or days for an event that takes whole days.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fields {
    pub title: String,
    pub start: String,
    pub end: String,
    pub all_day: bool,
    pub busy: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub special: Option<Value>,
    /// The outer `None` leaves the event as it repeats now; the inner one stops the repeat.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repeat: Option<Option<Rule>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub guests: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rooms: Option<Vec<RoomRef>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notify_guests: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub create_google_meet: Option<bool>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct RoomRef {
    pub email: String,
    pub name: String,
}

impl Fields {
    pub fn of(event: &Event) -> Self {
        // The user is on the list too, but is no guest of their own event.
        let guests: Vec<String> = event
            .guests
            .iter()
            .filter(|guest| !guest.me)
            .map(|guest| guest.email.clone())
            .collect();
        let rooms = event.rooms.iter().map(|room| RoomRef {
            email: room.email.clone(),
            name: room.name.clone(),
        });
        Self {
            title: event.title.clone(),
            start: event.start.clone(),
            end: event.end.clone(),
            all_day: event.all_day,
            busy: event.busy,
            location: event.location.clone(),
            description: event.description.clone(),
            guests: (!event.guests.is_empty()).then_some(guests),
            rooms: (!event.rooms.is_empty()).then(|| rooms.collect()),
            ..Self::default()
        }
    }

    /// The same event at another time, after a drag, or a new one there.
    pub fn at(self, start: NaiveDateTime, end: NaiveDateTime, all_day: bool) -> Self {
        let write = |at: NaiveDateTime| {
            if all_day {
                at.date().to_string()
            } else {
                dates::wire(at)
            }
        };
        Self {
            start: write(start),
            end: write(end),
            all_day,
            ..self
        }
    }

    pub fn has_guests(&self) -> bool {
        self.guests
            .as_ref()
            .is_some_and(|guests| !guests.is_empty())
    }
}

/// Which events of a series a change is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    This,
    All,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Unit {
    Day,
    Week,
    Month,
    Year,
}

impl Unit {
    pub const ALL: [(Self, &str); 4] = [
        (Self::Day, "days"),
        (Self::Week, "weeks"),
        (Self::Month, "months"),
        (Self::Year, "years"),
    ];

    const fn name(self) -> &'static str {
        match self {
            Self::Day => "day",
            Self::Week => "week",
            Self::Month => "month",
            Self::Year => "year",
        }
    }
}

/// A weekday of a week of the month, such as the second Tuesday. Week -1 is the last.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub struct Monthly {
    pub week: i32,
    pub weekday: u32,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub struct Rule {
    pub unit: Unit,
    pub interval: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weekdays: Option<Vec<u32>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub monthly: Option<Monthly>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub until: Option<NaiveDate>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<u32>,
}

impl Rule {
    const fn every(unit: Unit) -> Self {
        Self {
            unit,
            interval: 1,
            weekdays: None,
            monthly: None,
            until: None,
            count: None,
        }
    }

    /// "Every week", "Every 2 weeks".
    pub fn every_text(&self) -> String {
        match self.interval {
            1 => format!("Every {}", self.unit.name()),
            many => format!("Every {many} {}s", self.unit.name()),
        }
    }

    /// The rule as a sentence: "Every 2 weeks on Monday and Wednesday, until 26 February 2027."
    pub fn sentence(&self) -> String {
        let mut text = self.every_text();
        if let Some(days) = self.weekdays.as_ref().filter(|_| self.unit == Unit::Week) {
            text += &format!(
                " on {}",
                list(&days.iter().map(|day| day_name(*day)).collect::<Vec<_>>())
            );
        }
        if let Some(Monthly { week, weekday }) = self.monthly {
            let nth = usize::try_from(week - 1)
                .ok()
                .and_then(|at| NTH.get(at))
                .unwrap_or(&"last");
            text += &format!(" on the {nth} {}", day_name(weekday));
        }
        if let Some(until) = self.until {
            text += &format!(", until {}", until.format("%-d %B %Y"));
        }
        if let Some(count) = self.count {
            text += &format!(", {count} times");
        }
        text + "."
    }
}

/// How an existing event repeats now.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum Repeats {
    #[default]
    Never,
    By(Rule),
    /// A rule the form cannot show; it is left as it is.
    Other,
}

impl Repeats {
    /// The answer of `repeatOf`.
    pub fn read(value: &Value) -> Self {
        match value {
            Value::Null => Self::Never,
            rule => Rule::deserialize(rule).map_or(Self::Other, Self::By),
        }
    }
}

const NTH: [&str; 4] = ["first", "second", "third", "fourth"];

pub fn day_name(weekday: u32) -> &'static str {
    [
        "Sunday",
        "Monday",
        "Tuesday",
        "Wednesday",
        "Thursday",
        "Friday",
        "Saturday",
    ][weekday as usize % 7]
}

/// "A", "A and B", "A, B, and C".
pub fn list(items: &[&str]) -> String {
    match items {
        [] => String::new(),
        [one] => (*one).into(),
        [one, two] => format!("{one} and {two}"),
        [first @ .., last] => format!("{}, and {last}", first.join(", ")),
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FormKind {
    Event,
    OutOfOffice,
    FocusTime,
    WorkingLocation,
}

impl FormKind {
    pub const ALL: [(Self, &str); 4] = [
        (Self::Event, "Event"),
        (Self::OutOfOffice, "Out of office"),
        (Self::FocusTime, "Focus time"),
        (Self::WorkingLocation, "Working location"),
    ];

    /// Google takes these only with a start and an end time.
    pub const fn declines(self) -> bool {
        matches!(self, Self::OutOfOffice | Self::FocusTime)
    }
}

/// Which meetings Google declines for the user.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Decline {
    New,
    All,
    None,
}

impl Decline {
    pub const ALL: [(Self, &str); 3] = [
        (Self::New, "New meeting invitations"),
        (Self::All, "New and existing meetings"),
        (Self::None, "Nothing"),
    ];

    const fn wire(self) -> &'static str {
        match self {
            Self::New => "new",
            Self::All => "all",
            Self::None => "none",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Repeat {
    None,
    Plain(Unit),
    Custom,
    Other,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum On {
    Day,
    Weekday,
    Last,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ends {
    Never,
    Date,
    Count,
}

/// What the form shows. The end of an event that takes whole days is its last day, as people read it.
#[derive(Clone, PartialEq)]
pub struct Form {
    pub title: TextEdit,
    pub all_day: bool,
    pub start_date: NaiveDate,
    pub start_time: TextEdit,
    pub end_date: NaiveDate,
    pub end_time: TextEdit,
    pub busy: bool,
    pub location: TextEdit,
    pub description: TextEdit,
    pub kind: FormKind,
    pub decline: Decline,
    pub decline_message: TextEdit,
    pub do_not_disturb: bool,
    pub place: Location,
    pub place_name: TextEdit,
    pub repeat: Repeat,
    pub on: On,
    pub every: TextEdit,
    pub unit: Unit,
    pub weekdays: Vec<u32>,
    pub ends: Ends,
    pub until: NaiveDate,
    pub count: TextEdit,
    pub guests: Vec<String>,
    pub guest_draft: TextEdit,
    pub rooms: Vec<RoomRef>,
    /// The instants of the event as it was opened. The clock can show one time twice, in autumn, so they
    /// are kept as long as the user leaves the times as they are.
    opened: Option<(Times, String, String)>,
}

type Times = (NaiveDate, String, NaiveDate, String);

/// What is wrong in the form, each under the part of the form it is in.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Wrong {
    pub times: Option<String>,
    pub repeat: Option<String>,
    pub guests: Option<String>,
}

pub fn is_address(text: &str) -> bool {
    let Some((name, host)) = text.split_once('@') else {
        return false;
    };
    let plain = |part: &str| {
        !part.is_empty() && !part.contains(|c: char| c.is_whitespace() || c == '@' || c == ',')
    };
    let dotted = host
        .rsplit_once('.')
        .is_some_and(|(before, after)| !before.is_empty() && !after.is_empty());
    plain(name) && plain(host) && dotted
}

/// The guests with the addresses typed. All of them are read before one is added, so a wrong paste can be
/// corrected in place.
pub fn with_guests(guests: &[String], typed: &str) -> Result<Vec<String>, String> {
    let mut all = guests.to_vec();
    for address in typed
        .split(|c: char| c == ',' || c.is_whitespace())
        .filter(|part| !part.is_empty())
    {
        if !is_address(address) {
            return Err(format!("\"{address}\" is not a mail address."));
        }
        let address = address.to_lowercase();
        if !all.contains(&address) {
            all.push(address);
        }
    }
    Ok(all)
}

/// A time as people type it: "9", "9:30", "0930", "9.30 pm".
pub fn parse_time(typed: &str) -> Option<NaiveTime> {
    let text = typed.trim().to_lowercase().replace(' ', "");
    let (text, half) = match text.strip_suffix("am").or_else(|| text.strip_suffix('a')) {
        Some(rest) => (rest, Some(0)),
        None => match text.strip_suffix("pm").or_else(|| text.strip_suffix('p')) {
            Some(rest) => (rest, Some(12)),
            None => (text.as_str(), None),
        },
    };
    let (hour, minute) = match text.split_once([':', '.']) {
        Some(parts) => parts,
        None if text.is_ascii() && text.len() > 2 => text.split_at(text.len() - 2),
        None => (text, "0"),
    };
    let (hour, minute): (u32, u32) = (hour.parse().ok()?, minute.parse().ok()?);
    let hour = match half {
        Some(_) if !(1..=12).contains(&hour) => return None,
        Some(half) => hour % 12 + half,
        None => hour,
    };
    NaiveTime::from_hms_opt(hour, minute, 0)
}

/// Which week of its month a day is in, and whether it is the last of its weekday there.
pub fn month_place(day: NaiveDate) -> (u32, bool) {
    (
        day.day().div_ceil(7),
        dates::add(day, 7).month() != day.month(),
    )
}

/// The ways a monthly repeat can fall, for the day the event starts on.
pub fn monthly_choices(start: NaiveDate) -> Vec<(On, String)> {
    let (week, last) = month_place(start);
    let name = day_name(dates::weekday(start));
    let mut choices = vec![(On::Day, format!("On day {}", start.day()))];
    if let Some(nth) = NTH.get(week as usize - 1) {
        choices.push((On::Weekday, format!("On the {nth} {name}")));
    }
    if last {
        choices.push((On::Last, format!("On the last {name}")));
    }
    choices
}

fn text(of: &str) -> TextEdit {
    TextEdit::new(of)
}

impl Form {
    pub fn new(fields: &Fields, repeats: &Repeats, use_24_hour: bool) -> Self {
        let at = |time: &str| dates::local(time).unwrap_or_default();
        let (start, end) = (at(&fields.start), at(&fields.end));
        let clock = |time: NaiveDateTime| text(&dates::time(time, use_24_hour));
        let nine = |hour| {
            text(&dates::clock(
                NaiveTime::from_hms_opt(hour, 0, 0).unwrap_or_default(),
                use_24_hour,
            ))
        };
        let (start_time, end_time) = if fields.all_day {
            (nine(9), nine(10))
        } else {
            (clock(start), clock(end))
        };
        let mut form = Self {
            title: text(if fields.title == "(no title)" {
                ""
            } else {
                &fields.title
            }),
            all_day: fields.all_day,
            start_date: start.date(),
            start_time,
            end_date: if fields.all_day {
                dates::add(end.date(), -1)
            } else {
                end.date()
            },
            end_time,
            busy: fields.busy,
            location: text(fields.location.as_deref().unwrap_or_default()),
            description: text(fields.description.as_deref().unwrap_or_default()),
            kind: FormKind::Event,
            decline: Decline::New,
            decline_message: text(""),
            do_not_disturb: true,
            place: Location::Home,
            place_name: text(""),
            repeat: Repeat::None,
            on: On::Day,
            every: text("1"),
            unit: Unit::Week,
            weekdays: vec![],
            ends: Ends::Never,
            until: dates::add_months(start.date(), 3).max(start.date()),
            count: text("10"),
            guests: fields.guests.clone().unwrap_or_default(),
            guest_draft: text(""),
            rooms: fields.rooms.clone().unwrap_or_default(),
            opened: None,
        };
        if !fields.all_day {
            form.opened = Some((form.times(), fields.start.clone(), fields.end.clone()));
        }
        match repeats {
            Repeats::Never => {}
            Repeats::Other => form.repeat = Repeat::Other,
            Repeats::By(rule) => form.show(rule),
        }
        form
    }

    fn show(&mut self, rule: &Rule) {
        if *rule == Rule::every(rule.unit) {
            self.repeat = Repeat::Plain(rule.unit);
            return;
        }
        self.repeat = Repeat::Custom;
        self.every = text(&rule.interval.to_string());
        self.unit = rule.unit;
        self.weekdays = rule.weekdays.clone().unwrap_or_default();
        self.on = match rule.monthly {
            None => On::Day,
            Some(Monthly { week: -1, .. }) => On::Last,
            Some(_) => On::Weekday,
        };
        if let Some(count) = rule.count {
            self.ends = Ends::Count;
            self.count = text(&count.to_string());
        }
        if let Some(until) = rule.until {
            self.ends = Ends::Date;
            self.until = until;
        }
    }

    fn times(&self) -> Times {
        (
            self.start_date,
            self.start_time.text.clone(),
            self.end_date,
            self.end_time.text.clone(),
        )
    }

    /// Moves the start, and the end with it.
    pub fn start_on(&mut self, day: NaiveDate) {
        let by = day - self.start_date;
        self.start_date = day;
        self.end_date += by;
    }

    pub fn takes_whole_days(&self) -> bool {
        self.all_day && !self.kind.declines()
    }

    /// When the event is, as the backend takes it, or what is wrong with it.
    pub fn span(&self) -> Result<(String, String), String> {
        if self.takes_whole_days() {
            if self.end_date < self.start_date {
                return Err("The end date is before the start date.".into());
            }
            return Ok((
                self.start_date.to_string(),
                dates::add(self.end_date, 1).to_string(),
            ));
        }
        if let Some((times, start, end)) = &self.opened
            && *times == self.times()
        {
            return Ok((start.clone(), end.clone()));
        }
        let (Some(start), Some(end)) = (
            parse_time(&self.start_time.text),
            parse_time(&self.end_time.text),
        ) else {
            return Err("Enter both dates and times.".into());
        };
        let (start, end) = (self.start_date.and_time(start), self.end_date.and_time(end));
        if dates::instant(end) <= dates::instant(start) {
            return Err("The event must end after it starts.".into());
        }
        Ok((dates::wire(start), dates::wire(end)))
    }

    /// What the Repeat fields say: `None` leaves the rule as it is.
    pub fn rule(&self) -> Result<Option<Option<Rule>>, String> {
        let whole = |edit: &TextEdit, name: &str| match edit.text.trim().parse::<u32>() {
            Ok(number) if number > 0 => Ok(number),
            _ => Err(format!("{name}: enter a whole number, 1 or more.")),
        };
        match self.repeat {
            Repeat::Other => return Ok(None),
            Repeat::None => return Ok(Some(None)),
            Repeat::Plain(unit) => return Ok(Some(Some(Rule::every(unit)))),
            Repeat::Custom => {}
        }
        let interval = whole(&self.every, "Repeat every")?;
        let count = if self.ends == Ends::Count {
            Some(whole(&self.count, "Number of times")?)
        } else {
            None
        };
        if self.ends == Ends::Date && self.until < self.start_date {
            return Err("The repeat must end on or after the start date.".into());
        }
        let (week, _) = month_place(self.start_date);
        // A fifth Tuesday does not come every month, so it can only mean the last one.
        let week = if self.on == On::Last || week > 4 {
            -1
        } else {
            week as i32
        };
        Ok(Some(Some(Rule {
            unit: self.unit,
            interval,
            weekdays: (self.unit == Unit::Week && !self.weekdays.is_empty())
                .then(|| self.weekdays.clone()),
            monthly: (self.unit == Unit::Month && self.on != On::Day).then(|| Monthly {
                week,
                weekday: dates::weekday(self.start_date),
            }),
            until: (self.ends == Ends::Date).then_some(self.until),
            count,
        })))
    }

    fn special(&self) -> Option<Value> {
        let message = self.decline_message.text.trim();
        let mut special = match self.kind {
            FormKind::Event => return None,
            FormKind::OutOfOffice => {
                json!({ "kind": "outOfOffice", "autoDecline": self.decline.wire() })
            }
            FormKind::FocusTime => {
                json!({ "kind": "focusTime", "autoDecline": self.decline.wire(), "doNotDisturb": self.do_not_disturb })
            }
            FormKind::WorkingLocation => {
                let label = self.place_name.text.trim();
                return Some(
                    json!({ "kind": "workingLocation", "location": { "kind": self.place, "label": label } }),
                );
            }
        };
        if !message.is_empty() {
            special["declineMessage"] = message.into();
        }
        Some(special)
    }

    /// What the form says, or everything that is wrong in it at once.
    pub fn read(&self) -> Result<Fields, Wrong> {
        let plain = self.kind == FormKind::Event;
        let span = self.span();
        let rule = if plain { self.rule() } else { Ok(None) };
        let guests = with_guests(&self.guests, &self.guest_draft.text);
        let guests = if plain { guests.map(Some) } else { Ok(None) };
        let (Ok((start, end)), Ok(repeat), Ok(guests)) = (&span, &rule, &guests) else {
            return Err(Wrong {
                times: span.err(),
                repeat: rule.err(),
                guests: guests.err(),
            });
        };
        let title = self.title.text.trim();
        let location = self.location.text.trim();
        Ok(Fields {
            title: if title.is_empty() {
                "(no title)".into()
            } else {
                title.into()
            },
            start: start.clone(),
            end: end.clone(),
            all_day: self.takes_whole_days(),
            busy: self.busy,
            location: (!location.is_empty()).then(|| location.into()),
            description: Some(self.description.text.clone()),
            special: self.special(),
            repeat: repeat.clone(),
            guests: guests.clone(),
            rooms: plain.then(|| self.rooms.clone()),
            ..Fields::default()
        })
    }
}

/// What a save does to how an existing event repeats: the rule is left out when nothing changes. True when
/// the rule of a series changed, which is a change to all of its events.
pub fn repeat_change(mut fields: Fields, current: &Repeats) -> (Fields, bool) {
    let same = match (&fields.repeat, current) {
        (None, _) | (_, Repeats::Other) => true,
        (Some(next), Repeats::Never) => next.is_none(),
        (Some(next), Repeats::By(rule)) => next.as_ref() == Some(rule),
    };
    if same {
        fields.repeat = None;
    }
    (fields, !same && *current != Repeats::Never)
}

/// Moves a timed event by whole days. It keeps its hours on the clock, also over a clock change.
pub fn by_days(fields: Fields, days: i64) -> Fields {
    let moved = |time: &str| {
        dates::local(time).map_or_else(
            || time.to_owned(),
            |at| dates::wire(at + Duration::days(days)),
        )
    };
    Fields {
        start: moved(&fields.start),
        end: moved(&fields.end),
        ..fields
    }
}

/// A block someone changed so that MyCal leaves it alone: the user deletes it as an event.
pub fn is_changed_block(event: &Event) -> bool {
    event.block_stopped.as_deref() == Some("changed")
}

/// Whether the user can take the event off its calendar.
pub fn can_delete(event: &Event) -> bool {
    event.deletable.unwrap_or(event.editable)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn form() -> Form {
        let at = |text: &str| text.parse::<NaiveDateTime>().unwrap();
        // A Wednesday, the last one of its month and its fifth.
        let fields = Fields {
            busy: true,
            ..Fields::default()
        }
        .at(at("2026-12-30T10:00:00"), at("2026-12-30T11:00:00"), false);
        Form::new(&fields, &Repeats::Never, true)
    }

    #[test]
    fn a_form_left_as_it_is_says_what_the_event_said() {
        let form = form();
        assert_eq!(
            (form.start_time.text.as_str(), form.end_time.text.as_str()),
            ("10:00", "11:00")
        );
        let read = form.read().unwrap();
        assert_eq!(
            (read.title.as_str(), read.repeat, read.guests),
            ("(no title)", Some(None), Some(vec![]))
        );
        let whole = Fields {
            all_day: true,
            start: "2026-12-30".into(),
            end: "2027-01-01".into(),
            ..Fields::default()
        };
        let form = Form::new(&whole, &Repeats::Never, true);
        assert_eq!(form.end_date.to_string(), "2026-12-31");
        let read = form.read().unwrap();
        assert_eq!(
            (read.start.as_str(), read.end.as_str()),
            ("2026-12-30", "2027-01-01")
        );
    }

    #[test]
    fn everything_wrong_is_said_at_once() {
        let mut form = form();
        form.end_time = text("9:00");
        form.repeat = Repeat::Custom;
        form.every = text("0");
        form.guest_draft = text("sam@example.org, robin");
        let wrong = form.read().unwrap_err();
        assert_eq!(
            wrong.times.as_deref(),
            Some("The event must end after it starts.")
        );
        assert_eq!(
            wrong.repeat.as_deref(),
            Some("Repeat every: enter a whole number, 1 or more.")
        );
        assert_eq!(
            wrong.guests.as_deref(),
            Some("\"robin\" is not a mail address.")
        );
    }

    #[test]
    fn a_custom_rule_goes_to_the_form_and_back() {
        let mut form = form();
        form.repeat = Repeat::Custom;
        form.every = text("2");
        form.weekdays = vec![1, 3];
        form.ends = Ends::Date;
        form.until = "2027-02-26".parse().unwrap();
        let rule = form.rule().unwrap().flatten().unwrap();
        assert_eq!(
            rule.sentence(),
            "Every 2 weeks on Monday and Wednesday, until 26 February 2027."
        );
        let mut again = self::form();
        again.show(&rule);
        assert_eq!(again.rule().unwrap().flatten(), Some(rule.clone()));
        let written = serde_json::to_value(&rule).unwrap();
        assert_eq!(
            written,
            json!({ "unit": "week", "interval": 2, "weekdays": [1, 3], "until": "2027-02-26" })
        );
        assert_eq!(Repeats::read(&written), Repeats::By(rule));
        form.unit = Unit::Month;
        form.on = On::Weekday;
        assert_eq!(
            form.rule().unwrap().flatten().unwrap().monthly,
            Some(Monthly {
                week: -1,
                weekday: 3
            })
        );
        assert_eq!(
            monthly_choices(form.start_date).len(),
            2,
            "a fifth Wednesday can only be the last"
        );
    }

    #[test]
    fn a_new_rule_changes_the_whole_series() {
        let weekly = Repeats::By(Rule::every(Unit::Week));
        let with = |repeat| Fields {
            repeat,
            ..Fields::default()
        };
        let same = repeat_change(with(Some(Some(Rule::every(Unit::Week)))), &weekly);
        assert_eq!((same.0.repeat, same.1), (None, false));
        let stopped = repeat_change(with(Some(None)), &weekly);
        assert_eq!((stopped.0.repeat, stopped.1), (Some(None), true));
        let started = repeat_change(with(Some(Some(Rule::every(Unit::Day)))), &Repeats::Never);
        assert!(started.0.repeat.is_some() && !started.1);
    }

    #[test]
    fn a_time_is_read_in_every_way_people_write_it() {
        for (typed, meant) in [
            ("9", "09:00"),
            ("9:30", "09:30"),
            ("0930", "09:30"),
            ("9.30 PM", "21:30"),
            ("12am", "00:00"),
            ("23:59", "23:59"),
        ] {
            assert_eq!(
                parse_time(typed)
                    .map(|at| dates::clock(at, true))
                    .as_deref(),
                Some(meant),
                "{typed}"
            );
        }
        for typed in ["", "25", "13 pm", "9:75", "noon"] {
            assert_eq!(parse_time(typed), None, "{typed}");
        }
    }
}
