//! The side of the window: the logo on its sky, a small month, the calendars or the agenda of today,
//! what is next, and the line that says whether MyCal reaches the accounts.

use chrono::{Datelike, NaiveDate, Timelike};
use rune::{Color, Current, El, LoopSpec, ScrollSpec, col, el, icon, row, text};

use crate::accounts::counted;
use crate::agenda;
use crate::calendars;
use crate::dates;
use crate::icons;
use crate::keys::Action;
use crate::kit::{Look, label_lines, led_button, pressable, segmented, small_button, wide, words};
use crate::language;
use crate::meeting;
use crate::model::SyncState;
use crate::prefs::SidebarMode;
use crate::sky;
use crate::state::{State, kept};
use crate::theme::{Theme, css, pixel};

pub const WIDTH: f32 = 248.0;
pub const HEAD: f32 = 52.0;
/// The room inside the padding and the line at the side.
pub const ROOM: f32 = WIDTH - 25.0;

/// The colors of the logo and the sidebar's button: the sky behind them can be bright or dark.
fn on_sky(s: &State, t: &Theme) -> Option<Color> {
    // A hidden sidebar that slides in stands on its own ground.
    if s.peeking {
        return None;
    }
    let sky = s.prefs.settings.sky.then(|| sky_now(s))?;
    Some(if sky.bright && !t.dark {
        Color::srgb(0x16203a)
    } else {
        Color::WHITE
    })
}

fn sky_now(s: &State) -> sky::Sky {
    let settings = &s.prefs.settings;
    let sun = settings
        .sun_place
        .filter(|_| settings.real_sun)
        .map_or(sky::FIXED_SUN, |place| {
            let offset =
                f64::from(chrono::Offset::fix(chrono::Local::now().offset()).local_minus_utc())
                    / 60.0;
            sky::sun_times(s.sky_at.date(), place.latitude, place.longitude, offset)
        });
    sky::at(
        f64::from(s.sky_at.hour()) + f64::from(s.sky_at.minute()) / 60.0,
        sun,
    )
}

/// The sky behind the logo, or behind the whole window in the theme whose calendar is a card.
pub fn sky_picture(s: &State, t: &Theme, width: f32, height: f32, end: sky::End) -> Option<El> {
    if !s.prefs.settings.sky {
        return None;
    }
    let version = (
        s.sky_at,
        width.to_bits() ^ height.to_bits().rotate_left(9),
        t.dark,
    );
    // Both are in view while the sidebar hides.
    let place = &s.pictures.sky[usize::from(end == sky::End::Right)];
    let picture = kept(place, version, || {
        sky::picture(&sky_now(s), width, height, t.dark, end)
    });
    Some(el().size(width, height).a11y_hidden().pixels(&picture))
}

/// The button that hides the sidebar, or brings it back. A narrow window has no room for one.
pub fn toggle_button(s: &State, t: &Theme, ink: Color) -> El {
    if s.narrow() {
        return el();
    }
    let hint = crate::keys::hint(
        "Toggle sidebar",
        Action::ToggleSidebar,
        &s.prefs.settings.shortcuts,
    );
    let sign = if s.right() {
        &icons::SIDEBAR
    } else {
        &icons::SIDEBAR_LEFT
    };
    pressable(t, "sidebar-toggle", "Toggle sidebar", |s, _| {
        s.toggle_sidebar();
    })
    .size(28.0, 28.0)
    .center()
    .radius(t.r_s)
    .hover(t.hover)
    .help(hint)
    .child(icon(sign, 16.0).color(ink))
}

pub const MARK: f32 = 22.0;

pub fn mark(s: &State, t: &Theme, size: f32) -> El {
    let colors = match on_sky(s, t) {
        Some(ink) if t.name == crate::prefs::ThemeName::Classic => (ink, ink),
        _ => t.logo,
    };
    icons::mark(size, colors)
}

