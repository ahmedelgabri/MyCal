//! Today as a list, for the sidebar. As `src/renderer/agenda.ts`.

use chrono::NaiveDate;
use rune::{El, col, el, row, text};

use crate::dates;
use crate::grid::{Entry, Grid};
use crate::kit::{pressable, words};
use crate::language;
use crate::model::{Event, Events, Reply};
use crate::prefs::SidebarMode;
use crate::state::State;
use crate::theme::Theme;

/// The events of today, read apart from the calendar's while it shows other days.
pub struct Today {
    day: NaiveDate,
    /// None until they come, or when they could not be read.
    pub grid: Option<Grid>,
    failed: bool,
}

impl State {
    /// The calendar has the events of today.
    fn has_today(&self) -> bool {
        let today = self.now.date();
        let loaded = self.grid.loaded;
        loaded.is_some_and(|(first, after)| first <= today && after > today)
    }

    /// Asks for the events of today when something shows them and the calendar does not have them.
    pub fn load_today(&mut self) {
        let (settings, day) = (&self.prefs.settings, self.now.date());
        let wanted = settings.show_up_next || settings.sidebar_mode == SidebarMode::Agenda;
        if !wanted || self.grid.loaded.is_none() || self.has_today() {
            return;
        }
        if self.today.as_ref().is_none_or(|today| today.day != day) {
            self.today = Some(Today {
                day,
                grid: None,
                failed: false,
            });
        }
        let args = [day, dates::add(day, 1)].map(|day| dates::wire(dates::midnight(day)).into());
        self.ask(
            "events",
            args,
            move |s, events: Result<Events, String>, _| {
                let Some(today) = s.today.as_mut().filter(|today| today.day == day) else {
                    return;
                };
                today.failed = events.is_err();
                today.grid = events.ok().map(|events| {
                    let mut grid = Grid::new(&s.prefs, day);
                    grid.events = events.events;
                    grid
                });
                s.hide_deleted();
                s.redraw();
            },
        );
    }

    /// `load_today`, unless it was done for this day.
    pub fn check_today(&mut self) {
        let day = self.now.date();
        if self.today.as_ref().is_none_or(|today| today.day != day) {
            self.load_today();
        }
    }
}

/// The grid that has the events of today, once they are read.
fn grid(s: &State) -> Option<&Grid> {
    if s.has_today() {
        Some(&s.grid)
    } else {
        let today = s.today.as_ref()?;
        today.grid.as_ref().filter(|_| today.day == s.now.date())
    }
}

/// The events of today, with those that started yesterday. A working location is a label of the day.
fn items(s: &State) -> Vec<(&Entry, &Event)> {
    let Some(grid) = grid(s) else {
        return vec![];
    };
    let (start, end) = (
        dates::midnight(s.now.date()),
        dates::midnight(dates::add(s.now.date(), 1)),
    );
    let all = grid.entries.iter().map(|entry| (entry, grid.event(entry)));
    let today = all.filter(|(entry, event)| {
        entry.start < end && entry.end > start && event.working_location.is_none()
    });
    let mut items: Vec<_> = today.collect();
    items.sort_by_key(|(entry, event)| (!event.all_day, entry.start, entry.event));
    items
}

pub fn next(s: &State) -> Option<(&Entry, &Event)> {
    items(s).into_iter().find(|(entry, event)| {
        !event.all_day
            && event.response != Some(Reply::Declined)
            && entry.start > s.now
            && entry.start - s.now <= chrono::Duration::minutes(30)
    })
}

pub fn list(s: &State, t: &Theme) -> El {
    let use_24_hour = s.prefs.settings.use_24_hour;
    if grid(s).is_none() {
        let failed = s.today.as_ref().is_some_and(|today| today.failed);
        let state = if failed {
            "Could not load today’s events."
        } else {
            "Loading today’s events…"
        };
        return col().child(text(state).font(t.font(13.0, 400.0)).color(t.text_2));
    }
    let items = items(s);
    let upcoming = items
        .iter()
        .find(|(entry, event)| !event.all_day && entry.start > s.now)
        .map(|(entry, _)| entry.key.clone());
    let title = text(language::day(s.now.date(), language::LONG_WEEKDAY_AND_DAY))
        .font(t.lined(12.0, 600.0, 16.0))
        .color(t.text_2);
    let mut list = col()
        .key("agenda")
        .w_full()
        .gap(4.0)
        .role("region")
        .label("Today’s agenda")
        .child(row().px(6.0).child(title).role("heading"));
    if items.is_empty() {
        return list.child(row().padding(6.0).child(words(
            t,
            "No events today",
            13.0,
            400.0,
            t.text_2,
        )));
    }
    for (entry, event) in items {
        if upcoming.as_ref() == Some(&entry.key) {
            let now = text(dates::time(s.now, use_24_hour))
                .font(t.tabular(t.lined(12.0, 500.0, 16.0)))
                .color(t.now);
            list = list.child(
                row()
                    .px(6.0)
                    .gap(8.0)
                    .items_center()
                    .child(now)
                    .child(el().h(1.0).grow(1.0).fill(t.now.alpha(0.5))),
            );
        }
        let color = if entry.end <= s.now { t.text_2 } else { t.text };
        let mut name = text(event.title.clone())
            .font(t.font(13.0, 500.0))
            .color(color)
            .truncate();
        if event.response == Some(Reply::Declined) {
            name = name.strike(0, event.title.len(), None);
        }
        let hours = if event.all_day {
            "All day".into()
        } else {
            dates::range(entry.start, entry.end, use_24_hour)
        };
        let free = if event.busy { "" } else { " · Free" };
        let time = text(format!("{hours}{free}"))
            .font(t.tabular(t.lined(12.0, 400.0, 16.0)))
            .color(t.text_2);
        let key = entry.key.clone();
        list = list.child(
            pressable(
                t,
                format!("agenda-{}", entry.key),
                event.title.as_str(),
                move |s, tx| s.open_event(&key, tx),
            )
            .px(6.0)
            .py(4.0)
            .gap(8.0)
            .items_stretch()
            .radius(t.r_m)
            .hover(t.hover)
            .child(el().w(2.0).radius(1.0).fill(t.drawable(entry.color)))
            .child(col().min_w(0.0).shrink().child(name).child(time)),
        );
    }
    list
}
