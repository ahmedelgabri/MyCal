//! What to pick beside the thing it is for: a calendar's color, or a time zone.
//! As `src/renderer/kit/Pickers.tsx` and `src/renderer/zone-columns.ts`.

use chrono::{NaiveDate, NaiveDateTime};
use chrono_tz::Tz;
use rune::{Align, Color, El, Key, KeyEvent, Side, TextEdit, Tx, col, el, icon, row, text};

use crate::dates;
use crate::form::When;
use crate::icons;
use crate::kit::{self, bare_field, cut_text, framed, popover, pressable, watched};
use crate::model::is_feed;
use crate::prefs::{MAX_ZONE_COLUMNS, ZoneColumn};
use crate::search::{self, Hit};
use crate::state::State;
use crate::theme::{Theme, css, parse};
use crate::when;

/// Google Calendar's calendar colors, so a color picked here looks familiar there too.
const COLORS: [&str; 12] = [
    "#d50000", "#e67c73", "#f4511e", "#f6bf26", "#33b679", "#0b8043", "#039be5", "#3f51b5",
    "#7986cb", "#8e24aa", "#795548", "#616161",
];
const SWATCH: f32 = 22.0;
/// The most time zones that are listed at once.
const ZONES: usize = 60;
const ZONE_WIDTH: f32 = 320.0;

/// Every zone that browsers know, under its present name.
const ZONE_NAMES: &str = include_str!("../assets/zones.txt");

struct Zone {
    id: &'static str,
    city: String,
    region: String,
    offset: String,
    minutes: i32,
    /// The time there now.
    clock: NaiveDateTime,
}

/// Every zone, west to east, then by city.
fn catalog(now: NaiveDateTime) -> Vec<Zone> {
    let zones = ZONE_NAMES.lines().filter_map(|id| {
        let zone: Tz = id.parse().ok()?;
        let (offset, minutes) = dates::offset(zone, now);
        let (region, city) = id.rsplit_once('/').unwrap_or(("", id));
        Some(Zone {
            id,
            city: city.replace('_', " "),
            region: region.replace('/', " / ").replace('_', " "),
            offset,
            minutes,
            clock: dates::in_zone(now, zone),
        })
    });
    let mut zones: Vec<Zone> = zones.collect();
    zones.sort_by_cached_key(|zone| (zone.minutes, zone.city.to_lowercase()));
    zones
}

/// The zones that have every word somewhere; cities that start with the first word come first.
fn search<'a>(zones: &'a [Zone], typed: &str) -> Vec<&'a Zone> {
    let typed = typed.to_lowercase();
    let words: Vec<&str> = typed.split_whitespace().collect();
    let Some(first) = words.first() else {
        return zones.iter().take(ZONES).collect();
    };
    let has = |zone: &&Zone| {
        let all = format!("{} {} {} {}", zone.city, zone.region, zone.id, zone.offset);
        let all = all.to_lowercase();
        words.iter().all(|word| all.contains(word))
    };
    let mut found: Vec<&Zone> = zones.iter().filter(has).collect();
    found.sort_by_key(|zone| !zone.city.to_lowercase().starts_with(first));
    found.truncate(ZONES);
    found
}

/// New zones go on the left, as in Google Calendar; a zone already shown is not added twice.
fn add_zone(columns: &mut Vec<ZoneColumn>, zone: &str) {
    if columns.len() < MAX_ZONE_COLUMNS && columns.iter().all(|column| column.zone != zone) {
        let column = ZoneColumn {
            zone: zone.into(),
            label: String::new(),
        };
        columns.insert(0, column);
    }
}

fn is_hex(typed: &str) -> bool {
    let digits = typed.strip_prefix('#').unwrap_or(typed);
    digits.len() == 6 && digits.chars().all(|digit| digit.is_ascii_hexdigit())
}

/// The picker that is open, and the place of what it was opened from.
pub struct Picker {
    from: [f32; 4],
    edit: TextEdit,
    what: What,
}

/// What gets the color.
pub enum Painted {
    Calendar(String),
    /// The calendar that the open steps are about to add from a link.
    Link,
}

enum What {
    Color {
        of: Painted,
        current: String,
    },
    Zone {
        zones: Vec<Zone>,
        active: usize,
    },
    /// A day for a field of the form, in the month that shows.
    Day {
        field: When,
        shown: NaiveDate,
    },
    Clock(When),
}

fn edit(s: &mut State) -> Option<&mut TextEdit> {
    s.picker.as_mut().map(|picker| &mut picker.edit)
}