/// The color of the button for the sidebar beside the logo.
pub fn toggle_ink(s: &State, t: &Theme) -> Color {
    on_sky(s, t).unwrap_or(t.text)
}

fn logo(s: &State, t: &Theme) -> El {
    let ink = on_sky(s, t);
    let rest = ink.map_or(t.text_2, |ink| ink.alpha(ink.a * 0.75));
    logo_of(t, mark(s, t, MARK), ink.unwrap_or(t.text), rest)
}

/// The mark and the name, whose two parts have a color each.
pub fn logo_of(t: &Theme, mark: El, ink: Color, rest: Color) -> El {
    let name = |part: &'static str, weight: f32, color: Color| {
        text(part)
            .font(rune::tok::TextStyle {
                tracking: -0.28,
                ..t.font(14.0, weight)
            })
            .color(color)
    };
    row().gap(7.0).items_center().child(mark).child(
        row()
            .child(name("My", 700.0, ink))
            .child(name("Cal", 400.0, rest)),
    )
}

pub fn view(s: &State, t: &Theme, height: f32) -> El {
    let right = s.right();
    let header = row()
        .size(ROOM, HEAD)
        .pl(if right { 18.0 } else { 84.0 })
        .pr(4.0)
        .items_center()
        .window_drag()
        .child(logo(s, t))
        .child(el().grow(1.0))
        .children((!s.toggle_in_bar()).then(|| toggle_button(s, t, toggle_ink(s, t))));
    let agenda = s.prefs.settings.sidebar_mode == SidebarMode::Agenda;
    let list = if agenda {
        agenda::list(s, t)
    } else {
        calendars::list(s, t)
    };
    // In a short window the list and the card scroll with the month, so that the list keeps its height.
    let short = height < 680.0;
    let list = if short {
        list
    } else {
        list.grow(1.0).min_h(0.0).scroll(ScrollSpec::default())
    };
    let mut body = col()
        .absolute(if right { 13.0 } else { 12.0 }, 0.0)
        .size(ROOM, height)
        .gap(12.0)
        .pb(10.0)
        .child(header)
        .child(month(s, t));
    body = body.child(
        segmented(
            t,
            "sidebar-mode",
            "Sidebar",
            &[
                (SidebarMode::Calendars, "Calendars"),
                (SidebarMode::Agenda, "Agenda"),
            ],
            Some(s.prefs.settings.sidebar_mode),
            true,
            |s, mode, _| s.change_settings(|settings| settings.sidebar_mode = mode),
        )
        .w(ROOM),
    );
    if !agenda {
        body = body.child(calendars::fixed(s, t).key("fixed"));
    }
    body = body.child(list);
    // In a window without a sidebar it stands over the calendar, also while the sidebar peeks in.
    if s.prefs.settings.show_up_next
        && !s.sidebar_hidden()
        && let Some(card) = up_next(s, t, None)
    {
        body = body.child(card.key("up-next"));
    }
    body = body.child(sync_line(s, t));
    let body = if short {
        body.scroll(ScrollSpec::default())
    } else {
        body
    };
    el().key("sidebar")
        .size(WIDTH, height)
        .role("complementary")
        .child(body)
}

const MONTH_ROW: f32 = 26.0;

