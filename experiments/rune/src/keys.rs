//! The keyboard shortcuts, in the format of `src/renderer/shortcut-keys.ts`: "T", "Cmd+," or "Cmd+Shift+K".

use std::collections::BTreeMap;

use rune::{Key, KeyEvent};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Today,
    Next,
    Previous,
    DayView,
    WeekView,
    MonthView,
    YearView,
    DeleteEvent,
    CommandMenu,
    Settings,
    ToggleSidebar,
    Refresh,
    ZoomIn,
    ZoomOut,
    ZoomReset,
}

pub struct Shortcut {
    pub action: Action,
    pub label: &'static str,
    pub key: &'static str,
    /// Shown in the app menu, which then handles it.
    pub in_menu: bool,
}

const fn shortcut(
    action: Action,
    label: &'static str,
    key: &'static str,
    in_menu: bool,
) -> Shortcut {
    Shortcut {
        action,
        label,
        key,
        in_menu,
    }
}

pub const SHORTCUTS: [Shortcut; 15] = [
    shortcut(Action::Today, "Go to today", "T", false),
    shortcut(Action::Next, "Next period", "J", false),
    shortcut(Action::Previous, "Previous period", "K", false),
    shortcut(Action::DayView, "Day view", "D", false),
    shortcut(Action::WeekView, "Week view", "W", false),
    shortcut(Action::MonthView, "Month view", "M", false),
    shortcut(Action::YearView, "Year view", "Y", false),
    shortcut(
        Action::DeleteEvent,
        "Delete the open event",
        "Delete",
        false,
    ),
    shortcut(Action::CommandMenu, "Command menu", "Cmd+K", true),
    shortcut(Action::Settings, "Settings", "Cmd+,", true),
    shortcut(
        Action::ToggleSidebar,
        "Hide or show the sidebar",
        "Cmd+\\",
        true,
    ),
    shortcut(Action::Refresh, "Refresh", "Cmd+R", true),
    shortcut(Action::ZoomIn, "Zoom in", "Cmd+Plus", true),
    shortcut(Action::ZoomOut, "Zoom out", "Cmd+-", true),
    shortcut(Action::ZoomReset, "Actual size", "Cmd+0", true),
];

/// The key of an action: the user's choice, or the default.
pub fn key_of(action: Action, chosen: &BTreeMap<Action, String>) -> String {
    let default = SHORTCUTS
        .iter()
        .find(|s| s.action == action)
        .map_or("", |s| s.key);
    chosen
        .get(&action)
        .cloned()
        .unwrap_or_else(|| default.into())
}

/// What a button is called in its tooltip, with its key: "Today (T)".
pub fn hint(label: &str, action: Action, chosen: &BTreeMap<Action, String>) -> String {
    match key_of(action, chosen) {
        key if key.is_empty() => label.into(),
        key => format!("{label} ({})", display(&key)),
    }
}

/// The accelerator for a key press, or `None` for a modifier on its own. For punctuation the character
/// already says whether Shift was held.
pub fn pressed(event: &KeyEvent) -> Option<String> {
    let mut punctuation = false;
    let mut typed = |text: &str| {
        let text = text.to_uppercase();
        punctuation = text.chars().all(|c| !c.is_alphanumeric());
        if text == "+" { "Plus".into() } else { text }
    };
    let key = match &event.key {
        Key::Text(text) if text == " " => "Space".into(),
        Key::Text(text) => typed(text),
        Key::Command(' ') => "Space".into(),
        Key::Command(c) => typed(&c.to_string()),
        Key::Enter => "Enter".into(),
        // macOS writes "delete" on the key that erases to the left; MyCal takes both.
        Key::Backspace => "Backspace".into(),
        Key::Delete => "Delete".into(),
        Key::Left => "Left".into(),
        Key::Right => "Right".into(),
        Key::Up => "Up".into(),
        Key::Down => "Down".into(),
        Key::Home => "Home".into(),
        Key::End => "End".into(),
        Key::PageUp => "PageUp".into(),
        Key::PageDown => "PageDown".into(),
        Key::Escape => "Escape".into(),
        Key::Tab => "Tab".into(),
        Key::Function(n) => format!("F{n}"),
        _ => return None,
    };
    let mods = event.mods;
    let held = [
        (mods.cmd, "Cmd"),
        (mods.ctrl, "Ctrl"),
        (mods.alt, "Alt"),
        (mods.shift && !punctuation, "Shift"),
    ];
    let mut parts: Vec<&str> = held
        .iter()
        .filter(|(on, _)| *on)
        .map(|(_, name)| *name)
        .collect();
    parts.push(&key);
    Some(parts.join("+"))
}

/// The action of a key press in the window. Those in the app menu are for the menu.
pub fn action_for(pressed: &str, chosen: &BTreeMap<Action, String>) -> Option<Action> {
    let extra = |action| match action {
        Action::Next => "Right",
        Action::Previous => "Left",
        Action::DeleteEvent => "Backspace",
        _ => "",
    };
    let mut page = SHORTCUTS.iter().filter(|s| !s.in_menu).map(|s| s.action);
    page.find(|action| key_of(*action, chosen) == pressed || extra(*action) == pressed)
}

/// How macOS writes a shortcut: "⌘⇧K".
pub fn display(key: &str) -> String {
    let symbol = |part| match part {
        "Cmd" => "⌘",
        "Ctrl" => "⌃",
        "Alt" => "⌥",
        "Shift" => "⇧",
        "Plus" => "+",
        "Left" => "←",
        "Right" => "→",
        "Up" => "↑",
        "Down" => "↓",
        "Delete" | "Backspace" => "⌫",
        other => other,
    };
    key.split('+').map(symbol).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::Mods;

    #[test]
    fn a_key_press_reads_as_the_settings_write_it() {
        let press = |key, mods| pressed(&KeyEvent { key, mods }).unwrap();
        let cmd = Mods {
            cmd: true,
            ..Mods::NONE
        };
        let shift = Mods {
            shift: true,
            ..Mods::NONE
        };
        assert_eq!(press(Key::Text("t".into()), Mods::NONE), "T");
        assert_eq!(press(Key::Text("T".into()), shift), "Shift+T");
        assert_eq!(press(Key::Text("?".into()), shift), "?");
        assert_eq!(press(Key::Command('k'), cmd), "Cmd+K");
        assert_eq!(
            press(Key::Command('+'), Mods { shift: true, ..cmd }),
            "Cmd+Plus"
        );
        assert_eq!(display("Cmd+Shift+Plus"), "⌘⇧+");
    }

    #[test]
    fn a_chosen_key_replaces_the_default_and_the_arrows_always_work() {
        let chosen = BTreeMap::from([(Action::Next, "N".to_owned())]);
        assert_eq!(action_for("N", &chosen), Some(Action::Next));
        assert_eq!(action_for("J", &chosen), None);
        assert_eq!(action_for("Right", &chosen), Some(Action::Next));
        assert_eq!(action_for("Cmd+K", &chosen), None);
    }
}
