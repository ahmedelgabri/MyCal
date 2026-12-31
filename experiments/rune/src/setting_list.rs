//! Every setting once: its words, where it stands in Settings, and how to read and change it. Settings and
//! the command menu both show this list. As `src/renderer/setting-list.ts`.

use std::sync::LazyLock;

use rune::Icon;

use crate::icons;
use crate::language;
use crate::prefs::{Animations, AppIcon, Appearance, Feel, Settings, Side, SidebarMode, ThemeName};
use crate::secondary::{Calendar, Language};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Section {
    General,
    Calendar,
    Events,
    Appearance,
    Layout,
    Notifications,
    Accounts,
    Shortcuts,
    About,
}

impl Section {
    pub const ALL: [(Self, &str, &Icon); 9] = [
        (Self::General, "General", &icons::GEAR),
        (Self::Calendar, "Calendar", &icons::CALENDAR),
        (Self::Events, "Events", &icons::LINES),
        (Self::Appearance, "Appearance", &icons::LOOKS),
        (Self::Layout, "Layout", &icons::MAC),
        (Self::Notifications, "Notifications", &icons::BELL),
        (Self::Accounts, "Accounts", &icons::PERSON),
        (Self::Shortcuts, "Shortcuts", &icons::KEYS),
        (Self::About, "About", &icons::INFO),
    ];
}

/// The words of a setting, and its place.
pub struct Spec {
    /// Its name in the code of MyCal, for the keys of what shows it.
    pub key: &'static str,
    pub label: &'static str,
    /// What it does, under its name; empty when the name says it all.
    pub hint: &'static str,
    pub section: Section,
    /// The group it stands in, which the command menu also searches.
    pub group: &'static str,
    /// It works only with a Google account, and is hidden without one.
    pub google: bool,
    /// Its name in the command menu, where the group is not there to explain it; empty for the label.
    command: &'static str,
}

impl Spec {
    const fn new(
        key: &'static str,
        section: Section,
        group: &'static str,
        label: &'static str,
        hint: &'static str,
    ) -> Self {
        Self {
            key,
            label,
            hint,
            section,
            group,
            google: false,
            command: "",
        }
    }

    const fn for_google(self) -> Self {
        Self {
            google: true,
            ..self
        }
    }

    const fn as_command(self, command: &'static str) -> Self {
        Self { command, ..self }
    }

    pub const fn command(&self) -> &'static str {
        if self.command.is_empty() {
            self.label
        } else {
            self.command
        }
    }
}

/// A setting that is on or off.
pub struct Toggle {
    pub spec: Spec,
    pub get: fn(&Settings) -> bool,
    pub set: fn(&mut Settings, bool),
}

/// A setting that is one of a few values, which go by their place.
pub struct Choice {
    pub spec: Spec,
    pub labels: LazyLock<Vec<&'static str>>,
    /// In a list that drops down; otherwise the choices are all in view.
    pub in_list: bool,
    pub get: fn(&Settings) -> Option<usize>,
    pub set: fn(&mut Settings, usize),
}

macro_rules! toggles {
    ($($name:ident = $field:ident, $spec:expr;)*) => {
        $(pub static $name: Toggle = Toggle {
            spec: $spec,
            get: |settings| settings.$field,
            set: |settings, on| settings.$field = on,
        };)*
        pub static TOGGLES: &[&Toggle] = &[$(&$name),*];
    };
}

macro_rules! choices {
    ($($name:ident = $field:ident, $in_list:literal, $spec:expr, [$($label:expr => $value:expr),* $(,)?];)*) => {
        $(pub static $name: Choice = Choice {
            spec: $spec,
            labels: LazyLock::new(|| vec![$($label),*]),
            in_list: $in_list,
            get: |settings| [$($value),*].iter().position(|value| *value == settings.$field),
            set: |settings, at| if let Some(value) = [$($value),*].get(at) {
                settings.$field = *value;
            },
        };)*
        pub static CHOICES: &[&Choice] = &[$(&$name),*];
    };
}