/// The month in the sidebar: today is marked, and so are the days the calendar shows.
fn month(s: &State, t: &Theme) -> El {
    let settings = &s.prefs.settings;
    let (first, after) = s.grid.in_view();
    let picked = if (first..after).contains(&s.picked) {
        s.picked
    } else {
        s.grid.focus()
    };
    let secondary = settings.secondary(picked);
    let highlighted = if secondary.is_some() && (after - first).num_days() != 7 {
        let start = dates::start_of_week(picked, settings.week_start);
        start..dates::add(start, 7)
    } else if s.grid.view.has_hours() {
        first..after
    } else {
        first..first
    };
    let shown = if secondary.is_some() {
        dates::month_start(picked)
    } else {
        s.month
            .unwrap_or_else(|| dates::month_start(s.grid.focus()))
    };
    let title = if secondary.is_some() {
        words(t, shown.year().to_string(), 13.0, 600.0, t.text).w((ROOM - 56.0) / 2.0)
    } else {
        row()
            .items_center()
            .child(
                text(language::day(shown, language::MONTH))
                    .font(rune::tok::TextStyle {
                        weight: 600.0,
                        ..t.display(13.0)
                    })
                    .color(t.text),
            )
            .child(
                text(format!(" {}", shown.year()))
                    .font(rune::tok::TextStyle {
                        weight: 400.0,
                        ..t.display(13.0)
                    })
                    .color(t.text_2),
            )
    };
    let step = |key: &'static str, name: &'static str, sign, by: i32| {
        let select = secondary.is_some();
        pressable(t, key, name, move |s, tx| {
            let next = dates::add_months(shown, by);
            if select {
                let last = dates::add(dates::add_months(next, 1), -1);
                s.go_to(dates::add(next, i64::from(picked.day() - 1)).min(last), tx);
            } else {
                s.month = Some(next);
            }
        })
        .size(22.0, 22.0)
        .center()
        .radius(t.r_s)
        .hover(t.hover)
        .child(icon(sign, 13.0).color(t.text_2))
    };
    let head = row()
        .h(22.0)
        .items_center()
        .child(title)
        .children(secondary.is_none().then(|| el().grow(1.0)))
        .child(step("previous-month", "Previous month", &icons::BACK, -1))
        .child(step("next-month", "Next month", &icons::FORWARD, 1))
        .children(secondary.as_ref().map(|date| {
            row()
                .grow(1.0)
                .justify_end()
                .child(settings.secondary_label(t, date.year.clone()))
        }));
    let header = col()
        .pl(6.0)
        .pr(4.0)
        .pb(6.0)
        .child(head)
        .children(secondary.map(|date| {
            row()
                .items_center()
                .child(words(
                    t,
                    language::day(picked, language::DAY),
                    13.0,
                    500.0,
                    t.text,
                ))
                .child(el().grow(1.0))
                .child(settings.secondary_label(t, date.month_day))
        }));
    let weeks = settings.show_week_numbers;
    let side = if weeks { 22.0 } else { 0.0 };
    let width = (ROOM - side) / 7.0;
    let days: Vec<NaiveDate> = dates::month_grid(shown, settings.week_start).collect();
    let mut cells = el().size(ROOM, 190.0);
    cells = cells.children(days[..7].iter().enumerate().map(|(at, day)| {
        let letter = language::narrow_weekday(*day);
        row()
            .absolute(side + at as f32 * width, 0.0)
            .size(width, 22.0)
            .justify_center()
            .child(
                text(letter)
                    .font(t.lined(10.5, 400.0, 22.0))
                    .color(t.text_3),
            )
    }));
    for (line, week) in days.chunks(7).enumerate() {
        let top = 24.0 + line as f32 * (MONTH_ROW + 2.0);
        if weeks {
            // The week of its Thursday, so that a row from Sunday gets the week most of its days are in.
            let thursday = week
                .iter()
                .find(|day| dates::weekday(**day) == 4)
                .unwrap_or(&week[0]);
            let number = text(dates::iso_week(*thursday).to_string())
                .font(t.numeric(t.lined(10.0, 400.0, MONTH_ROW)))
                .color(t.text_3);
            cells = cells.child(
                row()
                    .absolute(0.0, top)
                    .size(22.0, MONTH_ROW)
                    .justify_center()
                    .child(number),
            );
        }
        cells = cells.children(week.iter().enumerate().map(|(at, day)| {
            let day = *day;
            let today = day == s.now.date();
            let color = if today {
                t.on_today()
            } else if day.month() == shown.month() {
                t.text
            } else {
                t.text_3
            };
            let cell = pressable(
                t,
                format!("month-{day}"),
                language::day(day, language::FULL_DATE),
                move |s, tx| s.go_to(day, tx),
            )
            .absolute(side + at as f32 * width, top)
            .size(width, MONTH_ROW);
            let cell = if highlighted.contains(&day) {
                cell.fill(t.hover)
            } else {
                cell
            };
            let number = day.day().to_string();
            if today {
                let cell = cell.current(Current::Date);
                let (style, top) = t.capped(t.numeric(t.font(11.0, 600.0)), MONTH_ROW);
                let left = side + at as f32 * width;
                return cell
                    .child(
                        el().absolute(pixel(left + (width - 22.0) / 2.0) - pixel(left), 2.0)
                            .size(22.0, 22.0)
                            .radius(11.0)
                            .fill(t.today_fill()),
                    )
                    .child(
                        row()
                            .absolute(0.0, top)
                            .w(width)
                            .justify_center()
                            .child(text(number).font(style).color(color)),
                    );
            }
            cell.child(
                row()
                    .absolute(0.0, 0.0)
                    .size(width, MONTH_ROW)
                    .justify_center()
                    .items_center()
                    .child(
                        text(number)
                            .font(t.numeric(t.font(11.5, 400.0)))
                            .color(color),
                    ),
            )
        }));
    }
    col()
        .key("month")
        .role("region")
        .label("Month overview")
        .child(header)
        .child(cells)
}

