//! MyCal Alpha: MyCal's window in Rune, over the backend of MyCal Next.

#![forbid(unsafe_code)]

mod accounts;
mod actions;
mod agenda;
mod api;
mod app_icon;
mod app_menu;
mod ask;
mod banner;
mod bench;
mod blocking;
mod calendars;
mod cards;
mod channels;
mod chromium;
mod copies;
mod dates;
mod details;
mod editing;
mod fixture;
mod flow;
mod form;
mod glide;
mod google_form;
mod grid;
mod host;
mod icloud;
mod icons;
mod importing;
mod keys;
mod kit;
mod language;
mod layout;
mod list;
mod meeting;
mod menu;
mod menus;
mod model;
mod moment;
mod month;
mod more;
mod moving;
mod number;
mod outside;
mod palette;
mod pickers;
mod prefs;
mod rows;
mod search;
mod secondary;
mod setting_list;
mod setting_rows;
mod settings_view;
mod sidebar;
mod sky;
mod sources;
mod state;
mod theme;
mod theme_picker;
mod toast;
mod topbar;
mod updates;
mod week;
mod when;
mod year;

#[cfg(test)]
mod tests;

use std::rc::Rc;
use std::sync::Arc;

use rune::{
    App, AppSpec, Color, Cx, El, FontSmoothing, Key, KeyEvent, ScrollPos, Spring, Transition, Tx,
    el,
};

use grid::View;
use keys::Action;
use setting_list::Section;
use settings_view::Start;
use state::{Inbox, State};

/// The window of the benchmark in `scripts/measure/compare.ts`.
const SIZE: (f32, f32) = (1280.0, 820.0);

/// The window, and what stands over it.
fn view(s: &State, cx: &mut Cx<State>) -> El {
    let t = s.theme(s.dark(cx.env().system_dark));
    let size = cx.window_size();
    el().key("app")
        .size(size.0, size.1)
        // Rune fades in what is new, and moves what has a key to its new place on a spring. In MyCal
        // it is there at once, but for what lies over the window.
        .motion(Spring::NONE)
        .on_drop_files(host::drop_files)
        .child(window(s, cx).instant_changes())
        .child(app_icon::for_the_dock(s, t.dark))
        .children(at_once(more::view(s, &t)))
        .children(at_once(calendars::suggestions(s, &t)))
        .children(details::view(s, &t))
        .children(ask::view(s, &t))
        .children(at_once(form::suggestions(s, &t)))
        .children(pickers::view(s, &t))
        .children(chromium::view(s, &t))
        .children(list::view(s, &t))
        .children(toast::view(s, &t))
        .children(at_once(moving::view(s, &t)))
        .children(menu::view(s, &t))
}

/// What MyCal shows and takes away without a transition.
fn at_once(parts: impl IntoIterator<Item = El>) -> impl Iterator<Item = El> {
    let still = |part: El| part.transition(Transition::none()).instant_changes();
    parts.into_iter().map(still)
}

