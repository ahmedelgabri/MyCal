//! The side of the window: the logo on its sky, a small month, the calendars or the agenda of today,
//! what is next, and the line that says whether MyCal reaches the accounts.

use chrono::{Datelike, NaiveDate, Timelike};
use rune::{Color, El, PointerEvent, ScrollSpec, Shadow, Tx, col, el, icon, row, text};

use crate::agenda;
use crate::dates;
use crate::icons;
use crate::keys::Action;
use crate::kit::{Look, bare_field, led_button, pressable, segmented, small_button, words};
use crate::meeting;
use crate::model::SyncState;
use crate::prefs::SidebarMode;
use crate::sky;
use crate::sources::{Choice, Group};
use crate::state::State;
use crate::theme::{Theme, pixel};

pub const WIDTH: f32 = 248.0;
pub const HEAD: f32 = 52.0;
/// The room inside the padding and the line at the side.
const ROOM: f32 = WIDTH - 25.0;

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
pub fn sky_picture(s: &State, t: &Theme, width: f32, height: f32, corner: bool) -> Option<El> {
    if !s.prefs.settings.sky {
        return None;
    }
    let version = (
        s.sky_at,
        width.to_bits() ^ height.to_bits().rotate_left(9),
        t.dark,
        corner,
    );
    let mut kept = s.pictures.sky.borrow_mut();
    if kept.as_ref().is_none_or(|(of, _)| *of != version) {
        *kept = Some((
            version,
            sky::picture(&sky_now(s), width, height, t.dark, corner),
        ));
    }
    let picture = kept.as_ref().map(|(_, picture)| picture.clone())?;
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
        s.change_settings(|settings| settings.sidebar_hidden ^= true)
    })
    .size(28.0, 28.0)
    .center()
    .radius(t.r_s)
    .hover(t.hover)
    .help(hint)
    .child(icon(sign, 16.0).color(ink))
}

pub fn mark(s: &State, t: &Theme) -> El {
    let colors = match on_sky(s, t) {
        Some(ink) if t.name == crate::prefs::ThemeName::Classic => (ink, ink),
        _ => t.logo,
    };
    icons::mark(22.0, colors)
}

/// The color of the button for the sidebar beside the logo.
pub fn toggle_ink(s: &State, t: &Theme) -> Color {
    on_sky(s, t).unwrap_or(t.text)
}