/// The next event of today, with the way into its meeting: a card in the sidebar, or a bar this wide
/// over the calendar.
pub fn up_next(s: &State, t: &Theme, bar: Option<(f32, f32)>) -> Option<El> {
    let (next, event) = agenda::next(s)?;
    let meeting = meeting::of(event);
    let app = meeting
        .as_ref()
        .and_then(|meeting| meeting.app)
        .map(|app| format!(" · {app}"))
        .unwrap_or_default();
    let line = |content: String, size, weight, height, color| {
        text(content)
            .font(t.lined(size, weight, height))
            .color(color)
    };
    let name = line("Up next".into(), 12.0, 500.0, 16.0, t.text_2);
    let wait = line(
        mycal::cli::starts_in((next.start - s.now).num_milliseconds(), false),
        12.0,
        500.0,
        16.0,
        t.accent,
    );
    let hours = dates::range(next.start, next.end, s.prefs.settings.use_24_hour);
    let key = next.key.clone();
    let time = line(format!("{hours}{app}"), 12.0, 400.0, 16.0, t.text_2);
    let whole = format!("{} · {hours}", event.title);
    let about = pressable(t, "up-next", whole.as_str(), move |s, tx| {
        s.open_event(&key, tx);
    })
    .help(whole.as_str());
    let about = if let Some((width, _)) = bar {
        let title = text(event.title.clone())
            .font(t.font(13.0, 600.0))
            .color(t.text)
            .truncate()
            .shrink();
        let line = about
            .grow(1.0)
            .min_w(0.0)
            .gap(8.0)
            .items_baseline()
            .child(row().gap(4.0).child(name).child(wait))
            .child(title);
        if width >= 672.0 {
            line.child(time)
        } else {
            line
        }
    } else {
        let first = row().w_full().child(name).child(el().grow(1.0)).child(wait);
        let title = line(event.title.clone(), 14.0, 600.0, 20.0, t.text).truncate();
        about.w_full().child(
            col()
                .w_full()
                .gap(2.0)
                .child(first)
                .child(title)
                .child(time.truncate()),
        )
    };
    let mut card = if let Some((width, height)) = bar {
        let line = el()
            .absolute(0.0, height - 1.0)
            .size(width, 1.0)
            .fill(t.line);
        row()
            .size(width, height)
            .px(16.0)
            .pb(1.0)
            .gap(12.0)
            .items_center()
            .child(line)
    } else {
        col()
            .w(ROOM)
            .padding(11.0)
            .gap(8.0)
            .radius(t.r_l)
            .fill(t.surface)
            .border(1.0, t.line)
    };
    card = card.role("region").label("Up next").child(about);
    let mut buttons = row().gap(6.0);
    let mut any = false;
    if let Some(meeting) = meeting {
        any = true;
        buttons = buttons.child(led_button(
            t,
            "up-next-join",
            &icons::CAMERA,
            "Join",
            Look::Primary,
            true,
            move |s, tx| s.open_url(&meeting.url, tx),
        ));
    }
    if s.can_block(event) {
        let blocked = event.clone();
        any = true;
        buttons = buttons.child(small_button(
            t,
            "up-next-block",
            "Block on…",
            Look::Plain,
            move |s, _| s.block_event(&blocked),
        ));
    }
    if any {
        card = card.child(buttons);
    }
    Some(card)
}