impl State {
    pub fn pick_color(&mut self, id: &str, from: [f32; 4]) {
        let current = self.sources.color_of(id).to_owned();
        self.pick_color_for(Painted::Calendar(id.into()), current, from);
    }

    pub fn pick_color_for(&mut self, of: Painted, current: String, from: [f32; 4]) {
        self.picker = Some(Picker {
            from,
            edit: TextEdit::new(current.to_uppercase()),
            what: What::Color { of, current },
        });
    }

    pub fn pick_zone(&mut self, from: [f32; 4]) {
        self.picker = Some(Picker {
            from,
            edit: TextEdit::new(""),
            what: What::Zone {
                zones: catalog(self.now),
                active: 0,
            },
        });
    }

    /// The month or the clock for a field of the open form.
    pub fn pick_moment(&mut self, field: When, from: [f32; 4]) {
        let Some(moment) = self.moment(field) else {
            return;
        };
        let what = if moment.is_date() {
            let day = moment.day().unwrap_or_else(|| self.now.date());
            What::Day {
                field,
                shown: dates::month_start(day),
            }
        } else {
            What::Clock(field)
        };
        self.picker = Some(Picker {
            from,
            edit: TextEdit::new(""),
            what,
        });
    }

    pub fn turn_month(&mut self, by: i32) {
        if let Some(What::Day { shown, .. }) = self.picker.as_mut().map(|picker| &mut picker.what) {
            *shown = dates::add_months(*shown, by);
        }
    }

    pub fn picks_zone(&self) -> bool {
        let what = self.picker.as_ref().map(|picker| &picker.what);
        matches!(what, Some(What::Zone { .. }))
    }

    fn close_picker(&mut self, _: &mut Tx) {
        self.picker = None;
    }

    fn color_picked(&mut self, color: &str) {
        match self.picker.take().map(|picker| picker.what) {
            Some(What::Color {
                of: Painted::Calendar(id),
                ..
            }) => {
                self.change_list("setCalendarColor", id, color);
            }
            Some(What::Color {
                of: Painted::Link, ..
            }) => self.paint_link(color),
            _ => {}
        }
    }

    /// Changes a calendar itself, and reads the list it is in again.
    fn change_list(&self, name: &'static str, id: String, to: &str) {
        let args = [id.as_str().into(), to.into()];
        self.ask(
            name,
            args,
            move |s, answer: Result<serde_json::Value, String>, tx| match answer {
                Ok(_) if is_feed(&id) => s.load_feeds(),
                Ok(_) => s.load_accounts(),
                Err(message) => s.toast(message, tx),
            },
        );
    }

    /// A calendar from a link has no name of its own that MyCal could change, so the name is kept here.
    pub fn rename_feed(&mut self, id: &str) {
        let (id, name) = (id.to_owned(), self.sources.title_of(id).to_owned());
        self.ask_text(
            "Rename calendar",
            "Name",
            &name,
            false,
            move |s, name, _| {
                if !name.is_empty() {
                    s.change_list("renameFeed", id.clone(), &name);
                }
            },
        );
    }

    fn color_typed(&mut self) {
        let Some(edit) = edit(self) else {
            return;
        };
        let shown: String = edit.text.to_uppercase().chars().take(7).collect();
        if shown != edit.text {
            let (anchor, focus) = (edit.anchor, edit.focus);
            edit.replace_text(&shown);
            let end = shown.len();
            (edit.anchor, edit.focus) = (anchor.min(end), focus.min(end));
        }
    }

    fn save_color(&mut self) {
        let typed = edit(self).map(|edit| edit.text.to_lowercase());
        if let Some(typed) = typed.filter(|typed| is_hex(typed)) {
            self.color_picked(&format!("#{}", typed.trim_start_matches('#')));
        }
    }

    fn zone_picked(&mut self, at: usize) {
        let Some(picker) = &self.picker else {
            return;
        };
        let What::Zone { zones, .. } = &picker.what else {
            return;
        };
        let picked = search(zones, &picker.edit.text).get(at).map(|zone| zone.id);
        if let Some(zone) = picked {
            self.picker = None;
            self.change_settings(|settings| add_zone(&mut settings.zone_columns, zone));
        }
    }

    fn zone_key(&mut self, event: &KeyEvent) -> bool {
        let Some(picker) = &mut self.picker else {
            return false;
        };
        let What::Zone { zones, active } = &mut picker.what else {
            return false;
        };
        let count = search(zones, &picker.edit.text).len();
        if let Some(to) = search::moved(*active, count, event) {
            *active = to;
            return true;
        }
        if event.key == Key::Enter {
            let at = *active;
            self.zone_picked(at);
            return true;
        }
        false
    }
}