fn window(s: &State, cx: &mut Cx<State>) -> El {
    let dark = s.dark(cx.env().system_dark);
    let t = s.theme(dark);
    let size = cx.window_size();
    // The ground of the window is the same in every theme.
    let ground = Color::srgb(if dark { 0x191919 } else { 0xffffff });
    let mut root = el()
        .key("window")
        .size(size.0, size.1)
        .fill(ground)
        .on_layout_tx(resized);
    if s.window == (0.0, 0.0) {
        // `resized` stores the size, and the view runs again.
        return root;
    }
    let (right, hidden) = (s.right(), s.sidebar_hidden());
    let at_edge = |width: f32| if right { size.0 - width } else { 0.0 };
    // A sidebar that peeks in slides over the calendar. Else the calendar makes room for it.
    let x = if right {
        size.0 - s.panel.shown.now
    } else {
        s.panel.shown.now - sidebar::WIDTH
    };
    let ground = el().size(sidebar::WIDTH, size.1).fill(t.side);
    let line = el()
        .absolute(if right { 0.0 } else { sidebar::WIDTH - 1.0 }, 0.0)
        .size(1.0, size.1)
        .fill(t.side_line);
    let ground = ground.child(line);
    let beside = s.panel.taken.now > 0.0;
    let mut side = None;
    if s.panel.shown.now > 0.0 {
        let sidebar = sidebar::view(s, &t, size.1);
        side = Some(if beside {
            root = root.child(ground.key("side-ground").absolute(x, 0.0));
            el().size(sidebar::WIDTH, size.1).child(sidebar)
        } else if s.peeking {
            kit::raised(&t, ground.child(sidebar)).on_hover_change(|s: &mut State, inside, _| {
                // The picker for a calendar's color stands beside the sidebar.
                s.peeking = inside || s.picker.is_some();
            })
        } else {
            ground.child(sidebar)
        });
    }
    let sky_width = if t.sky_everywhere {
        size.0
    } else {
        sidebar::WIDTH
    };
    if (beside || t.sky_everywhere)
        && let Some(sky) = sidebar::sky_picture(s, &t, sky_width, sky::HEIGHT, sky::End::Down)
    {
        root = root.child(sky.key("sky").absolute(at_edge(sky_width), 0.0));
    }
    let [left, top, width, height] = s.main_place();
    // Without a key, what comes and goes beside it would send the hours back to the top.
    let main = el()
        .key("main")
        .absolute(left, top)
        .size(width, height)
        .radius(t.main_radius)
        .fill(t.grid);
    let main = kit::shadowed(main, t.main_shadows());
    let calendar = match s.grid.view {
        View::Month => month::view(s, &t, dark),
        View::Year => year::view(s, &t, dark),
        _ => week::view(s, &t, dark),
    };
    let calendar = calendar.absolute(0.0, height - s.calendar_size().1);
    let next = s
        .next_in_bar()
        .then(|| sidebar::up_next(s, &t, Some((width, s.panel.next.now))));
    let next = el()
        .absolute(0.0, topbar::HEIGHT)
        .size(width, s.panel.next.now)
        .clip_y()
        .fill(t.selected)
        .children(next.flatten());
    let banners = el()
        .absolute(0.0, topbar::HEIGHT + s.panel.next.now)
        .children(banner::view(s, &t, width));
    let inside = el()
        .size(width, height)
        .clip_rounded(t.main_radius)
        .child(calendar)
        .child(next)
        .child(banners)
        .child(topbar::view(s, &t, width).absolute(0.0, 0.0));
    root = root
        .child(main.child(inside))
        .children(side.map(|side| side.key("side").absolute(x, 0.0)));
    if hidden && !s.peeking && s.prefs.settings.reveal_sidebar_at_edge {
        let edge = el()
            .key("sidebar-edge")
            .size(4.0, size.1)
            .absolute(at_edge(4.0), 0.0);
        root = root.child(edge.on_hover_change(|s: &mut State, inside, _| s.peeking |= inside));
    }
    root
}

fn resized(s: &mut State, rect: [f32; 4], tx: &mut Tx) {
    let first = s.window == (0.0, 0.0);
    s.window = (rect[2], rect[3]);
    if first {
        s.place_panel();
    }
    s.fit(tx);
}

pub fn scrolled(s: &mut State, at: ScrollPos, tx: &mut Tx) {
    if s.moving.is_none() {
        s.more = None;
    }
    let sideways = s.scrolled[0] != at.offset[0];
    s.scrolled = at.offset;
    if s.details.is_some() {
        s.close_details();
    }
    let column = match s.grid.view {
        View::Month => {
            let (column, offset) = month::Measures::of(s).scrolled_to(at.offset[1]);
            s.grid.offset = offset;
            s.panning(tx);
            column
        }
        View::Year => {
            s.grid.offset = at.offset[1] - year::Measures::of(s).top;
            s.grid.shown
        }
        _ => {
            let measures = week::Measures::of(s);
            if sideways && at.offset[0] != measures.scroll_to(s.grid.shown) {
                s.panning(tx);
            }
            (at.offset[0] / measures.day).round() as i32
        }
    };
    // The days that are drawn stay the same under a drag: the grabbed card is on one of them.
    if s.moving.is_some() {
        s.grid.shown = column;
        tx.instant();
        return;
    }
    if s.grid.scrolled_to(column) {
        if s.grid.needs_events() {
            s.load_events();
        }
        tx.instant();
    } else {
        tx.live_only();
    }
}

