//! The line over the calendar: the month in view, and the buttons that move it and pick the view.

use rune::tok::TextStyle;
use rune::{ColorSpan, El, col, el, icon, row, text};

use crate::grid::{View, title};
use crate::icons;
use crate::keys::{Action, hint};
use crate::kit::{Look, led_button, pressable, ring_inside, words};
use crate::menu::menu_button;
use crate::sidebar;
use crate::sky;
use crate::state::State;
use crate::theme::Theme;

pub const HEIGHT: f32 = 52.0;

pub fn view(s: &State, t: &Theme, width: f32) -> El {
    let hidden = s.sidebar_hidden();
    let left = s.panel.start.now;
    let mut bar = row()
        .size(width, HEIGHT - 1.0)
        .pl(left)
        .pr(16.0)
        .items_center()
        .window_drag();
    // The room for the button and the mark opens and closes with the sidebar.
    let slot = |width: f32| row().w(width).clip_x();
    let toggle = |ink, before| {
        let button = || sidebar::toggle_button(s, t, ink).ml(before);
        slot(s.panel.toggle.now).children(s.toggle_in_bar().then(button))
    };
    if !s.right() {
        bar = bar.child(toggle(sidebar::toggle_ink(s, t), 0.0));
    }
    let room = s.panel.mark.now;
    let mark = hidden.then(|| sidebar::mark(s, t, room.min(sidebar::MARK)));
    bar = bar.child(slot(room).children(mark));
    let room = width - left - 16.0;
    bar = bar
        .child(heading(s, t, room))
        .child(el().grow(1.0))
        .child(controls(s, t, room));
    if s.right() {
        bar = bar.child(toggle(t.text_2, 8.0));
    }
    let mut ground = el().size(width, HEIGHT);
    // With no sidebar, the sky moves to the corner of the top bar, by the window buttons.
    if hidden
        && !t.sky_everywhere
        && let Some(sky) = sidebar::sky_picture(s, t, sky::CORNER, HEIGHT - 1.0, sky::End::Right)
    {
        ground = ground.child(sky.key("bar-sky").absolute(0.0, 0.0));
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
    let secondary = settings.secondary_title(&s.grid);
    let height = if secondary.is_some() {
        size * 1.15
    } else {
        HEIGHT - 1.0
    };
    let mut line = row().h(height).items_center().role("heading");
    line = if s.grid.view == View::Year {
        line.label(year.clone())
            .child(text(year).font(style(t.display_weight)).color(t.text))
    } else {
        line.label(format!("{month} {year}"))
            .child(text(month).font(style(t.display_weight)).color(t.text))
            .child(text(format!(" {year}")).font(style(400.0)).color(t.text_2))
    };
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
        let top = baseline(month, (height - month.line_height) / 2.0) - 4.0 - ascent;
        // One text, so that its letters stand as near each other as in one word.
        let week = text(format!("Week {}", s.grid.week_number()))
            .font(t.snug(small))
            .color(t.text_3);
        let week = week.color_spans_shared([ColorSpan::new(1, 4, t.text_2)].into());
        let badge = row()
            .ml(10.0)
            .mt(top)
            .h(ascent + descent + 4.0)
            .px(6.0)
            .items_center()
            .radius(t.r_s)
            .box_shadow(ring_inside(1.0, t.line))
            .child(week);
        line = line.child(row().h(height).items_start().child(badge));
    }
    match secondary {
        Some(label) => col()
            .items_start()
            .shrink()
            .min_w(0.0)
            .child(line)
            .child(settings.secondary_label(t, label)),
        None => line,
    }
}

fn controls(s: &State, t: &Theme, width: f32) -> El {
    let keys = &s.prefs.settings.shortcuts;
    let frame = ring_inside(1.0, t.line_strong);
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
    let shape = |open| {
        pressable(t, "View", "View", open)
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
            .child(icon(&icons::UP_DOWN, 14.0).color(t.text_3))
    };
    let list = menu_button(s, "View", State::view_menu, shape);
    let mut line = row().gap(8.0).items_center().child(nav).child(list);
    if width >= 565.0 {
        let label = if width < 700.0 { "" } else { "Event" };
        let button = led_button(
            t,
            "new-event",
            &icons::PLUS,
            label,
            Look::Primary,
            false,
            State::new_event,
        );
        line = line.child(button.label("New event").help("New event"));
    }
    line
}
