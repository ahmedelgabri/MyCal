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
    /// The item of the app menu that does it; empty for a key of the window.
    pub menu: &'static str,
}

const fn shortcut(
    action: Action,
    label: &'static str,
    key: &'static str,
    menu: &'static str,
) -> Shortcut {
    Shortcut {
        action,
        label,
        key,
        menu,
    }
}

pub const SHORTCUTS: [Shortcut; 15] = [
    shortcut(Action::Today, "Go to today", "T", ""),
    shortcut(Action::Next, "Next period", "J", ""),
    shortcut(Action::Previous, "Previous period", "K", ""),
    shortcut(Action::DayView, "Day view", "D", ""),
    shortcut(Action::WeekView, "Week view", "W", ""),
    shortcut(Action::MonthView, "Month view", "M", ""),
    shortcut(Action::YearView, "Year view", "Y", ""),
    shortcut(Action::DeleteEvent, "Delete the open event", "Delete", ""),
    shortcut(Action::CommandMenu, "Command menu", "Cmd+K", "command-menu"),
    shortcut(Action::Settings, "Settings", "Cmd+,", "settings"),
    shortcut(
        Action::ToggleSidebar,
        "Hide or show the sidebar",
        "Cmd+\\",
        "toggle-sidebar",
    ),
    shortcut(Action::Refresh, "Refresh", "Cmd+R", "refresh"),
    shortcut(Action::ZoomIn, "Zoom in", "Cmd+Plus", "zoom-in"),
    shortcut(Action::ZoomOut, "Zoom out", "Cmd+-", "zoom-out"),
    shortcut(Action::ZoomReset, "Actual size", "Cmd+0", "zoom-reset"),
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

/// The action of the app menu with this key.
pub fn menu_action_for(pressed: &str, chosen: &BTreeMap<Action, String>) -> Option<Action> {
    let mut menu = SHORTCUTS.iter().filter(|s| !s.menu.is_empty());
    let found = menu.find(|s| key_of(s.action, chosen) == pressed);
    // ⌘= is the same key as ⌘+ without Shift, so it zooms in too while the default is kept.
    let zooms = || pressed == "Cmd+=" && key_of(Action::ZoomIn, chosen) == "Cmd+Plus";
    found
        .map(|s| s.action)
        .or_else(|| zooms().then_some(Action::ZoomIn))
}

/// The action of a key press in the window. Those in the app menu are for the menu.
pub fn action_for(pressed: &str, chosen: &BTreeMap<Action, String>) -> Option<Action> {
    let extra = |action| match action {
        Action::Next => "Right",
        Action::Previous => "Left",
        Action::DeleteEvent => "Backspace",
        _ => "",
    };
    let mut page = SHORTCUTS
        .iter()
        .filter(|s| s.menu.is_empty())
        .map(|s| s.action);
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
        assert_eq!(menu_action_for("Cmd+=", &chosen), Some(Action::ZoomIn));
        let other = BTreeMap::from([(Action::ZoomIn, "Cmd+I".to_owned())]);
        assert_eq!(menu_action_for("Cmd+=", &other), None);
    }
}