use Section as At;

toggles! {
    OPEN_AT_LOGIN = open_at_login, Spec::new(
        "openAtLogin", At::General, "General", "Open at login",
        "MyCal starts in the menu bar, without a window.",
    );
    CHECK_FOR_UPDATES = check_for_updates, Spec::new(
        "checkForUpdates", At::General, "General", "Check for updates automatically",
        "Downloads updates in the background. Installs when you quit MyCal completely.",
    );
    MENU_BAR_ALL_DAY = menu_bar_all_day, Spec::new(
        "menuBarAllDay", At::General, "Menu bar", "All-day events", "In the menu, above the others.",
    ).as_command("All-day events in the menu bar");
    SHOW_WEEKENDS = show_weekends, Spec::new(
        "showWeekends", At::Calendar, "Week and time", "Show weekends", "",
    );
    SHOW_WEEK_NUMBERS = show_week_numbers, Spec::new(
        "showWeekNumbers", At::Calendar, "Week and time", "Show week numbers", "",
    );
    SHADE_WORKING_HOURS = shade_working_hours, Spec::new(
        "shadeWorkingHours", At::Calendar, "Working hours", "Shade time outside working hours", "",
    );
    SHOW_DECLINED = show_declined, Spec::new(
        "showDeclined", At::Events, "What is shown", "Show declined events", "Dashed and struck through.",
    );
    SHOW_WORKING_LOCATION = show_working_location, Spec::new(
        "showWorkingLocation", At::Events, "What is shown", "Show working location",
        "Home or an office, as a label above the day.",
    );
    AUTO_GOOGLE_MEET = auto_google_meet, Spec::new(
        "autoGoogleMeet", At::Events, "Guests", "Automatically add Google Meet to new events with guests",
        "On Google calendars. You can change this for each event.",
    ).for_google();
    SUGGEST_MAP_PLACES = suggest_map_places, Spec::new(
        "suggestMapPlaces", At::Events, "Places", "Suggest places from Apple Maps",
        "What you type in Location goes to Apple.",
    );
    SKY = sky, Spec::new("sky", At::Appearance, "Sky", "Sky behind the logo", "Follows the time of day.");
    REAL_SUN = real_sun, Spec::new(
        "realSun", At::Appearance, "Sky", "Real sunrise and sunset",
        "Uses where this Mac is. When off: 6:00 to 19:30.",
    );
    SHOW_UP_NEXT = show_up_next, Spec::new(
        "showUpNext", At::Layout, "Sidebar", "Show Up next", "Show quick actions 30 minutes before the next timed event today.",
    );
    SIDEBAR_HIDDEN = sidebar_hidden, Spec::new("sidebarHidden", At::Layout, "Sidebar", "Hide sidebar", "");
    REVEAL_SIDEBAR_AT_EDGE = reveal_sidebar_at_edge, Spec::new(
        "revealSidebarAtEdge", At::Layout, "Sidebar", "When hidden, show it at the window edge",
        "Move the pointer to the edge to see it.",
    ).as_command("Show the hidden sidebar at the window edge");
    NOTIFICATIONS = notifications, Spec::new(
        "notifications", At::Notifications, "Notifications", "Notify me before events",
        "At the alert times that each event has.",
    );
}