fn logo(s: &State, t: &Theme) -> El {
    let ink = on_sky(s, t);
    let name = |part: &'static str, weight: f32, color: Color| {
        text(part)
            .font(rune::tok::TextStyle {
                tracking: -0.28,
                ..t.font(14.0, weight)
            })
            .color(color)
    };
    let rest = ink.map_or(t.text_2, |ink| ink.alpha(ink.a * 0.75));
    row().gap(7.0).items_center().child(mark(s, t)).child(
        row()
            .child(name("My", 700.0, ink.unwrap_or(t.text)))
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
        .child(toggle_button(s, t, toggle_ink(s, t)));
    let agenda = s.prefs.settings.sidebar_mode == SidebarMode::Agenda;
    let list = if agenda {
        agenda::list(s, t)
    } else {
        calendars(s, t)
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
        body = body.child(fixed(s, t));
    }
    body = body.child(list);
    if s.prefs.settings.show_up_next
        && let Some(card) = up_next(s, t, None)
    {
        body = body.child(card);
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
    let shown = s
        .month
        .unwrap_or_else(|| dates::month_start(s.grid.focus()));
    let title = row()
        .items_center()
        .child(
            text(shown.format("%B").to_string())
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
        );
    let step = |key: &'static str, name: &'static str, sign, by: i32| {
        pressable(t, key, name, move |s, _| {
            s.month = Some(dates::add_months(shown, by))
        })
        .size(22.0, 22.0)
        .center()
        .radius(t.r_s)
        .hover(t.hover)
        .child(icon(sign, 13.0).color(t.text_2))
    };
    let head = row()
        .h(28.0)
        .pl(6.0)
        .pr(4.0)
        .pb(6.0)
        .items_center()
        .child(title)
        .child(el().grow(1.0))
        .child(step("previous-month", "Previous month", &icons::BACK, -1))
        .child(step("next-month", "Next month", &icons::FORWARD, 1));
    let weeks = settings.show_week_numbers;
    let side = if weeks { 22.0 } else { 0.0 };
    let width = (ROOM - side) / 7.0;
    let days: Vec<NaiveDate> = dates::month_grid(shown, settings.week_start).collect();
    let (first, after) = s.grid.in_view();
    let mut cells = el().size(ROOM, 190.0);
    cells = cells.children(days[..7].iter().enumerate().map(|(at, day)| {
        let letter: String = day.format("%a").to_string().chars().take(1).collect();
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
                day.format("%A, %B %-d, %Y").to_string(),
                move |s, tx| s.go_to(day, tx),
            )
            .absolute(side + at as f32 * width, top)
            .size(width, MONTH_ROW);
            let cell = if s.grid.view.has_hours() && day >= first && day < after {
                cell.fill(t.hover)
            } else {
                cell
            };
            let number = day.day().to_string();
            if today {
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
        .child(head)
        .child(cells)
}

/// What stays in place over the list: the field for a person's calendar, and the way to an account.
fn fixed(s: &State, t: &Theme) -> El {
    let search = el()
        .size(ROOM, t.control)
        .child(
            bare_field(
                t,
                "person",
                "Person's mail address",
                &s.person,
                "Show a person's calendar",
            )
            .on_edit(|s: &mut State| &mut s.person)
            .on_submit(State::look_up_person)
            .size(ROOM, t.control)
            .pl(30.0)
            .pr(8.0)
            .radius(t.r_m)
            .fill(t.input)
            .box_shadow(Shadow {
                x: 0.0,
                y: 0.0,
                blur: 0.0,
                spread: 1.0,
                color: t.line_strong,
                inset: true,
            }),
        )
        .child(
            icon(&icons::SEARCH, 14.0)
                .color(t.text_3)
                .absolute(9.0, (t.control - 14.0) / 2.0),
        );
    let add = pressable(t, "add-account", "Add an account", |_, _| {})
        .w(ROOM)
        .px(6.0)
        .py(5.0)
        .gap(8.0)
        .items_center()
        .radius(t.r_s)
        .hover(t.hover)
        .child(
            row()
                .w(14.0)
                .justify_center()
                .child(text("+").font(t.lined(15.0, 400.0, 15.0)).color(t.text_2)),
        )
        .child(words(t, "Add an account", 13.0, 400.0, t.text_2));
    col().gap(6.0).child(search).child(add)
}

fn section_title(t: &Theme, title: &str) -> El {
    row()
        .px(6.0)
        .mb(4.0)
        .child(words(t, title, 11.5, 500.0, t.text_2))
        .role("heading")
}

fn calendars(s: &State, t: &Theme) -> El {
    let groups = s.sources.groups.iter().enumerate().map(|(at, group)| {
        let body = match group {
            Group::Account { account, calendars } => {
                let head = row()
                    .grow(1.0)
                    .min_w(0.0)
                    .gap(8.0)
                    .items_baseline()
                    .child(
                        words(t, account.email.as_str(), 12.0, 600.0, t.text)
                            .truncate()
                            .shrink(),
                    )
                    .child(el().grow(1.0))
                    .child(words(t, account.provider.label(), 11.0, 400.0, t.text_3));
                let list = col().w(ROOM).child(
                    row()
                        .w(ROOM)
                        .pl(6.0)
                        .py(4.0)
                        .radius(t.r_s)
                        .items_center()
                        .hover(t.hover)
                        .child(head),
                );
                if s.prefs.collapsed.contains(&group.key()) {
                    list
                } else {
                    list.children(rows(s, t, calendars))
                }
            }
            Group::People(people) => col().w(ROOM).child(section_title(t, "People")).children(
                people.iter().enumerate().map(|(at, id)| {
                    let actions = row().pl(30.0).pr(6.0).pb(4.0).gap(8.0);
                    let title = s.sources.title_of(id);
                    let kept = s.sources.find(id).and_then(|choice| choice.person) != Some(false);
                    let remove = id.clone();
                    let keep = id.clone();
                    let actions = if kept {
                        actions
                    } else {
                        actions.child(side_action(
                            t,
                            format!("keep-{id}"),
                            "Keep",
                            &format!("Keep {title}"),
                            move |s, _| s.tell("savePerson", [keep.as_str().into()]),
                        ))
                    };
                    let actions = actions.child(side_action(
                        t,
                        format!("remove-{id}"),
                        "Remove",
                        &format!("Remove {title}"),
                        move |s, _| {
                            s.tell("removePerson", [remove.as_str().into()]);
                        },
                    ));
                    col()
                        .mt(if at > 0 { 8.0 } else { 0.0 })
                        .children(rows(s, t, std::slice::from_ref(id)))
                        .child(actions)
                }),
            ),
            Group::Feeds(feeds) => col()
                .w(ROOM)
                .child(section_title(t, "From a link"))
                .children(feeds.iter().enumerate().map(|(at, id)| {
                    let host = s
                        .sources
                        .find(id)
                        .map_or("", |choice| choice.account.as_str());
                    let head = row()
                        .w(ROOM)
                        .pl(6.0)
                        .py(4.0)
                        .radius(t.r_s)
                        .hover(t.hover)
                        .child(words(t, host, 11.0, 400.0, t.text_3));
                    col()
                        .mt(if at > 0 { 8.0 } else { 0.0 })
                        .child(head)
                        .children(rows(s, t, std::slice::from_ref(id)))
                })),
        };
        body.key(group.key()).mt(if at > 0 { 8.0 } else { 0.0 })
    });
    col()
        .key("calendars")
        .w(ROOM)
        .child(section_title(t, "Calendars"))
        .children(groups)
}

fn side_action(
    t: &Theme,
    key: String,
    label: &str,
    name: &str,
    press: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    pressable(t, key, name, press)
        .px(6.0)
        .py(5.0)
        .radius(t.r_s)
        .hover(t.hover)
        .child(words(t, label, 12.0, 400.0, t.text_2))
}

fn rows<'a>(s: &'a State, t: &'a Theme, ids: &'a [String]) -> impl Iterator<Item = El> + 'a {
    ids.iter()
        .filter_map(|id| s.sources.find(id))
        .map(move |choice| calendar_row(s, t, choice))
}

fn calendar_row(s: &State, t: &Theme, choice: &Choice) -> El {
    let on = !s.prefs.hidden.contains(&choice.id);
    let color = t.drawable(crate::theme::parse(&choice.color));
    let swatch = el().size(14.0, 14.0).radius(t.check_radius.min(7.0));
    let swatch = if on {
        swatch
            .fill(color)
            .child(icon(&icons::CHECK, 14.0).color(Color::WHITE))
    } else {
        swatch.border(1.5, color)
    };
    let (id, own) = (choice.id.clone(), choice.id.clone());
    let title = choice.title.as_str();
    let toggle = pressable(t, format!("show-{id}"), title, move |s, _| {
        s.toggle_calendar(&id)
    })
    .role("checkbox")
    .checked(on)
    .w(ROOM - 26.0)
    .px(6.0)
    .py(5.0)
    .gap(8.0)
    .items_center()
    .child(swatch)
    .child(words(t, title, 13.0, 400.0, t.text).truncate().shrink());
    let menu = move |s: &mut State, at: PointerEvent, _: &mut Tx| {
        let row = [at.window_x - at.x, at.window_y - at.y, at.w, at.h];
        s.open_menu_here(s.calendar_menu(&own, row), (at.window_x, at.window_y));
    };
    row()
        .w(ROOM)
        .radius(t.r_s)
        .hover(t.hover)
        .on_secondary_press_local(menu)
        .child(toggle)
}

/// The next event of today, with the way into its meeting: a card in the sidebar, or a bar this wide
/// over the calendar.
pub fn up_next(s: &State, t: &Theme, bar: Option<f32>) -> Option<El> {
    let next = agenda::next(s)?;
    let event = s.grid.event(next);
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
        dates::starts_in((next.start - s.now).num_milliseconds()),
        12.0,
        500.0,
        16.0,
        t.accent,
    );
    let hours = dates::range(next.start, next.end, s.prefs.settings.use_24_hour);
    let key = next.key.clone();
    let time = line(format!("{hours}{app}"), 12.0, 400.0, 16.0, t.text_2);
    let about = pressable(
        t,
        "up-next",
        format!("{} · {hours}", event.title),
        move |s, tx| s.open_event(&key, tx),
    );
    let about = if let Some(width) = bar {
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
    let mut card = if let Some(width) = bar {
        let height = t.control_small + 13.0;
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
            .fill(t.selected)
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
            move |s, tx| s.block_event(&blocked, tx),
        ));
    }
    if any {
        card = card.child(buttons);
    }
    Some(card)
}

/// Whether MyCal reaches the accounts, and when the events on screen are from.
fn sync_line(s: &State, t: &Theme) -> El {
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
    let count = if blocks == 1 {
        "1 block".to_owned()
    } else {
        format!("{blocks} blocks")
    };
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
    let (label, color) = match status.state {
        SyncState::Ok => (
            "Connected",
            if blocks > 0 {
                Color::srgb(0xf6bf26)
            } else {
                Color::srgb(0x33b679)
            },
        ),
        SyncState::Offline => ("Offline", Color::srgb(0xf6bf26)),
        SyncState::Error => ("Cannot sync", t.bad),
    };
    let mut line = pressable(t, "sync", label, |s, _| s.refresh())
        .w(ROOM)
        .pt(8.0)
        .pb(10.0)
        .px(18.0)
        .gap(6.0)
        .items_center()
        .hover(t.hover)
        .help(hint)
        .child(el().size(7.0, 7.0).radius(3.5).fill(color))
        .child(words(t, label, 11.5, 400.0, t.text_2))
        .child(el().grow(1.0));
    if let Some(detail) = detail {
        line = line.child(words(t, detail, 11.5, 400.0, t.text_3));
    }
    line.child(icon(&icons::SYNC, 12.0).color(t.text_3))
}