/// Whether MyCal reaches the accounts, and when the events on screen are from.
fn sync_line(s: &State, t: &Theme) -> El {
    const GAP: f32 = 6.0;
    let status = &s.sync;
    let blocks = if status.state == SyncState::Ok {
        status.blocks.unwrap_or(0)
    } else {
        0
    };
    let since = status
        .last_success
        .and_then(chrono::DateTime::from_timestamp_millis)
        .map(|at| {
            dates::time(
                at.with_timezone(&chrono::Local).naive_local(),
                s.prefs.settings.use_24_hour,
            )
        });
    let count = counted(blocks, "block");
    let detail = match (status.state, &since) {
        _ if blocks > 0 => Some(format!("{count} not updated")),
        (SyncState::Ok, since) => since.as_ref().map(|at| format!("Updated {at}")),
        (_, None) => Some("Saved events".into()),
        (_, Some(at)) => Some(format!("Events as of {at}")),
    };
    let hint = match status.state {
        _ if blocks > 0 => format!("MyCal could not update {count}. Click to try again."),
        SyncState::Ok => "Refresh".into(),
        _ => format!("{}. Click to try again.", status.message),
    };
    let label = status.state.label();
    let color = match status.state {
        SyncState::Ok if blocks == 0 => Color::srgb(0x33b679),
        SyncState::Ok | SyncState::Offline => Color::srgb(0xf6bf26),
        SyncState::Error => t.bad,
    };
    let style = t.font(11.5, 400.0);
    let after = detail
        .as_ref()
        .map_or(0.0, |detail| GAP + css(wide(detail, style)));
    // Where the words do not fit, the dot and the first ones give way, each by its own share.
    let (dot, words_wide) = (7.0, css(wide(label, style)));
    let missing = 36.0 + dot + GAP + words_wide + after + GAP + 12.0 - ROOM;
    let missing = missing.max(0.0);
    let share = 1.0 - missing / (dot + words_wide);
    // No word is broken.
    let word = label.split(' ').map(|word| css(wide(word, style)));
    let shorter = (words_wide * share).max(word.fold(0.0, f32::max));
    let dot = (dot - missing + words_wide - shorter).max(0.0);
    let label_words = if missing > 0.0 {
        label_lines(t, label, style, t.text_2, shorter)
    } else {
        words(t, label, 11.5, 400.0, t.text_2)
    };
    let turning = icon(&icons::SYNC, 12.0).color(t.text_3);
    let turning = if s.refreshing > 0 && s.pace() > 0.0 {
        turning.looping(LoopSpec::rotation(0.8))
    } else {
        turning
    };
    let group = || row().gap(GAP).items_center();
    let state = group()
        .child(el().size(dot, 7.0).radius(3.5).fill(color))
        .child(label_words);
    let detail = detail.map(|detail| words(t, detail, 11.5, 400.0, t.text_3));
    pressable(t, "sync", label, State::refresh)
        .busy(s.refreshing > 0)
        .w(ROOM)
        .pt(8.0)
        .pb(10.0)
        .px(18.0)
        .items_center()
        .justify_between()
        .hover(t.hover)
        .help(hint)
        .child(state)
        .child(group().children(detail).child(turning))
}