choices! {
    MENU_BAR_DAYS = menu_bar_days, true, Spec::new(
        "menuBarDays", At::General, "Menu bar", "Days in the menu", "Today, and the days after it.",
    ).as_command("Days in the menu bar's menu"), [
        "Today" => 1, "2 days" => 2, "3 days" => 3, "4 days" => 4, "5 days" => 5, "6 days" => 6, "7 days" => 7,
    ];
    WEEK_START = week_start, false, Spec::new(
        "weekStart", At::Calendar, "Week and time", "Week starts on", "",
    ), [language::weekday(1) => 1, language::weekday(0) => 0, language::weekday(6) => 6];
    TIME_FORMAT = use_24_hour, false, Spec::new(
        "use24Hour", At::Calendar, "Week and time", "Time format", "",
    ), ["13:00" => true, "1:00 PM" => false];
    DAY_COUNT = day_count, true, Spec::new(
        "dayCount", At::Calendar, "Week and time", "Days in the days view",
        "Keys 2 to 6 change it while you look at the calendar.",
    ), ["2 days" => 2, "3 days" => 3, "4 days" => 4, "5 days" => 5, "6 days" => 6];
    SECONDARY = secondary_calendar, true, Spec::new(
        "secondaryCalendar", At::Calendar, "Week and time", "Secondary calendar", "",
    ), [
        "None" => Calendar::None, "Hijri (Umm al-Qura)" => Calendar::UmmAlQura,
        "Hijri (Civil)" => Calendar::Civil, "Hebrew" => Calendar::Hebrew,
        "Persian" => Calendar::Persian, "Chinese" => Calendar::Chinese,
    ];
    HIJRI_LANGUAGE = hijri_language, false, Spec::new(
        "hijriLanguage", At::Calendar, "Week and time", "Hijri date language", "",
    ), ["English" => Language::English, "العربية" => Language::Arabic];
    FEED_REFRESH = feed_refresh_minutes, true, Spec::new(
        "feedRefreshMinutes", At::Events, "Calendars from links", "Fetch every", "",
    ).as_command("Fetch calendars from links every"), [
        "1 minute" => 1, "5 minutes" => 5, "10 minutes" => 10, "15 minutes" => 15, "30 minutes" => 30,
    ];
    APPEARANCE = appearance, false, Spec::new(
        "appearance", At::Appearance, "Theme", "Light or dark", "",
    ), ["System" => Appearance::System, "Light" => Appearance::Light, "Dark" => Appearance::Dark];
    THEME = theme, false, Spec::new("theme", At::Appearance, "Theme", "Theme", ""), [
        "Classic" => ThemeName::Classic, "Daylight" => ThemeName::Daylight,
        "Pebble" => ThemeName::Pebble, "Dial" => ThemeName::Dial,
    ];
    APP_ICON = app_icon, false, Spec::new("appIcon", At::Appearance, "Dock icon", "Dock icon", ""), [
        "Theme" => AppIcon::Theme,
        "Classic" => AppIcon::Of(ThemeName::Classic), "Daylight" => AppIcon::Of(ThemeName::Daylight),
        "Pebble" => AppIcon::Of(ThemeName::Pebble), "Dial" => AppIcon::Of(ThemeName::Dial),
    ];
    ANIMATIONS = animations, false, Spec::new(
        "animations", At::Appearance, "Motion", "Animations", "",
    ), ["On" => Animations::On, "Off" => Animations::Off];
    ANIMATION_FEEL = animation_feel, false, Spec::new(
        "animationFeel", At::Appearance, "Motion", "Feel",
        "Natural takes its time. Snappy is about twice as fast and moves half as far. Has an effect only when animations run.",
    ).as_command("Animation feel"), ["Natural" => Feel::Natural, "Snappy" => Feel::Snappy];
    SIDEBAR_MODE = sidebar_mode, false, Spec::new(
        "sidebarMode", At::Layout, "Sidebar", "Show", "",
    ).as_command("Sidebar content"), ["Calendars" => SidebarMode::Calendars, "Agenda" => SidebarMode::Agenda];
    SIDEBAR_SIDE = sidebar_side, false, Spec::new(
        "sidebarSide", At::Layout, "Sidebar", "Position", "",
    ).as_command("Sidebar position"), ["Left" => Side::Left, "Right" => Side::Right];
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_choice_reads_back_what_it_sets() {
        for choice in CHOICES {
            let mut settings = Settings::default();
            for at in 0..choice.labels.len() {
                (choice.set)(&mut settings, at);
                assert_eq!((choice.get)(&settings), Some(at), "{}", choice.spec.key);
            }
        }
    }
}
