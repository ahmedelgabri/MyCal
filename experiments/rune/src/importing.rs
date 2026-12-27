//! Copies the events of a file to a calendar, after showing what is in it. As
//! `src/renderer/kit/forms/ImportForm.tsx`.

use std::collections::BTreeSet;

use chrono::{Datelike, NaiveDate};
use rune::tok::TextStyle;
use rune::{Color, El, ScrollSpec, Tx, col, el, row, text};
use serde_json::Value;

use crate::accounts::counted;
use crate::ask::{Ask, cancel};
use crate::dates;
use crate::editing::{Rule, Unit};
use crate::form::calendar_entry;
use crate::kit::{self, Look, Sheet, button, cut_text, flow, wide, words};
use crate::language;
use crate::list::{Select, select};
use crate::model::{Event, Events, FileEvent, ImportFile, ImportResult, Imported, Series};
use crate::state::State;
use crate::theme::{Theme, css, parse};

const WIDTH: f32 = 576.0;
const WEEKDAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/// The first two columns of the list.
const DAY: f32 = 104.0;
const TIME: f32 = 112.0;
const NAMED_AT_MOST: usize = 3;
const LINES_AT_MOST: usize = 4;

/// The file that is open, and where its events go.
pub struct Import {
    file: ImportFile,
    source: String,
    /// The events MyCal has in the file's dates, to say which the calendar has already.
    known: Vec<Event>,
    /// Also the events that the calendar has already.
    again: bool,
}

impl Import {
    /// The events that the calendar has already. A copy keeps the file's UID in most calendars, but not
    /// in all, so the same title at the same time counts too.
    fn there(&self) -> BTreeSet<&str> {
        let same = |event: &FileEvent, other: &Event| {
            other.source_id == self.source
                && (other.uid.as_ref() == Some(&event.uid)
                    || (other.title == event.title
                        && other.all_day == event.all_day
                        && dates::local(&other.start) == dates::local(&event.start)))
        };
        let events = self.file.events.iter().map(|event| &event.shown);
        events
            .filter(|event| self.known.iter().any(|other| same(event, other)))
            .map(|event| event.uid.as_str())
            .collect()
    }

    fn chosen(&self) -> Vec<&Imported> {
        let there = self.there();
        let events = self.file.events.iter();
        events
            .filter(|event| self.again || !there.contains(event.shown.uid.as_str()))
            .collect()
    }
}

fn import(s: &mut State) -> Option<&mut Import> {
    match s.asks.last_mut() {
        Some(Ask::Import(import)) => Some(import),
        _ => None,
    }
}

impl State {
    /// Asks for a file and shows it. `source` is the calendar picked at first; without it, the first one
    /// that can be written to.
    pub fn choose_import(&mut self, source: Option<String>) {
        self.ask(
            "chooseImportFile",
            [],
            move |s, file: Result<Option<ImportFile>, String>, tx| match file {
                Ok(Some(file)) => s.import_file(file, source, tx),
                // The user picked none.
                Ok(None) => {}
                Err(message) => s.toast(message, tx),
            },
        );
    }

    pub fn import_file(&mut self, file: ImportFile, source: Option<String>, tx: &mut Tx) {
        let starts = file.events.iter().map(|event| &event.shown.start);
        let starts = starts.filter_map(|start| dates::local(start));
        let (Some(first), Some(last)) = (starts.clone().min(), starts.max()) else {
            self.toast(format!("{} has no events.", file.name), tx);
            return;
        };
        let source = source.or_else(|| Some(self.sources.writable().next()?.id.clone()));
        let Some(source) = source else {
            self.toast("There is no calendar that MyCal can write to.", tx);
            return;
        };
        let span = [first, last + chrono::Duration::days(1)].map(|at| dates::wire(at).into());
        self.ask("events", span, |s, known: Result<Events, String>, _| {
            s.asks.push(Ask::Import(Box::new(Import {
                file,
                source,
                // Without them every event counts as new.
                known: known.map(|known| known.events).unwrap_or_default(),
                again: false,
            })));
        });
    }

