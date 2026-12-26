//! The line over the calendar: the month in view, and the buttons that move it and pick the view.

use rune::tok::TextStyle;
use rune::{ColorSpan, El, Shadow, el, icon, row, text};

use crate::grid::{View, title};
use crate::icons;
use crate::keys::{Action, hint};
use crate::kit::{Look, from_here, led_button, pressable, words};
use crate::sidebar;
use crate::sky;
use crate::state::State;
use crate::theme::Theme;

pub const HEIGHT: f32 = 52.0;

pub fn view(s: &State, t: &Theme, width: f32) -> El {
    let hidden = s.sidebar_hidden();
    let left = if s.right() || hidden { 88.0 } else { 20.0 };
    let mut bar = row()
        .size(width, HEIGHT - 1.0)
        .pl(left)
        .pr(16.0)
        .items_center()
        .window_drag();
    // The way back to the sidebar. While the sidebar shows at the window's edge, the button is in it.
    let toggle = hidden && !s.peeking && !s.narrow();
    if toggle && !s.right() {
        bar = bar.child(row().w(36.0).child(sidebar::toggle_button(
            s,
            t,
            sidebar::toggle_ink(s, t),
        )));
    }
    if hidden {
        bar = bar.child(row().w(30.0).child(sidebar::mark(s, t)));
    }
    let room = width - left - 16.0;
    bar = bar
        .child(heading(s, t, room))
        .child(el().grow(1.0))
        .child(controls(s, t, room));
    if toggle && s.right() {
        bar = bar.child(
            row()
                .w(36.0)
                .justify_end()
                .child(sidebar::toggle_button(s, t, t.text_2)),
        );
    }
    let mut ground = el().size(width, HEIGHT);
    // With no sidebar, the sky moves to the corner of the top bar, by the window buttons.
    if hidden
        && !t.sky_everywhere
        && let Some(sky) = sidebar::sky_picture(s, t, sky::CORNER, HEIGHT - 1.0, sky::End::Right)
    {
        ground = ground.child(sky.absolute(0.0, 0.0));
    }
    ground.child(bar).child(
        el().absolute(0.0, HEIGHT - 1.0)
            .size(width, 1.0)
            .fill(t.line),
    )
}

/// "November 2026", and the week in the views with hours.
fn heading(s: &State, t: &Theme, width: f32) -> El {
    let settings = &s.prefs.settings;
    let size = if width < 700.0 { 18.0 } else { 22.0 };
    let narrow = s.narrow();
    let style = |weight: f32| TextStyle {
        weight,
        tracking: size * -0.025,
        ..t.display(size)
    };
    let (month, year) = title(s.grid.focus(), narrow);
    let mut line = row()
        .h(HEIGHT - 1.0)
        .items_center()
        .role("heading")
        .label(format!("{month} {year}"));
    if s.grid.view == View::Year {
        return line.child(text(year).font(style(t.display_weight)).color(t.text));
    }
    line = line
        .child(text(month).font(style(t.display_weight)).color(t.text))
        .child(text(format!(" {year}")).font(style(400.0)).color(t.text_2));
    if settings.show_week_numbers && !narrow && s.grid.view.has_hours() && width >= 465.0 {
        let baseline = |style: TextStyle, top: f32| {
            let (ascent, descent) = t.letters(&style);
            top + ((style.line_height - ascent - descent).max(0.0)).floor() / 2.0 + ascent
        };
        let small = t.numeric(TextStyle {
            tracking: size * -0.025,
            ..t.font(11.0, 500.0)
        });
        // The badge is as high as its letters, and stands two points over the line of the month.
        let (ascent, descent) = t.letters(&small);
        let month = t.display(size);
        let top = baseline(month, (HEIGHT - 1.0 - month.line_height) / 2.0) - 4.0 - ascent;
        // One text, so that its letters stand as near each other as in one word.
        let week = text(format!("Week {}", s.grid.week_number()))
            .font(TextStyle {
                line_height: ascent + descent,
                ..small
            })
            .color(t.text_3);
        let week = week.color_spans_shared([ColorSpan::new(1, 4, t.text_2)].into());
        let badge = row()
            .ml(10.0)
            .mt(top)
            .h(ascent + descent + 4.0)
            .px(6.0)
            .items_center()
            .radius(t.r_s)
            .box_shadow(Shadow {
                x: 0.0,
                y: 0.0,
                blur: 0.0,
                spread: 1.0,
                color: t.line,
                inset: true,
            })
            .child(week);
        line = line.child(row().h(HEIGHT - 1.0).items_start().child(badge));
    }
    line
}

fn controls(s: &State, t: &Theme, width: f32) -> El {
    let keys = &s.prefs.settings.shortcuts;
    let frame = Shadow {
        x: 0.0,
        y: 0.0,
        blur: 0.0,
        spread: 1.0,
        color: t.line_strong,
        inset: true,
    };
    let arrow = |key: &'static str, sign, action: Action, by: i32| {
        pressable(t, key, key, move |s, tx| s.go_by(by, tx))
            .size(28.0, 28.0)
            .center()
            .radius(t.r_s)
            .hover(t.hover)
            .help(hint(key, action, keys))
            .child(icon(sign, 16.0).color(t.text_2))
    };
    let today = pressable(t, "Today", "Today", |s, tx| s.go_today(tx))
        .h(t.control)
        .px(10.0)
        .items_center()
        .radius(t.r_m)
        .hover(t.hover)
        .help(hint("Today", Action::Today, keys))
        .child(words(t, "Today", t.control_text, 500.0, t.text));
    let nav = row()
        .items_center()
        .radius(t.r_m)
        .fill(t.button)
        .box_shadow(frame)
        .child(arrow("Previous", &icons::BACK, Action::Previous, -1))
        .child(today)
        .child(arrow("Next", &icons::FORWARD, Action::Next, 1));
    let open = from_here("View", |s, place, _, _| {
        s.open_menu("View", s.view_menu(), place)
    });
    let list = pressable(t, "View", "View", open)
        .h(t.control)
        .px(10.0)
        .items_center()
        .radius(t.r_m)
        .hover_fill(t.hover)
        .gap(6.0)
        .fill(if s.on_menu_button("View") {
            t.hover
        } else {
            t.button
        })
        .box_shadow(frame)
        .child(words(
            t,
            s.grid.view.label(s.prefs.settings.day_count),
            t.control_text,
            500.0,
            t.text,
        ))
        .child(icon(&icons::UP_DOWN, 14.0).color(t.text_3));
    let mut line = row().gap(8.0).items_center().child(nav).child(list);
    if width >= 565.0 {
        let label = if width < 700.0 { "" } else { "Event" };
        line = line.child(led_button(
            t,
            "new-event",
            &icons::PLUS,
            label,
            Look::Primary,
            false,
            State::new_event,
        ));
    }
    line
}
