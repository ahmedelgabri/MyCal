//! What the app around the window has to know of it: the settings that it acts on, and the calendars that
//! its menu bar names. As `applyToMainProcess` in `src/renderer/main.tsx`.

use std::collections::BTreeSet;

use rune::Tx;
use serde_json::json;

use crate::ask::Ask;
use crate::keys;
use crate::prefs::Settings;
use crate::setting_list::Section;
use crate::settings_view::Start;
use crate::state::State;

/// Whether one of these settings is another one than before, or there was nothing before.
macro_rules! changed {
    ($before:expr, $now:expr, $($field:ident),+) => {
        $before.is_none_or(|before: &Settings| $(before.$field != $now.$field)||+)
    };
}

impl State {
    pub fn change_settings(&mut self, change: impl FnOnce(&mut Settings)) {
        let before = self.prefs.settings.clone();
        change(&mut self.prefs.settings);
        if before == self.prefs.settings {
            return;
        }
        self.prefs.save();
        self.peeking = false;
        self.place_again(&before);
        self.redraw();
        if let Some(Ask::Settings(opened)) = self.asks.iter_mut().find(|ask| ask.is_settings()) {
            opened.changed(&before, &self.prefs.settings);
        }
        self.tell_settings(Some(&before));
    }

    pub fn toggle_sidebar(&mut self) {
        self.change_settings(|settings| settings.sidebar_hidden ^= true);
    }

    /// Counts the columns of the calendar again when a setting says how many there are.
    fn place_again(&mut self, before: &Settings) {
        let now = &self.prefs.settings;
        let same = |a: &Settings| (a.day_count, a.show_weekends, a.week_start);
        if same(before) != same(now) {
            self.grid.place_again(now);
            if self.grid.needs_events() {
                self.load_events();
            }
        } else if before.zone_columns == now.zone_columns {
            return;
        }
        self.unfit();
    }

    /// Turns the automatic updates on or off. The menu bar can go on with the checks after the window is
    /// closed, so the choice shows only once it is kept.
    pub fn check_for_updates(&mut self, on: bool, _: &mut Tx) {
        self.ask(
            "setAutomaticUpdates",
            [on.into(), "user".into()],
            |s, kept: Result<bool, String>, tx| {
                s.update_save_failed = kept.is_err();
                match kept {
                    Ok(kept) => s.change_settings(|settings| settings.check_for_updates = kept),
                    Err(_) => s.open_settings(Start::at(Section::General), tx),
                }
            },
        );
    }

    /// Tells all that the app acts on, at the start, or what is another than before.
    pub fn tell_settings(&mut self, before: Option<&Settings>) {
        let now = &self.prefs.settings;
        if changed!(before, now, appearance) {
            self.tell("setAppearance", [now.appearance.wire().into()]);
        }
        if before.is_none() {
            self.ask(
                "setAutomaticUpdates",
                [now.check_for_updates.into(), "startup".into()],
                |s, kept: Result<bool, String>, tx| {
                    if kept.is_err() {
                        s.toast(
                            "Could not save automatic update settings. Automatic checks are off.",
                            tx,
                        );
                    }
                    let on = kept.unwrap_or(false);
                    s.change_settings(|settings| settings.check_for_updates = on);
                },
            );
        }
        if changed!(before, now, open_at_login) {
            self.tell("setOpenAtLogin", [now.open_at_login.into()]);
        }
        if changed!(before, now, feed_refresh_minutes) {
            self.tell("setFeedRefreshMinutes", [now.feed_refresh_minutes.into()]);
        }
        if changed!(before, now, notifications, muted_calendars, use_24_hour) {
            let notifications = json!({
                "enabled": now.notifications,
                "muted": now.muted_calendars,
                "use24Hour": now.use_24_hour,
            });
            self.tell("setNotifications", [notifications]);
        }
        if changed!(
            before,
            now,
            menu_bar_hidden,
            menu_bar_all_day,
            menu_bar_days,
            use_24_hour
        ) {
            self.tell_menu_bar();
        }
        if changed!(before, now, shortcuts) {
            let shortcuts = keys::SHORTCUTS.iter().filter(|one| !one.menu.is_empty());
            let shortcuts: serde_json::Map<_, _> = shortcuts
                .map(|one| {
                    let key = keys::key_of(one.action, &now.shortcuts);
                    (one.menu.to_owned(), key.into())
                })
                .collect();
            self.tell("setMenuShortcuts", [shortcuts.into()]);
        }
    }

    /// The events that the menu bar shows. One that the calendar hides is not there either.
    fn tell_menu_bar(&self) {
        let now = &self.prefs.settings;
        let hidden: BTreeSet<&String> = now
            .menu_bar_hidden
            .iter()
            .chain(&self.prefs.hidden)
            .collect();
        let menu_bar = json!({
            "hidden": hidden,
            "allDay": now.menu_bar_all_day,
            "days": now.menu_bar_days,
            "use24Hour": now.use_24_hour,
        });
        self.tell("setMenuBar", [menu_bar]);
    }

    /// Other calendars are hidden than before.
    pub fn hidden_changed(&mut self) {
        self.prefs.save();
        self.redraw();
        self.tell_menu_bar();
    }

    pub fn tell_calendars(&self) {
        let calendars = self.sources.all.iter().map(|choice| {
            let mut one =
                json!({ "sourceId": choice.id, "title": choice.title, "color": choice.color });
            if !choice.account.is_empty() {
                one["account"] = choice.account.as_str().into();
            }
            one
        });
        let calendars: Vec<_> = calendars.collect();
        self.tell("setCalendarList", [calendars.into()]);
    }
}