    fn import_chosen(&mut self, tx: &mut Tx) {
        let Some(Ask::Import(import)) = self.asks.pop() else {
            return;
        };
        let chosen = import.chosen();
        let first = chosen
            .first()
            .and_then(|event| dates::local(&event.shown.start));
        let events: Vec<Value> = chosen.iter().map(|event| event.raw.clone()).collect();
        let again: Vec<&str> = if import.again {
            import.there().into_iter().collect()
        } else {
            vec![]
        };
        let args = [import.source.as_str().into(), events.into(), again.into()];
        self.toast(format!("Importing {}…", counted(chosen.len(), "event")), tx);
        self.ask(
            "importEvents",
            args,
            move |s, result: Result<ImportResult, String>, tx| {
                let result = match result {
                    Ok(result) => result,
                    Err(message) => return s.toast(message, tx),
                };
                let done = format!("Imported {}.", counted(result.imported, "event"));
                s.toast(
                    match result.failed.first() {
                        Some(failure) => format!(
                            "{done} {} could not be imported: {}: {}",
                            result.failed.len(),
                            failure.title,
                            failure.message
                        ),
                        None => done,
                    },
                    tx,
                );
                if let Some(first) = first.filter(|_| result.imported > 0) {
                    s.go_to(first.date(), tx);
                }
            },
        );
    }
}

fn day_of(time: &str) -> NaiveDate {
    dates::local(time).unwrap_or_default().date()
}

fn long(day: NaiveDate) -> String {
    language::day(day, language::DATE)
}

fn short(day: NaiveDate) -> String {
    language::day(day, language::WEEKDAY_AND_DAY)
}

/// "Nov 19 – Dec 5, 2026": what the two days share is said once.
fn days(from: NaiveDate, to: NaiveDate) -> String {
    if from == to {
        return long(from);
    }
    let (start, end) = (dates::midnight(from), dates::midnight(to));
    language::here().range("yMMMd", start, end, || {
        if from.year() != to.year() {
            format!("{} – {}", long(from), long(to))
        } else if from.month() != to.month() {
            format!("{} – {}", from.format("%b %-d"), long(to))
        } else {
            format!("{} – {}", from.format("%b %-d"), to.format("%-d, %Y"))
        }
    })
}

fn times(count: u32) -> String {
    if count == 1 {
        "once".into()
    } else {
        format!("{count} times")
    }
}

/// "Every 2 weeks on Mon, Wed"; "Repeats" for a rule that MyCal's forms cannot show.
fn repeats(rule: Option<&Rule>) -> String {
    let Some(rule) = rule else {
        return "Repeats".into();
    };
    let days = rule.weekdays.iter().flatten();
    let days = days.filter_map(|day| WEEKDAYS.get(*day as usize).copied());
    let days: Vec<_> = days.collect();
    if rule.unit == Unit::Week && !days.is_empty() {
        format!("{} on {}", rule.every_text(), days.join(", "))
    } else {
        rule.every_text()
    }
}

fn left_out(series: &Series) -> Option<String> {
    let skipped = &series.skipped;
    if skipped.is_empty() {
        return None;
    }
    let named = skipped.iter().take(NAMED_AT_MOST);
    let named: Vec<_> = named.map(|start| short(day_of(start))).collect();
    let mut text = format!("Not on {}", named.join(", "));
    if skipped.len() > named.len() {
        text += &format!(" and {} more", skipped.len() - named.len());
    }
    if series.moved > 0 {
        text += &format!(". {} of these moved to another time.", series.moved);
    }
    Some(text)
}

/// A line from the first day of a series to its last; open at the right for a series with no end.
fn span(t: &Theme, event: &FileEvent, series: &Series, width: f32) -> El {
    let style = t.font(t.control_text, 400.0);
    let high = css(style.line_height);
    let from = long(day_of(&event.start));
    let to = series.last.as_ref();
    let to = to.map_or_else(|| "no end".into(), |last| long(day_of(last)));
    let (left, right) = (css(wide(&from, style)) + 8.0, width - css(wide(&to, style)));
    let end = if series.last.is_some() {
        right - 16.0
    } else {
        right
    };
    let dot = |x| {
        let dot = el().absolute(x, (high - 8.0) / 2.0).size(8.0, 8.0);
        dot.radius(4.0).fill(t.text_2)
    };
    let line = el()
        .absolute(left + 8.0, (high - 2.0) / 2.0)
        .size(end - left - 8.0, 2.0);
    let day = |x, name: String| {
        let name = text(name).font(style).color(t.text_2).nowrap();
        name.absolute(x, 0.0)
    };
    el().size(width, high)
        .child(day(0.0, from))
        .child(dot(left))
        .child(line.fill(t.text_2))
        .children(series.last.is_some().then(|| dot(end)))
        .child(day(right, to))
}