fn colors(t: &Theme, current: &str) -> El {
    let radius = |size: f32| if t.round_swatch { size / 2.0 } else { t.r_s };
    let swatch = |code: &'static str| {
        let color = parse(code);
        let button = pressable(t, format!("color-{code}"), code, move |s, _| {
            s.color_picked(code);
        })
        .role("option")
        .size(SWATCH, SWATCH)
        .radius(radius(SWATCH))
        .center()
        .fill(color);
        if code.eq_ignore_ascii_case(current) {
            let ring = |spread, color| rune::Shadow {
                spread,
                color,
                ..kit::ring_inside(0.0, color)
            };
            let ring = |spread, color| rune::Shadow {
                inset: false,
                ..ring(spread, color)
            };
            kit::shadowed(button, vec![ring(2.0, t.surface), ring(3.5, color)])
                .checked(true)
                .child(icon(&icons::PICKED_COLOR, 12.0).color(Color::WHITE))
        } else {
            button
        }
    };
    let lines = COLORS.chunks(6).map(|line| {
        row()
            .gap(8.0)
            .children(line.iter().map(|code| swatch(code)))
    });
    col()
        .role("listbox")
        .label("Colors")
        .gap(8.0)
        .children(lines)
}

fn color_view(s: &State, t: &Theme, picker: &Picker, current: &str) -> El {
    let typed = &picker.edit.text;
    let valid = is_hex(typed);
    let shown = if valid {
        parse(&format!("#{}", typed.trim_start_matches('#')))
    } else {
        parse(current)
    };
    let radius = if t.round_swatch { 8.0 } else { t.r_s };
    let field = bare_field(
        t,
        "color-hex",
        "Color as hex",
        &picker.edit,
        "",
        t.control_text,
    )
    .spellcheck(false)
    .on_edit_opt(edit)
    .on_input_change(|s: &mut State, _: &mut Tx| s.color_typed())
    .on_submit(|s: &mut State, _: &mut Tx| s.save_color())
    .size(t.own_field, 28.0)
    .px(8.0);
    let field = framed(
        t,
        watched(field, "color-hex"),
        s.has_caret("color-hex"),
        !valid,
    );
    let other = row()
        .gap(8.0)
        .items_center()
        .child(el().size(16.0, 16.0).radius(radius).fill(shown))
        .child(field);
    let content = col()
        .padding(12.0)
        .gap(16.0)
        .child(colors(t, current))
        .child(other);
    let (side, align) = (Side::Bottom, Align::End);
    let close = State::close_picker;
    popover(
        t,
        s,
        "picker",
        "Calendar color",
        picker.from,
        side,
        align,
        t.own_field + 48.0,
        content,
        close,
    )
}

fn zone_line(t: &Theme, zone: &Zone, use_24_hour: bool, width: f32) -> Hit {
    let size = t.control_text;
    let clock = dates::time(zone.clock, use_24_hour);
    let time = format!("{} · {clock}", zone.offset);
    let wide = |content: &str, style| css(rune::text::measure(content, &[], style, None).0);
    let numbers = t.numeric(t.font(size, 400.0));
    let city = t.font(size, 500.0);
    let room = width - wide(&zone.city, city) - wide(&time, numbers) - 16.0;
    let region = cut_text(
        &zone.region,
        t.font(size, 400.0),
        t.text_2,
        room,
        |words, _| words,
    );
    let line = row()
        .w(width)
        .gap(8.0)
        .child(text(zone.city.clone()).font(city).color(t.text).nowrap())
        .child(el().w(room).child(region))
        .child(text(time).font(numbers).color(t.text_2).nowrap());
    Hit::new(css(size * 1.4) + 12.0, line)
}

