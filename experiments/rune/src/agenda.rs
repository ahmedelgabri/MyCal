//! Today as a list, for the sidebar. As `src/renderer/agenda.ts`.

use rune::{El, col, el, row, text};

use crate::dates;
use crate::grid::Entry;
use crate::kit::{pressable, words};
use crate::model::Reply;
use crate::state::State;
use crate::theme::Theme;

/// The events of today, with those that started yesterday. A working location is a label of the day.
pub fn items(s: &State) -> Vec<&Entry> {
    let (start, end) = (
        dates::midnight(s.now.date()),
        dates::midnight(dates::add(s.now.date(), 1)),
    );
    let today = s.grid.entries.iter().filter(|entry| {
        entry.start < end && entry.end > start && s.grid.event(entry).working_location.is_none()
    });
    let mut items: Vec<&Entry> = today.collect();
    items.sort_by_key(|entry| (!s.grid.event(entry).all_day, entry.start, entry.event));
    items
}

pub fn next(s: &State) -> Option<&Entry> {
    items(s).into_iter().find(|entry| {
        let event = s.grid.event(entry);
        !event.all_day && event.response != Some(Reply::Declined) && entry.start >= s.now
    })
}

pub fn list(s: &State, t: &Theme) -> El {
    let use_24_hour = s.prefs.settings.use_24_hour;
    let items = items(s);
    let upcoming = items
        .iter()
        .find(|entry| !s.grid.event(entry).all_day && entry.start > s.now)
        .map(|entry| entry.key.clone());
    let title = text(s.now.format("%A, %b %-d").to_string())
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
    for entry in items {
        let event = s.grid.event(entry);
        if upcoming.as_ref() == Some(&entry.key) {
            let now = text(dates::time(s.now, use_24_hour))
                .font(t.numeric(t.lined(12.0, 500.0, 16.0)))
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
            .font(t.numeric(t.lined(12.0, 400.0, 16.0)))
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