/// The first lines of a text, with "…" after the last one that shows when there are more.
fn clamped(t: &Theme, content: &str, style: TextStyle, color: Color, width: f32) -> El {
    let shown = |content: &str| flow(t, content, style, color, width, |line, _| line);
    let lines = rune::text::measure_lines_with(
        content,
        style,
        Some(width),
        rune::text::RichLayoutOptions::new().wrap_anywhere(),
    );
    if lines.len() <= LINES_AT_MOST {
        return shown(content);
    }
    let last = lines[LINES_AT_MOST - 1].0.clone();
    let line = format!("{}…", content[last.clone()].trim_end());
    let line = cut_text(&line, style, color, width, |words, _| words);
    let before = content[..last.start].trim_end_matches('\n');
    // Blank lines before it stay.
    let blank = content[..last.start].len() - before.len();
    let room = css(style.line_height) * blank.saturating_sub(1) as f32;
    col().child(shown(before)).child(el().h(room)).child(line)
}

/// One event, or one series, in full.
fn card(s: &State, t: &Theme, event: &FileEvent, color: Color, width: f32) -> El {
    let inside = width - 16.0;
    let style = t.font(t.control_text, 400.0);
    let line = |content: &str, color| flow(t, content, style, color, inside, |line, _| line);
    let use_24_hour = s.prefs.settings.use_24_hour;
    let when = dates::local(&event.start).zip(dates::local(&event.end));
    let when = when.map(|(start, end)| dates::event_time(start, end, event.all_day, use_24_hour));
    let title = flow(
        t,
        &event.title,
        t.lined(16.0, 500.0, 24.0),
        t.text,
        inside,
        |line, _| line,
    );
    let head = col()
        .child(title)
        .child(line(&when.unwrap_or_default(), t.text_2));
    let series = event.series.as_ref().map(|series| {
        let count = series.count.map_or_else(|| "no end".into(), times);
        let how = format!("↻ {} · {count}", repeats(series.rule.as_ref()));
        col()
            .gap(4.0)
            .child(line(&how, t.text))
            .child(span(t, event, series, inside))
            .children(left_out(series).map(|left_out| line(&left_out, t.text_2)))
    });
    let place = event.location.as_ref();
    let about = event.description.as_ref();
    let guests = if event.guests == 1 { "guest" } else { "guests" };
    let guests = format!("{} {guests} (not copied)", event.guests);
    let people: Vec<_> = event
        .organizer
        .iter()
        .map(|organizer| format!("From {organizer}"))
        .chain((event.guests > 0).then_some(guests))
        .collect();
    let content = col()
        .gap(8.0)
        .child(head)
        .children(series)
        .children(place.map(|place| line(place, t.text)))
        .children(about.map(|about| clamped(t, about, style, t.text_2, inside)))
        .children((!people.is_empty()).then(|| line(&people.join(" · "), t.text_2)));
    row()
        .w(width)
        .gap(12.0)
        .child(el().w(4.0).self_stretch().fill(color))
        .child(content)
}

/// One event as a row of the list: its day, its time and its title; a series with how long it goes on.
fn line(s: &State, t: &Theme, event: &FileEvent, there: bool, width: f32) -> El {
    let style = t.font(t.control_text, 400.0);
    let cell = |content: &str, color, width| {
        let words = flow(t, content, style, color, width, |line, _| line);
        el().w(width).child(words)
    };
    let when = dates::local(&event.start).zip(dates::local(&event.end));
    let time = match when {
        Some((start, end)) if !event.all_day => {
            dates::range(start, end, s.prefs.settings.use_24_hour)
        }
        _ => "all day".into(),
    };
    let note = there.then_some("already there");
    let noted = note.map_or(0.0, |note| 8.0 + css(wide(note, style)));
    let room = width - 24.0 - DAY - TIME - 24.0;
    let title = cut_text(&event.title, style, t.text, room - noted, |words, _| words);
    let title = row()
        .w(room)
        .justify_between()
        .child(title)
        .children(note.map(|note| words(t, note, t.control_text, 400.0, t.text_2)));
    let day = short(day_of(&event.start));
    let first = row()
        .gap(12.0)
        .items_start()
        .child(cell(&day, t.text, DAY))
        .child(cell(&time, t.text_2, TIME))
        .child(title);
    let series = event.series.as_ref().map(|series| {
        let extent = match (series.count, &series.last) {
            (Some(count), Some(last)) => {
                format!("{}, until {}", times(count), long(day_of(last)))
            }
            _ => "no end".into(),
        };
        let how = format!("↻ {} · {extent}", repeats(series.rule.as_ref()));
        cell(&how, t.text_2, TIME + 12.0 + room).ml(DAY + 12.0)
    });
    col()
        .role("listitem")
        .label(event.title.as_str())
        .w(width)
        .px(12.0)
        .py(6.0)
        .child(first)
        .children(series)
}

