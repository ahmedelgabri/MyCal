//! What the window keeps between launches: the settings, the calendars switched off, and the like.
//! MyCal keeps these in the page's local storage; here they are one JSON file in the profile. The
//! first start takes over the values that the import copied from MyCal.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use rune::WindowPlacement;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::keys::Action;
use crate::model::{Event, Reply};
use crate::secondary::{Calendar, Language};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemeName {
    Classic,
    Daylight,
    Pebble,
    Dial,
}

impl ThemeName {
    pub const ALL: [(Self, &str, &str); 4] = [
        (Self::Classic, "Classic", "Plain and quiet."),
        (Self::Daylight, "Daylight", "Cool paper, a warm sun."),
        (Self::Pebble, "Pebble", "Soft, round, one violet."),
        (Self::Dial, "Dial", "Hairlines and a serif."),
    ];
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AppIcon {
    Theme,
    #[serde(untagged)]
    Of(ThemeName),
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Animations {
    On,
    Off,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Feel {
    Natural,
    Snappy,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Appearance {
    System,
    Light,
    Dark,
}

impl Appearance {
    pub const fn wire(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SidebarMode {
    Calendars,
    Agenda,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Left,
    Right,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
pub struct SunPlace {
    pub latitude: f64,
    pub longitude: f64,
}

/// A column of hours. `local` is this Mac's zone; an empty label shows the zone's short name.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub struct ZoneColumn {
    pub zone: String,
    pub label: String,
}
pub const LOCAL_ZONE: &str = "local";
pub const MAX_ZONE_COLUMNS: usize = 4;

/// Everything Settings controls. The names are those of `src/renderer/settings.ts`, so the settings of
/// MyCal can be read as they are.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub theme: ThemeName,
    pub app_icon: AppIcon,
    pub animations: Animations,
    pub animation_feel: Feel,
    pub sky: bool,
    pub real_sun: bool,
    pub sun_place: Option<SunPlace>,
    pub appearance: Appearance,
    pub open_at_login: bool,
    pub notifications: bool,
    pub check_for_updates: bool,
    pub muted_calendars: Vec<String>,
    pub menu_bar_hidden: Vec<String>,
    pub menu_bar_all_day: bool,
    pub menu_bar_days: u32,
    pub auto_google_meet: bool,
    pub suggest_map_places: bool,
    pub feed_refresh_minutes: u32,
    pub shortcuts: BTreeMap<Action, String>,
    pub day_count: u32,
    pub week_start: u32,
    #[serde(rename = "use24Hour")]
    pub use_24_hour: bool,
    pub show_weekends: bool,
    pub show_week_numbers: bool,
    pub secondary_calendar: Calendar,
    pub hijri_language: Language,
    pub shade_working_hours: bool,
    pub work_start: String,
    pub work_end: String,
    pub show_declined: bool,
    pub show_working_location: bool,
    /// The height of half an hour, in points.
    pub slot_height: f32,
    pub zone_columns: Vec<ZoneColumn>,
    pub all_day_collapsed: bool,
    pub sidebar_mode: SidebarMode,
    pub show_up_next: bool,
    pub sidebar_side: Side,
    pub sidebar_hidden: bool,
    pub reveal_sidebar_at_edge: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: ThemeName::Classic,
            app_icon: AppIcon::Theme,
            animations: Animations::On,
            animation_feel: Feel::Natural,
            sky: true,
            real_sun: false,
            sun_place: None,
            appearance: Appearance::System,
            open_at_login: false,
            notifications: true,
            check_for_updates: true,
            muted_calendars: vec![],
            menu_bar_hidden: vec![],
            menu_bar_all_day: false,
            menu_bar_days: 1,
            auto_google_meet: true,
            suggest_map_places: true,
            feed_refresh_minutes: 15,
            shortcuts: BTreeMap::new(),
            day_count: 4,
            week_start: 1,
            use_24_hour: true,
            show_weekends: true,
            show_week_numbers: true,
            secondary_calendar: Calendar::None,
            hijri_language: Language::English,
            shade_working_hours: true,
            work_start: "09:00".into(),
            work_end: "18:00".into(),
            show_declined: false,
            show_working_location: true,
            slot_height: 24.0,
            zone_columns: vec![ZoneColumn {
                zone: LOCAL_ZONE.into(),
                label: String::new(),
            }],
            all_day_collapsed: false,
            sidebar_mode: SidebarMode::Calendars,
            show_up_next: true,
            sidebar_side: Side::Right,
            sidebar_hidden: false,
            reveal_sidebar_at_edge: true,
        }
    }
}

const ZOOM_LEVELS: [f32; 6] = [14.0, 18.0, 24.0, 32.0, 40.0, 52.0];

impl Settings {
    /// Each value on its own: one that cannot be used gets its default and leaves the others as they are.
    fn read(stored: &Value) -> Self {
        let Ok(Value::Object(defaults)) = serde_json::to_value(Self::default()) else {
            return Self::default();
        };
        let mut kept = defaults.clone();
        for (name, value) in stored.as_object().into_iter().flatten() {
            if !defaults.contains_key(name) {
                continue;
            }
            let mut tried = defaults.clone();
            tried.insert(name.clone(), value.clone());
            if serde_json::from_value::<Self>(Value::Object(tried))
                .is_ok_and(|read| read.in_range())
            {
                kept.insert(name.clone(), value.clone());
            }
        }
        serde_json::from_value(Value::Object(kept)).unwrap_or_default()
    }

    fn in_range(&self) -> bool {
        (2..=6).contains(&self.day_count)
            && self.week_start < 7
            && (1..=7).contains(&self.menu_bar_days)
            && (1..=1440).contains(&self.feed_refresh_minutes)
            && self.slot_height.is_finite()
            && self.slot_height > 1.0
    }

    /// The next zoom level up or down, or the default one for 0.
    pub fn zoom(&mut self, step: i32) {
        let at = ZOOM_LEVELS
            .iter()
            .position(|level| *level >= self.slot_height)
            .unwrap_or(ZOOM_LEVELS.len() - 1);
        self.slot_height = match step {
            0 => Self::default().slot_height,
            _ => {
                ZOOM_LEVELS[at
                    .saturating_add_signed(step as isize)
                    .min(ZOOM_LEVELS.len() - 1)]
            }
        };
    }
}

/// Where the window was, in pixels: of a window that fills the screen, where it was before.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
pub struct Place {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    #[serde(default = "points")]
    scale: f64,
    maximized: bool,
}

fn points() -> f64 {
    1.0
}

impl From<Place> for WindowPlacement {
    fn from(place: Place) -> Self {
        Self {
            position: (place.x, place.y),
            content_size: (place.width, place.height),
            scale: place.scale,
            maximized: place.maximized,
            ..Self::default()
        }
    }
}

pub struct Prefs {
    file: Option<PathBuf>,
    saved: Map<String, Value>,
    pub settings: Settings,
    pub hidden: BTreeSet<String>,
    pub collapsed: BTreeSet<String>,
    pub order: Vec<String>,
    pub colors: BTreeMap<String, String>,
    pub default_calendar: Option<String>,
    pub view: Option<String>,
    /// The version of an update whose line over the calendar the user put away.
    pub dismissed_update: Option<String>,
    /// The first start welcomed the user.
    pub welcomed: bool,
    pub place: Option<Place>,
}

impl Prefs {
    /// `root` is the profile's folder. Without one, as in tests, nothing is written.
    pub fn open(root: Option<PathBuf>) -> Self {
        let read = |name: &str| {
            let text = std::fs::read_to_string(root.as_ref()?.join(name)).ok()?;
            serde_json::from_str::<Map<String, Value>>(&text).ok()
        };
        let imported = || {
            // Local storage holds text: most values are JSON in it, and a few are the text itself.
            let mut values = read("window-import.json")?;
            // MyCal keeps the place in points.
            if let Some(place) = read(".window-state.json").and_then(|mut all| all.remove("main")) {
                values.insert(PLACE.into(), place);
            }
            Some(
                values
                    .into_iter()
                    .map(|(key, value)| {
                        let parsed = value
                            .as_str()
                            .and_then(|text| serde_json::from_str(text).ok());
                        (key, parsed.unwrap_or(value))
                    })
                    .collect(),
            )
        };
        let saved = read(FILE).or_else(imported).unwrap_or_default();
        Self {
            file: root.map(|root| root.join(FILE)),
            ..Self::from_values(saved)
        }
    }

    /// From stored values by name. Nothing is written.
    pub fn from_values(saved: Map<String, Value>) -> Self {
        fn get<T: DeserializeOwned>(saved: &Map<String, Value>, key: &str) -> Option<T> {
            T::deserialize(saved.get(key)?).ok()
        }
        Self {
            settings: Settings::read(saved.get("settings").unwrap_or(&Value::Null)),
            hidden: get(&saved, "hidden-accounts").unwrap_or_default(),
            collapsed: get(&saved, "collapsed-groups").unwrap_or_default(),
            order: get(&saved, "sidebar-order").unwrap_or_default(),
            colors: get(&saved, "calendar-colors").unwrap_or_default(),
            default_calendar: get(&saved, "default-calendar"),
            view: get(&saved, "view"),
            dismissed_update: get(&saved, DISMISSED),
            welcomed: saved.contains_key(WELCOMED),
            place: get(&saved, PLACE),
            file: None,
            saved,
        }
    }

    /// Whether the sidebar and the settings let an event through to the calendar.
    pub fn shows(&self, event: &Event) -> bool {
        self.shows_from(&event.source_id, event.response == Some(Reply::Declined))
            && (self.settings.show_working_location || event.working_location.is_none())
    }

    pub fn shows_from(&self, source_id: &str, declined: bool) -> bool {
        !self.hidden.contains(source_id) && (self.settings.show_declined || !declined)
    }

    /// The window stands somewhere else. False when there is nothing new to keep.
    pub fn move_window(&mut self, now: WindowPlacement) -> bool {
        if now.minimized || now.full_screen {
            return false;
        }
        let mut place = Place {
            x: now.position.0,
            y: now.position.1,
            width: now.content_size.0,
            height: now.content_size.1,
            scale: now.scale,
            maximized: now.maximized,
        };
        if let Some(before) = self.place.filter(|_| now.maximized) {
            place = Place {
                maximized: true,
                ..before
            };
        }
        self.place.replace(place) != Some(place)
    }

    pub fn save(&mut self) {
        let values = [
            ("settings", serde_json::to_value(&self.settings)),
            ("hidden-accounts", serde_json::to_value(&self.hidden)),
            ("collapsed-groups", serde_json::to_value(&self.collapsed)),
            ("sidebar-order", serde_json::to_value(&self.order)),
            ("calendar-colors", serde_json::to_value(&self.colors)),
            (
                "default-calendar",
                serde_json::to_value(&self.default_calendar),
            ),
            ("view", serde_json::to_value(&self.view)),
            (DISMISSED, serde_json::to_value(&self.dismissed_update)),
            (PLACE, serde_json::to_value(self.place)),
        ];
        let before = self.saved.clone();
        if self.welcomed {
            self.saved.insert(WELCOMED.into(), "yes".into());
        }
        for (key, value) in values {
            self.saved.insert(key.into(), value.unwrap_or_default());
        }
        let Some(file) = self.file.as_ref().filter(|_| self.saved != before) else {
            return;
        };
        let write = || {
            // A crash in the middle of a write must not take the settings with it.
            let whole = file.with_extension("json.new");
            std::fs::write(&whole, serde_json::to_vec_pretty(&self.saved)?)?;
            std::fs::rename(whole, file)
        };
        if let Err(error) = write() {
            eprintln!("Cannot save the settings: {error}");
        }
    }
}

const FILE: &str = "window.json";
const DISMISSED: &str = "update-dismissed";
const PLACE: &str = "window-place";
const WELCOMED: &str = "welcome-seen";

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_setting_that_cannot_be_used_leaves_the_others_as_they_are() {
        let read = Settings::read(&json!({
            "theme": "dial", "dayCount": 40, "weekStart": 0, "appIcon": "pebble", "gone": true, "slotHeight": "tall",
            "shortcuts": { "today": "G" }, "sunPlace": { "latitude": 52.4, "longitude": 4.9 },
        }));
        assert_eq!(
            (read.theme, read.day_count, read.week_start),
            (ThemeName::Dial, 4, 0)
        );
        assert_eq!(
            (read.app_icon, read.slot_height),
            (AppIcon::Of(ThemeName::Pebble), 24.0)
        );
        assert_eq!(read.shortcuts[&Action::Today], "G");
        assert_eq!(read.sun_place.map(|place| place.latitude), Some(52.4));
    }

    #[test]
    fn the_first_start_takes_over_the_values_of_mycal_and_keeps_its_own_after_that() {
        let root = tempfile::tempdir().unwrap();
        let imported = json!({
            "settings": r#"{"theme":"daylight","use24Hour":false}"#,
            "hidden-accounts": r#"["google:a/b"]"#,
            "default-calendar": "google:a/c",
        });
        std::fs::write(root.path().join("window-import.json"), imported.to_string()).unwrap();
        let place = json!({ "main": { "x": 10, "y": 33, "width": 900, "height": 700, "maximized": false, "prev_x": 10 } });
        std::fs::write(root.path().join(".window-state.json"), place.to_string()).unwrap();
        let open = || Prefs::open(Some(root.path().to_owned()));
        let mut prefs = open();
        assert_eq!(
            (prefs.settings.theme, prefs.settings.use_24_hour),
            (ThemeName::Daylight, false)
        );
        assert!(prefs.hidden.contains("google:a/b"));
        assert_eq!(prefs.default_calendar.as_deref(), Some("google:a/c"));
        let place = WindowPlacement::from(prefs.place.unwrap());
        assert_eq!(
            (place.position, place.content_size, place.scale),
            ((10, 33), (900, 700), 1.0)
        );
        prefs.hidden.clear();
        prefs.settings.theme = ThemeName::Pebble;
        prefs.save();
        let again = open();
        assert_eq!(
            (again.settings.theme, again.hidden.len()),
            (ThemeName::Pebble, 0)
        );
    }

    #[test]
    fn zoom_steps_through_the_levels_and_stops_at_the_ends() {
        let mut settings = Settings::default();
        for (step, height) in [
            (1, 32.0),
            (1, 40.0),
            (1, 52.0),
            (1, 52.0),
            (0, 24.0),
            (-1, 18.0),
            (-1, 14.0),
            (-1, 14.0),
        ] {
            settings.zoom(step);
            assert_eq!(settings.slot_height, height);
        }
    }
}
