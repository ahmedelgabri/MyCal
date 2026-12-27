//! The app's own items in the menu bar and in the Dock. Rune adds the standard ones, such as Copy and Hide.

use rune::{MenuItem, Shortcut, TextSubstitutions, Tx};
use serde_json::Value;

use crate::keys::{Action, SHORTCUTS};
use crate::settings_view::CHECKING;
use crate::state::State;

type Item = MenuItem<State>;

/// A key as the settings write it. An empty one is none.
fn shortcut(key: &str) -> Option<Shortcut> {
    key.replace("Plus", "Shift+equal").parse().ok()
}

/// An item with the user's key for it, or else its own.
fn item(id: &str, title: &str, keys: &Value, does: Action) -> Item {
    let own = SHORTCUTS.iter().find(|one| one.menu == id);
    let own = own.map_or("", |one| one.key);
    let item = MenuItem::with_action(title, move |s: &mut State, tx: &mut Tx| {
        // The window that is closed has nothing to do it in.
        if s.started {
            s.act(does, tx);
        }
    });
    // The window sees the key first: Settings records one, also when it is a key of this menu.
    let item = item.id(id).keys_first();
    match shortcut(keys[id].as_str().unwrap_or(own)) {
        Some(key) => item.key_equivalent(key),
        None => item,
    }
}

fn plain(id: &str, title: &str, does: fn(&mut State, &mut Tx)) -> Item {
    MenuItem::new(title, does).id(id)
}

/// A key that is written here, and so is one.
fn own(key: &str) -> Shortcut {
    key.parse().expect("a key")
}

/// An item that macOS does for the view with the focus.
fn native(title: &str, what: &'static str) -> Item {
    MenuItem::with_action(title, move |_: &mut State, tx: &mut Tx| {
        let selection = tx.text_selection().map_or("", |selection| &selection.text);
        mycal::native::edit(what, selection);
    })
}

fn tell(event: &'static str) -> impl Fn(&mut State, &mut Tx) {
    move |s, _| {
        if let Some(host) = &s.host {
            host.event(serde_json::json!({ "event": event }));
        }
    }
}

/// What macOS changes in text that is typed, after the ones in `flipped` are switched.
pub fn substitutions(flipped: [bool; 3]) -> TextSubstitutions {
    let [quotes, dashes, replacement] = mycal::native::substitutions(flipped);
    TextSubstitutions::NONE
        .with_smart_quotes(quotes)
        .with_smart_dashes(dashes)
        .with_text_replacement(replacement)
}

fn substitution(title: &str, on: bool, at: usize) -> Item {
    let flip = move |s: &mut State, _: &mut Tx| {
        s.substitutions = substitutions(std::array::from_fn(|one| one == at));
        if let Some(host) = &s.host {
            host.substitutions(s.substitutions);
        }
    };
    MenuItem::with_action(title, flip).checked(on)
}

/// `keys` has the user's keys by the item's id.
pub fn items(keys: &Value, on: TextSubstitutions) -> Vec<Item> {
    let quit = |s: &mut State, _: &mut Tx| {
        if let Some(host) = &s.host {
            host.quit();
        }
    };
    let check = |s: &mut State, tx: &mut Tx| {
        if s.started {
            s.toast(CHECKING, tx);
            s.check_for_update(|s, told, tx| s.toast(told, tx));
        }
    };
    let import = |s: &mut State, _: &mut Tx| {
        if s.started {
            s.choose_import(None);
        }
    };
    let to_menu_bar = |s: &mut State, _: &mut Tx| {
        if let Some(host) = &s.host {
            host.to_menu_bar();
        }
    };
    let edit = |item: Item| item.menu("Edit");
    let paste = native("Paste and Match Style", "paste").key_equivalent(own("cmd+alt+shift+v"));
    let speech = [
        native("Start Speaking", "speak"),
        native("Stop Speaking", "hush"),
    ];
    let substitutions = [
        native("Show Substitutions", "substitutions"),
        MenuItem::separator(),
        substitution("Smart Quotes", on.smart_quotes, 0),
        substitution("Smart Dashes", on.smart_dashes, 1),
        substitution("Text Replacement", on.text_replacement, 2),
    ];
    let close = plain("to-menu-bar", "Close to Menu Bar", to_menu_bar);
    let view = |item: Item| item.menu("View");
    vec![
        plain("check-for-updates", "Check for Updates…", check),
        MenuItem::separator(),
        item("settings", "Settings…", keys, Action::Settings),
        MenuItem::separator().after("unhideAllApplications:"),
        close
            .after("unhideAllApplications:")
            .key_equivalent(own("cmd+q")),
        plain("import", "Import…", import).menu("File"),
        edit(paste.after("paste:")),
        edit(native("Delete", "delete").after("paste:")),
        edit(MenuItem::separator().after("selectAll:")),
        edit(MenuItem::submenu("Substitutions", substitutions).after("selectAll:")),
        edit(MenuItem::submenu("Speech", speech).after("selectAll:")),
        view(item(
            "command-menu",
            "Command Menu…",
            keys,
            Action::CommandMenu,
        )),
        view(MenuItem::separator()),
        view(item(
            "toggle-sidebar",
            "Toggle Sidebar",
            keys,
            Action::ToggleSidebar,
        )),
        view(item("refresh", "Refresh", keys, Action::Refresh)),
        view(MenuItem::separator()),
        view(item("zoom-in", "Zoom In", keys, Action::ZoomIn)),
        view(item("zoom-out", "Zoom Out", keys, Action::ZoomOut)),
        view(item("zoom-reset", "Actual Size", keys, Action::ZoomReset)),
        view(MenuItem::separator()),
        view(native("Toggle Full Screen", "full screen").key_equivalent(own("cmd+ctrl+f"))),
        MenuItem::with_action("Copy Debug Info", tell("debug"))
            .id("copy-debug-info")
            .menu("Help"),
        MenuItem::with_action("Report a Problem…", tell("report"))
            .id("report-problem")
            .menu("Help"),
        plain("quit-completely", QUIT, quit).dock(),
    ]
}

/// ⌘Q only closes the window, so the item that ends MyCal says so.
pub const QUIT: &str = "Quit MyCal Completely";

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_menu_has_the_keys_of_the_user() {
        let shown = |keys: Value, id: &str| {
            let items = items(&keys, TextSubstitutions::NONE);
            let item = items.iter().find(|item| item.item_id() == id);
            let key = item.expect("the item").key_equivalent_shortcut();
            key.map(ToString::to_string)
        };
        assert_eq!(
            shown(Value::Null, "command-menu").as_deref(),
            Some("super+k")
        );
        assert_eq!(
            shown(json!({ "command-menu": "Cmd+Alt+Left" }), "command-menu").as_deref(),
            Some("alt+super+left")
        );
        assert_eq!(shown(json!({ "refresh": "" }), "refresh"), None);
        for one in SHORTCUTS.iter().filter(|one| !one.menu.is_empty()) {
            assert!(shown(Value::Null, one.menu).is_some(), "{}", one.menu);
        }
    }
}
