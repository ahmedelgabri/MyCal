//! The event form: what it holds, and what it says as the backend takes it. As `src/renderer/editing.ts`.

use chrono::{DateTime, Datelike, NaiveDate, NaiveDateTime, NaiveTime, Utc};
use chrono_tz::Tz;
use rune::TextEdit;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::dates;
use crate::language;
use crate::model::{Event, Location};
use crate::moment::{Moment, Order};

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

    /// The rule as a sentence: "Every 2 weeks on Monday and Wednesday, until February 26, 2027."
    pub fn sentence(&self) -> String {
        let mut text = self.every_text();
        if let Some(days) = self.weekdays.as_ref().filter(|_| self.unit == Unit::Week) {
            text += &format!(
                " on {}",
                language::here().list(
                    &days
                        .iter()
                        .map(|day| language::weekday(*day))
                        .collect::<Vec<_>>()
                )
            );
        }
        if let Some(Monthly { week, weekday }) = self.monthly {
            let nth = usize::try_from(week - 1)
                .ok()
                .and_then(|at| NTH.get(at))
                .unwrap_or(&"last");
            text += &format!(" on the {nth} {}", language::weekday(weekday));
        }
        if let Some(until) = self.until {
            text += &format!(", until {}", language::day(until, language::LONG_DATE));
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
    pub start_date: Moment,
    pub start_time: Moment,
    pub end_date: Moment,
    pub end_time: Moment,
    /// How many days an event of whole days goes on after its first.
    pub more_days: i64,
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
    pub until: Moment,
    pub count: TextEdit,
    pub guests: Vec<String>,
    pub guest_draft: TextEdit,
    pub rooms: Vec<RoomRef>,
    /// The last whole date that the start had: the choices of a monthly repeat are about it.
    first: NaiveDate,
    /// The instants of the event as it was opened, or as another time zone found it. The clock can show one
    /// time twice, in autumn, so they are kept as long as the user leaves the times as they are.
    opened: Option<(Times, String, String)>,
}

type Times = [Moment; 4];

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

/// Which week of its month a day is in, and whether it is the last of its weekday there.
fn month_place(day: NaiveDate) -> (u32, bool) {
    (
        day.day().div_ceil(7),
        dates::add(day, 7).month() != day.month(),
    )
}

/// The ways a monthly repeat can fall, for the day the event starts on.
fn monthly_choices(start: NaiveDate) -> Vec<(On, String)> {
    let (week, last) = month_place(start);
    let name = language::weekday(dates::weekday(start));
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
        let whole = |hour| NaiveTime::from_hms_opt(hour, 0, 0).unwrap_or_default();
        let (from, to, last) = if fields.all_day {
            (whole(9), whole(10), dates::add(end.date(), -1))
        } else {
            (start.time(), end.time(), end.date())
        };
        let date = |day| Moment::date(Some(day), Order::here());
        let mut form = Self {
            title: text(if fields.title == "(no title)" {
                ""
            } else {
                &fields.title
            }),
            all_day: fields.all_day,
            start_date: date(start.date()),
            start_time: Moment::time(from, use_24_hour),
            end_date: date(last),
            end_time: Moment::time(to, use_24_hour),
            more_days: (last - start.date()).num_days().max(0),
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
            until: date(dates::add_months(start.date(), 3).max(start.date())),
            count: text("10"),
            guests: fields.guests.clone().unwrap_or_default(),
            guest_draft: text(""),
            rooms: fields.rooms.clone().unwrap_or_default(),
            first: start.date(),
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
            self.until = Moment::date(Some(until), Order::here());
        }
    }

    fn times(&self) -> Times {
        let times = [
            &self.start_date,
            &self.start_time,
            &self.end_date,
            &self.end_time,
        ];
        times.map(Clone::clone)
    }

    /// The start has another date. An event of whole days moves with it: its end does not show.
    pub fn start_changed(&mut self) {
        let day = self.start_date.day();
        self.first = day.unwrap_or(self.first);
        if self.all_day {
            let last = day.map(|day| dates::add(day, self.more_days));
            self.end_date = Moment::date(last, Order::here());
        }
    }

    pub fn take_whole_days(&mut self, whole: bool) {
        self.all_day = whole;
        if let (true, Some(start), Some(end)) = (whole, self.start_date.day(), self.end_date.day())
        {
            // The end cannot be corrected by itself once it does not show.
            self.more_days = (end - start).num_days().max(0);
            self.start_changed();
        }
    }

    /// The form with every caret at rest, to see whether something in it changed.
    pub fn at_rest(&self) -> Self {
        let mut form = self.clone();
        for edit in [
            &mut form.title,
            &mut form.location,
            &mut form.description,
            &mut form.decline_message,
            &mut form.place_name,
            &mut form.every,
            &mut form.count,
            &mut form.guest_draft,
        ] {
            *edit = text(&edit.text);
        }
        form
    }

    /// The ways a monthly repeat can fall, and the one that is chosen now.
    pub fn monthly(&self) -> (Vec<(On, String)>, On) {
        let choices = monthly_choices(self.first);
        let on = choices.iter().any(|(on, _)| *on == self.on);
        (choices, if on { self.on } else { On::Day })
    }

    pub fn takes_whole_days(&self) -> bool {
        self.all_day && !self.kind.declines()
    }

    /// The Mac is in another time zone now. The event stays at its instants, which have other times here.
    pub fn leave_zone(&mut self, from: Tz, use_24_hour: bool) {
        if self.takes_whole_days() {
            return;
        }
        let Ok((start, end)) = self.span_by(|at| dates::instant_in(&from, at)) else {
            return;
        };
        let (Some(from), Some(to)) = (dates::local(&start), dates::local(&end)) else {
            return;
        };
        self.start_date = Moment::date(Some(from.date()), Order::here());
        self.start_time = Moment::time(from.time(), use_24_hour);
        self.end_date = Moment::date(Some(to.date()), Order::here());
        self.end_time = Moment::time(to.time(), use_24_hour);
        self.first = from.date();
        self.opened = Some((self.times(), start, end));
    }

    /// When the event is, as the backend takes it, or what is wrong with it.
    pub fn span(&self) -> Result<(String, String), String> {
        self.span_by(dates::instant)
    }

    fn span_by(
        &self,
        instant: impl Fn(NaiveDateTime) -> DateTime<Utc>,
    ) -> Result<(String, String), String> {
        let (start, end) = (self.start_date.day(), self.end_date.day());
        if self.takes_whole_days() {
            let (Some(start), Some(end)) = (start, end) else {
                return Err("Enter a date.".into());
            };
            return Ok((start.to_string(), dates::add(end, 1).to_string()));
        }
        if let Some((times, start, end)) = &self.opened
            && *times == self.times()
        {
            return Ok((start.clone(), end.clone()));
        }
        let at = |day: Option<NaiveDate>, time: &Moment| Some(day?.and_time(time.clock()?));
        let (Some(start), Some(end)) = (at(start, &self.start_time), at(end, &self.end_time))
        else {
            return Err("Enter both dates and times.".into());
        };
        let (start, end) = (instant(start), instant(end));
        if end <= start {
            return Err("The event must end after it starts.".into());
        }
        Ok((dates::wired(start), dates::wired(end)))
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
        let until = self.until.day();
        if self.ends == Ends::Date && until.is_none_or(|until| until < self.first) {
            return Err("The repeat must end on or after the start date.".into());
        }
        let (week, _) = month_place(self.first);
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
                weekday: dates::weekday(self.first),
            }),
            until: until.filter(|_| self.ends == Ends::Date),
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
    fn another_time_zone_moves_the_times_and_not_the_event() {
        // What the user typed on a clock in Tokyo, on a Mac that is somewhere else now.
        let mut form = form();
        form.end_time = Moment::time("12:30:00".parse().unwrap(), true);
        form.leave_zone(chrono_tz::Asia::Tokyo, true);
        let span = |form: &Form| form.span().unwrap();
        let there = ("2026-12-30T01:00:00.000Z", "2026-12-30T03:30:00.000Z");
        assert_eq!(span(&form), (there.0.into(), there.1.into()));
        let here = dates::local(there.0).unwrap();
        assert_eq!(form.start_date.day(), Some(here.date()));
        assert_eq!(form.start_time.clock(), Some(here.time()));
        // The user goes on from there.
        form.opened = None;
        assert_eq!(span(&form), (there.0.into(), there.1.into()));
    }

    #[test]
    fn a_form_left_as_it_is_says_what_the_event_said() {
        let form = form();
        assert_eq!(
            (form.start_time.shown(0), form.end_time.shown(0)),
            ("10".into(), "11".into())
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
        assert_eq!(form.end_date.day(), "2026-12-31".parse().ok());
        let read = form.read().unwrap();
        assert_eq!(
            (read.start.as_str(), read.end.as_str()),
            ("2026-12-30", "2027-01-01")
        );
    }

    #[test]
    fn everything_wrong_is_said_at_once() {
        let mut form = form();
        form.end_time = Moment::time(NaiveTime::from_hms_opt(9, 0, 0).unwrap(), true);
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
        form.until = Moment::date("2027-02-26".parse().ok(), Order::here());
        let rule = form.rule().unwrap().flatten().unwrap();
        assert_eq!(
            rule.sentence(),
            "Every 2 weeks on Monday and Wednesday, until February 26, 2027."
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
            form.monthly().0.len(),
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
}
