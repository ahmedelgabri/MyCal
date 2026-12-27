//! MyCal's icon in the colors of a theme, and the icons to pick for the Dock. As
//! `src/renderer/app-icon.ts` and `kit/AppIcon.tsx`.

use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use rune::{Color, El, col, el, row};

use crate::icons;
use crate::kit::{pressable, ring_inside};
use crate::prefs::{AppIcon, Appearance, Settings, ThemeName};
use crate::state::State;
use crate::theme::Theme;

/// The ground of the tile, and what is drawn on it.
fn colors(theme: ThemeName, dark: bool) -> (Color, Color) {
    let (light, night) = match theme {
        ThemeName::Classic => ((0xf7f7f5, 0x1f1f1f), (0x191919, 0xf2f2f2)),
        ThemeName::Daylight => ((0x9fcbf5, 0x1e3f9e), (0x14224f, 0xffc98a)),
        ThemeName::Pebble => ((0xece8f2, 0x6a4bd8), (0x15121c, 0xa58cff)),
        ThemeName::Dial => ((0xece6d6, 0x1f5c4a), (0x0c1b17, 0x73c2a3)),
    };
    let (ground, ink) = if dark { night } else { light };
    (Color::srgb(ground), Color::srgb(ink))
}

/// The picture for the Dock, from `assets/draw-dock-icons.cjs`.
fn picture(theme: ThemeName, dark: bool) -> &'static [u8] {
    macro_rules! looks {
        ($name:literal) => {
            if dark {
                include_bytes!(concat!("../assets/dock/", $name, "-dark.png"))
            } else {
                include_bytes!(concat!("../assets/dock/", $name, "-light.png"))
            }
        };
    }
    match theme {
        ThemeName::Classic => looks!("classic"),
        ThemeName::Daylight => looks!("daylight"),
        ThemeName::Pebble => looks!("pebble"),
        ThemeName::Dial => looks!("dial"),
    }
}

/// Gives the Dock the icon of the theme, or the one picked in Settings, again when it is another one. An app's
/// own icon cannot differ by theme. This draws nothing: a new key is what makes it tell the Dock.
pub fn for_the_dock(s: &State, dark: bool) -> El {
    let settings = &s.prefs.settings;
    let theme = match settings.app_icon {
        AppIcon::Theme => settings.theme,
        AppIcon::Of(theme) => theme,
    };
    let name = ThemeName::ALL
        .iter()
        .find(|(name, ..)| *name == theme)
        .map_or("", |(_, label, _)| label);
    el().key(format!("dock-{name}-{dark}"))
        .on_mount(move |s: &mut State, _| {
            let first = !std::mem::replace(&mut s.in_dock, true);
            // The app starts with this one.
            if first
                && theme == ThemeName::Classic
                && s.prefs.settings.appearance == Appearance::System
            {
                return;
            }
            let png = BASE64_STANDARD.encode(picture(theme, dark));
            s.tell(
                "setDockIcon",
                [format!("data:image/png;base64,{png}").into()],
            );
        })
}

/// The icons to pick from, in the light or the dark that the window has now. The first one follows the
/// theme, so it shows what that gives today.
pub fn picker(t: &Theme, settings: &Settings, width: f32) -> El {
    let own = [(AppIcon::Theme, "Theme", settings.theme)];
    let themes = ThemeName::ALL.map(|(name, label, _)| (AppIcon::Of(name), label, name));
    let choices = own.into_iter().chain(themes).map(|(value, label, shown)| {
        let on = settings.app_icon == value;
        let style = t.lined(12.0, 400.0, 16.0);
        let ink = if on { t.text } else { t.text_2 };
        let choice = pressable(
            t,
            format!("icon-{label}"),
            label,
            move |s: &mut State, _| {
                s.change_settings(|settings| settings.app_icon = value);
            },
        )
        .role("radio")
        .checked(on)
        .focus_selected(on)
        .radius(t.r_m)
        .child(
            col()
                .min_w(64.0)
                .px(6.0)
                .pt(7.0)
                .pb(5.0)
                .gap(4.0)
                .items_center()
                .child(icons::app(36.0, colors(shown, t.dark)))
                .child(rune::text(label).font(style).color(ink).nowrap()),
        );
        if on {
            choice
                .fill(t.selected)
                .box_shadow(ring_inside(1.5, t.accent))
        } else {
            choice.hover(t.hover)
        }
    });
    row()
        .key("icons")
        .role("radiogroup")
        .label("Dock icon")
        .focus_group()
        .w(width)
        .flex_wrap()
        .gap(4.0)
        .children(choices)
}