fn on_key(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    if event.key == Key::Escape {
        if s.details.is_some() {
            s.close_details();
            return true;
        }
        if s.more.take().is_some() {
            return true;
        }
    }
    let Some(pressed) = keys::pressed(event) else {
        return false;
    };
    let chosen = &s.prefs.settings.shortcuts;
    let of_menu = keys::menu_action_for(&pressed, chosen);
    // While a dialog is open only the keys of the app menu work, wherever the focus is.
    let of_window = || keys::action_for(&pressed, chosen).filter(|_| s.asks.is_empty());
    let action = of_menu.or_else(of_window);
    action.is_some_and(|action| s.act(action, tx))
}
impl State {
    /// Does what a key or an item of the app menu stands for. False when there was nothing to do it with.
    pub fn act(&mut self, action: Action, tx: &mut Tx) -> bool {
        match action {
            Action::Today => self.go_today(tx),
            Action::Next => self.go_by(1, tx),
            Action::Previous => self.go_by(-1, tx),
            Action::DayView => self.show_view(View::Day, tx),
            Action::WeekView => self.show_view(View::Week, tx),
            Action::MonthView => self.show_view(View::Month, tx),
            Action::YearView => self.show_view(View::Year, tx),
            Action::DeleteEvent => return self.delete_open(),
            Action::CommandMenu => self.open_commands(),
            Action::Settings => self.open_settings(Start::at(Section::General), tx),
            Action::ToggleSidebar => self.toggle_sidebar(),
            Action::Refresh => self.refresh(tx),
            Action::ZoomIn => self.change_settings(|settings| settings.zoom(1)),
            Action::ZoomOut => self.change_settings(|settings| settings.zoom(-1)),
            Action::ZoomReset => self.change_settings(|settings| settings.zoom(0)),
        }
        true
    }
}

/// The window of one picture.
fn picture() -> State {
    let inbox = Arc::new(Inbox::default());
    let (fixture, prefs, now) =
        fixture::from_env(&inbox).expect("MYCAL_ALPHA_FIXTURES and MYCAL_ALPHA_SHOT");
    State::new(Rc::new(fixture), inbox, prefs, Some(now))
}

macro_rules! font {
    ($package:literal) => {
        [
            include_bytes!(concat!(
                "../../../node_modules/@fontsource-variable/",
                $package,
                "/files/",
                $package,
                "-latin-wght-normal.woff2"
            ))
            .as_slice(),
            include_bytes!(concat!(
                "../../../node_modules/@fontsource-variable/",
                $package,
                "/files/",
                $package,
                "-latin-ext-wght-normal.woff2"
            ))
            .as_slice(),
        ]
    };
}

const INTER: [&[u8]; 2] = font!("inter");
const SCHIBSTED: [&[u8]; 2] = font!("schibsted-grotesk");
const FIGTREE: [&[u8]; 2] = font!("figtree");
const HANKEN: [&[u8]; 2] = font!("hanken-grotesk");
const NEWSREADER: [&[u8]; 2] = font!("newsreader");

fn spec() -> AppSpec<State> {
    AppSpec {
        fonts: &[
            INTER[0],
            INTER[1],
            SCHIBSTED[0],
            SCHIBSTED[1],
            FIGTREE[0],
            FIGTREE[1],
            HANKEN[0],
            HANKEN[1],
            NEWSREADER[0],
            NEWSREADER[1],
        ],
        families: ("Inter", "ui-monospace"),
        min_size: Some((480.0, 500.0)),
        setup: Some(state::setup),
        poll: Some(state::poll),
        on_key: Some(on_key),
        ..AppSpec::new("MyCal Alpha", SIZE, picture, view)
    }
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--cli") {
        return mycal::cli::main(env!("CARGO_PKG_VERSION"));
    }
    rune::prewarm_gpu();
    let app = App::new(spec())
        .font_smoothing(FontSmoothing::Off)
        .srgb_blend(true)
        .titlebar(host::titlebar());
    if fixture::wanted() {
        app.run();
    } else {
        host::run(app);
    }
}