/// The events of the file under each other.
fn list(s: &State, t: &Theme, import: &Import, there: &BTreeSet<&str>, width: f32) -> El {
    let events = &import.file.events;
    let inside = width - 2.0;
    let lines = events.iter().enumerate().map(|(at, event)| {
        let there = there.contains(event.shown.uid.as_str());
        let line = line(s, t, &event.shown, there, inside);
        let under = at + 1 < events.len();
        col()
            .child(line)
            .children(under.then(|| el().size(inside, 1.0).fill(t.line)))
    });
    let lines = el()
        .key("import-events")
        .w(inside)
        .max_h(254.0)
        .role("list")
        .label("Events in the file")
        .scroll(ScrollSpec::default())
        .child(col().children(lines));
    el().w(width)
        .padding(1.0)
        .radius(t.r_m)
        .border(1.0, t.line)
        .child(lines.clip_rounded(t.r_m - 1.0))
}

pub fn view(s: &State, t: &Theme, import: &Import, key: &str) -> Vec<El> {
    let events = &import.file.events;
    let one = events.len() == 1;
    let sheet = Sheet {
        keeps: true,
        ..Sheet::new(key, if one { "Add event" } else { "Import events" }, WIDTH)
    };
    let width = sheet.width.min(s.window.0 - 32.0) - 32.0;
    let style = t.font(t.control_text, 400.0);
    let paragraph = |content: &str, color| flow(t, content, style, color, width, |line, _| line);
    let calendars: Vec<_> = s.sources.writable().collect();
    let at = calendars
        .iter()
        .position(|choice| choice.id == import.source);
    let there = import.there();
    let mut content = vec![];
    if let [only] = &events[..] {
        let color = at.map_or(t.text, |at| parse(&calendars[at].color));
        content.push(card(s, t, &only.shown, color, width));
    } else {
        let bold = t.font(t.control_text, 500.0);
        let starts = events.first().zip(events.last());
        let starts =
            starts.map(|(first, last)| days(day_of(&first.shown.start), day_of(&last.shown.start)));
        let about = format!("{} events · {}", events.len(), starts.unwrap_or_default());
        let name = flow(t, &import.file.name, bold, t.text, width, |line, _| line);
        content.push(col().child(name).child(paragraph(&about, t.text_2)));
        content.push(list(s, t, import, &there, width));
    }
    let ids: Vec<String> = calendars.iter().map(|choice| choice.id.clone()).collect();
    let calendar = select(
        t,
        Select {
            key: "import-calendar",
            name: "Calendar",
            entries: calendars
                .iter()
                .map(|choice| calendar_entry(t, choice))
                .collect(),
            at,
            compact: false,
            open: s.lists("import-calendar"),
            ink: t.text,
            room: width,
            fills: true,
        },
        move |s, at, _| {
            if let Some(import) = self::import(s) {
                import.source.clone_from(&ids[at]);
            }
        },
    );
    content.push(
        col()
            .gap(4.0)
            .child(words(t, "Add to", t.control_text, 400.0, t.text_2))
            .child(calendar),
    );
    if !there.is_empty() {
        let (about, skip, again) = if one {
            (
                "This event is already on this calendar.".into(),
                "Do not add it again",
                "Add it again",
            )
        } else {
            let are = if there.len() == 1 { "is" } else { "are" };
            (
                format!(
                    "{} of these events {are} already on this calendar.",
                    there.len()
                ),
                "Skip them",
                "Import them again",
            )
        };
        let options = [(false, skip, ""), (true, again, "")];
        let choices = kit::choices(
            t,
            "import-again",
            width,
            &options,
            import.again,
            |s, again, _| {
                if let Some(import) = self::import(s) {
                    import.again = again;
                }
            },
        )
        .label("Events already on this calendar");
        content.push(
            col()
                .gap(8.0)
                .child(paragraph(&about, t.text))
                .child(choices),
        );
    }
    content.push(paragraph(
        "Guests are not copied, and nothing is sent to anyone.",
        t.text_2,
    ));
    let chosen = import.chosen().len();
    let label = if one {
        "Add to calendar".into()
    } else {
        format!("Import {}", counted(chosen, "event"))
    };
    let go = button(
        t,
        format!("{key}-import"),
        &label,
        Look::Primary,
        |s, tx| {
            s.import_chosen(tx);
        },
    );
    content.push(kit::actions([cancel(t, key), kit::off(go, chosen == 0)]));
    kit::dialog(t, s, sheet, content, |s, tx| s.leave(tx))
}