fn zone_view(s: &State, t: &Theme, picker: &Picker, zones: &[Zone], active: usize) -> El {
    let width = ZONE_WIDTH - 20.0;
    let hint = "Search city, country or GMT+2";
    let input = bare_field(
        t,
        "zone-search",
        "Search time zones",
        &picker.edit,
        hint,
        t.control_text,
    )
    .on_edit_opt(edit)
    .on_input_change(|s: &mut State, _: &mut Tx| {
        if let Some(Picker {
            what: What::Zone { active, .. },
            ..
        }) = &mut s.picker
        {
            *active = 0;
        }
    })
    .on_input_key(|s: &mut State, event: &KeyEvent, _: &mut Tx| s.zone_key(event))
    .autofocus()
    .grow(1.0)
    .h(t.control);
    let mut field = row()
        .size(width, t.control)
        .px(8.0)
        .items_center()
        .child(watched(input, "zone-search"));
    if !picker.edit.text.is_empty() {
        let clear = search::clear(s, t, "zone-clear", |s| {
            if let Some(edit) = edit(s) {
                edit.replace_text("");
            }
        });
        field = field.child(clear);
    }
    let field = framed(t, field, s.has_caret("zone-search"), false);
    let found = search(zones, &picker.edit.text);
    let use_24_hour = s.prefs.settings.use_24_hour;
    let hits = found
        .iter()
        .map(|zone| zone_line(t, zone, use_24_hour, width - 16.0));
    let pick = |s: &mut State, at, _: &mut Tx| s.zone_picked(at);
    let (list, _) = search::results(t, "zones", hits.collect(), active, (width, 0.0), pick);
    let content = col()
        .padding(10.0)
        .gap(16.0)
        .child(field)
        .children((!found.is_empty()).then_some(list));
    let (side, align) = (Side::Bottom, Align::Start);
    let close = State::close_picker;
    popover(
        t,
        s,
        "picker",
        "Add time zone",
        picker.from,
        side,
        align,
        ZONE_WIDTH,
        content,
        close,
    )
}

fn beside_field(s: &State, t: &Theme, picker: &Picker, field: When, width: f32, content: El) -> El {
    let (side, align) = (Side::Bottom, Align::End);
    let close = State::close_picker;
    // The keys go back into the field.
    popover(
        t,
        s,
        "picker",
        field.name(),
        picker.from,
        side,
        align,
        width,
        content,
        close,
    )
    .focus_return(when::part_key(field, 0))
}

pub fn view(s: &State, t: &Theme) -> Option<El> {
    let picker = s.picker.as_ref()?;
    Some(match &picker.what {
        What::Color { current, .. } => color_view(s, t, picker, current),
        What::Zone { zones, active } => zone_view(s, t, picker, zones, *active),
        What::Day { field, shown } => {
            let content = when::month(s, t, *field, *shown);
            beside_field(s, t, picker, *field, when::MONTH_WIDTH, content)
        }
        What::Clock(field) => {
            let width = when::clock_width(s.prefs.settings.use_24_hour);
            beside_field(s, t, picker, *field, width, when::clock(s, t, *field))
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn zones() -> Vec<Zone> {
        let day = chrono::NaiveDate::from_ymd_opt(2026, 11, 20);
        catalog(
            day.unwrap_or_default()
                .and_hms_opt(12, 0, 0)
                .unwrap_or_default(),
        )
    }

    #[test]
    fn every_zone_has_its_offset() {
        let zones = zones();
        assert_eq!(zones.len(), ZONE_NAMES.lines().count());
        let of = |id| {
            zones
                .iter()
                .find(|zone| zone.id == id)
                .map(|zone| zone.offset.as_str())
        };
        assert_eq!(of("America/New_York"), Some("GMT-5"));
        assert_eq!(of("Asia/Katmandu"), Some("GMT+5:45"));
        assert!(zones.is_sorted_by_key(|zone| zone.minutes));
    }

    #[test]
    fn a_city_that_starts_with_the_word_comes_first() {
        let zones = zones();
        let found = search(&zones, "san");
        assert!(found[0].city.starts_with("San"), "{}", found[0].city);
        let found = search(&zones, "gmt+1 rome");
        assert_eq!(
            found.iter().map(|zone| zone.id).collect::<Vec<_>>(),
            ["Europe/Rome"]
        );
        assert!(search(&zones, "atlantis").is_empty());
    }

    #[test]
    fn a_new_zone_goes_on_the_left_once() {
        let mut columns = vec![];
        for zone in [
            "local",
            "Asia/Tokyo",
            "Asia/Tokyo",
            "Europe/Rome",
            "Asia/Dubai",
            "UTC",
        ] {
            add_zone(&mut columns, zone);
        }
        let ids: Vec<&str> = columns.iter().map(|column| column.zone.as_str()).collect();
        assert_eq!(ids, ["Asia/Dubai", "Europe/Rome", "Asia/Tokyo", "local"]);
    }

    #[test]
    fn a_color_has_six_digits() {
        assert!(is_hex("#1e8e5a") && is_hex("1E8E5A"));
        assert!(!is_hex("#1e8e5") && !is_hex("#1e8e5g"));
    }
}
