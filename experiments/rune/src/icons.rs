//! The icons of `src/renderer/kit/icons.tsx` and `icons.tsx`: one path each, on a square of 16.

use rune::{Color, El, Icon, icon};

macro_rules! icons {
    ($($name:ident = $path:literal;)*) => {
        $(pub static $name: Icon = Icon {
            name: stringify!($name),
            view: 16.0,
            body: concat!(
                r#"<path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" d=""#,
                $path,
                r#""/>"#
            ),
        };)*
    };
}

icons! {
    TICK = "m3.5 8.5 3 3 6-7";
    COPY = "M5.5 5.5h7v7h-7zM3.5 10.5v-7h7";
    UP_DOWN = "m5 6.5 3-3 3 3M5 9.5l3 3 3-3";
    CROSS = "m4 4 8 8M12 4l-8 8";
    PENCIL = "m10.5 3 2.5 2.5-7 7H3.5V10z";
    BIN = "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8.5h6l.5-8.5";
    DOTS = "M3.5 8h.01M8 8h.01M12.5 8h.01";
    CAMERA = "M3.5 4.5h5A1.5 1.5 0 0 1 10 6v4a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 2 10V6a1.5 1.5 0 0 1 1.5-1.5zM10 7l4-2v6l-4-2";
    PIN = "M8 14s4-3.8 4-7a4 4 0 0 0-8 0c0 3.2 4 7 4 7zM6.7 7a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0";
    PEOPLE = "M3.8 6a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0-4.4 0M2 13c.4-2.2 2-3.3 4-3.3s3.6 1.1 4 3.3M10.5 4a2.2 2.2 0 0 1 0 4.3M12 10c1.1.5 1.8 1.5 2 3";
    LINES = "M3 4.5h10M3 8h10M3 11.5h6";
    GLASS = "M2.8 7a4.2 4.2 0 1 0 8.4 0a4.2 4.2 0 1 0-8.4 0M10.2 10.2l3 3";
    PLUS = "M8 3.5v9M3.5 8h9";
    CALENDAR = "M4.5 3.5h7a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM2.5 6.5h11M5.5 2v3M10.5 2v3";
    PERSON = "M5.5 5.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M3 13.5c.6-2.5 2.5-3.8 5-3.8s4.4 1.3 5 3.8";
    RETURN = "M12.5 4v4.5h-8M7 6 4.5 8.5 7 11";
    GEAR = "M6 8a2 2 0 1 0 4 0a2 2 0 1 0-4 0M8 2v1.8M8 12.2V14M2 8h1.8M12.2 8H14M3.8 3.8 5 5M11 11l1.2 1.2M12.2 3.8 11 5M5 11l-1.2 1.2";
    REFRESH = "M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.4h-2.4";
    CLOCK = "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0M8 5v3l2 1.5";
    REPEAT = "M3 7a4 4 0 0 1 4-3h5l-2-2M13 9a4 4 0 0 1-4 3H4l2 2";
    AWAY = "M9.5 2.5h3v11h-3M6.5 5.5 9 8l-2.5 2.5M9 8H3";
    FOCUS = "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0M6.2 8a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0-3.6 0";
    OFFICE = "M3.5 2.5h9v11h-9zM6 5.5h1M9 5.5h1M6 8h1M9 8h1M7 13.5v-2.5h2v2.5";
    HOME = "M2.5 7.5 8 3l5.5 4.5M4 6.5V13h3V9.5h2V13h3V6.5";
    LINK = "M7 9a2.8 2.8 0 0 0 4 0l2-2a2.8 2.8 0 0 0-4-4l-.8.8M9 7a2.8 2.8 0 0 0-4 0l-2 2a2.8 2.8 0 0 0 4 4l.8-.8";
    BELL = "M4 11V7.5a4 4 0 0 1 8 0V11l1.2 1.5H2.8zM6.5 14h3";
    KEYS = "M3.5 4h9a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM4.5 7h.01M7 7h.01M9.5 7h.01M12 7h.01M5 9.5h6";
    INFO = "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0M8 7.5V11M8 5.2v.01";
    LOOKS = "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0M8 2.5v11M8 5h4.3M8 8h5.5M8 11h4.3";
    CHEVRON_RIGHT = "M6 3.5 10.5 8 6 12.5";
    CHEVRON_LEFT = "M10 3.5 5.5 8 10 12.5";
    CHEVRON_DOWN = "m4.5 6 3.5 3.5L11.5 6";
    CHEVRON_UP = "m4.5 10 3.5-3.5 3.5 3.5";
    CLOUD = "M4 12a2.8 2.8 0 0 1-.5-5.5 4.5 4.5 0 0 1 8.5.5 2.5 2.5 0 0 1 0 5Z";
    MAC = "M3.5 3h9A1.5 1.5 0 0 1 14 4.5v5A1.5 1.5 0 0 1 12.5 11h-9A1.5 1.5 0 0 1 2 9.5v-5A1.5 1.5 0 0 1 3.5 3zM6 13.5h4M8 11v2.5";
    GOOGLE = "M13 8.2H8.3M13 8a5 5 0 1 1-1.5-3.6";
}

macro_rules! thin {
    ($($name:ident, $width:literal = $body:literal;)*) => {
        $(pub static $name: Icon = Icon {
            name: stringify!($name),
            view: 16.0,
            body: concat!(r#"<g fill="none" stroke="currentColor" stroke-width=""#, $width, r#"" stroke-linecap="round" stroke-linejoin="round">"#, $body, "</g>"),
        };)*
    };
}

// The icons of `styles.css`, each with the width of its line there.
thin! {
    ALL_DAY, "1.5" = r#"<path d="m4.5 6 3.5 3.5L11.5 6"/>"#;
    BACK, "1.6" = r#"<path d="M10 3 5 8l5 5"/>"#;
    FORWARD, "1.6" = r#"<path d="m6 3 5 5-5 5"/>"#;
    SIDEBAR, "1.6" = r#"<path d="M2.5 3.5h11v9h-11zM10 3.5v9"/>"#;
    SIDEBAR_LEFT, "1.6" = r#"<path d="M13.5 3.5h-11v9h11zM6 3.5v9"/>"#;
    SEARCH, "1.6" = r#"<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/>"#;
    SYNC, "1.4" = r#"<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.4h-2.4"/>"#;
    FOLD, "1.6" = r#"<path d="M3.5 6 8 10.5 12.5 6"/>"#;
    UNFOLD, "1.6" = r#"<path d="M6 3.5 10.5 8 6 12.5"/>"#;
    CHECK, "1.714" = r#"<path stroke-linecap="butt" stroke-linejoin="miter" d="M4.969 7.463 6.788 9.281 11.031 5.039"/>"#;
    PICKED, "2" = r#"<path d="m3.5 8.5 3 3 6-7"/>"#;
    STEP_DONE, "2.2" = r#"<path d="m3.5 8.5 3 3 6-7"/>"#;
    PICKED_COLOR, "2.2" = r#"<path d="m3.5 8.5 3 3 6-7"/>"#;
    AT_OFFICE, "1.4" = r#"<path d="M3 13.5V3h7v10.5M10 6.5h3v7M5 5h1M7.5 5h1M5 7.5h1M7.5 7.5h1M5 10h1M7.5 10h1M2 13.5h12"/>"#;
    AT_HOME, "1.4" = r#"<path d="M2.5 7.5 8 3l5.5 4.5M4 6.5V13h3V9.5h2V13h3V6.5"/>"#;
    DECLINED, "2.2" = r#"<path d="m4 4 8 8M12 4l-8 8"/>"#;
    SAID_YES, "2.4" = r#"<path d="m3.5 8.5 3 3 6-7"/>"#;
    SAID_NO, "2.4" = r#"<path d="m4 4 8 8M12 4l-8 8"/>"#;
    ADD, "1.6" = r#"<path d="M8 3v10M3 8h10"/>"#;
}

/// The cross that closes the list of a day: FullCalendar's outline, which MyCal draws as a line.
pub static DISMISS: Icon = Icon {
    name: "DISMISS",
    view: 20.0,
    body: r#"<path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" d="M4.08859 4.21569L4.14645 4.14645C4.32001 3.97288 4.58944 3.9536 4.78431 4.08859L4.85355 4.14645L10 9.293L15.1464 4.14645C15.32 3.97288 15.5894 3.9536 15.7843 4.08859L15.8536 4.14645C16.0271 4.32001 16.0464 4.58944 15.9114 4.78431L15.8536 4.85355L10.707 10L15.8536 15.1464C16.0271 15.32 16.0464 15.5894 15.9114 15.7843L15.8536 15.8536C15.68 16.0271 15.4106 16.0464 15.2157 15.9114L15.1464 15.8536L10 10.707L4.85355 15.8536C4.67999 16.0271 4.41056 16.0464 4.21569 15.9114L4.14645 15.8536C3.97288 15.68 3.9536 15.4106 4.08859 15.2157L4.14645 15.1464L9.293 10L4.14645 4.85355C3.97288 4.67999 3.9536 4.41056 4.08859 4.21569L4.14645 4.14645L4.08859 4.21569Z"/>"#,
};

/// An event of the month that began in an earlier week, or goes on in a later one: two sides of a square
/// of 8 points that stands on its corner, in a box of 12.
macro_rules! corner {
    ($($name:ident = $turn:literal;)*) => {
        $(pub static $name: Icon = Icon {
            name: stringify!($name),
            view: 12.0,
            body: concat!(r#"<path fill="currentColor" transform="translate(6 6) rotate("#, $turn, r#")" d="M-4-4h8v1h-7v7h-1z"/>"#),
        };)*
    };
}

corner! {
    EARLIER = "-45";
    LATER = "135";
}

// The shapes of MyCal's icon, on a square of 1024: its tile, the sun, and the horizon with the lines
// under it.
macro_rules! tile {
    () => {
        r#"<path fill="currentColor" d="M0 416C0 270.386 0 197.58 28.3383 141.962C53.2654 93.0403 93.0403 53.2654 141.962 28.3383C197.58 0 270.386 0 416 0H608C753.614 0 826.42 0 882.038 28.3383C930.96 53.2654 970.735 93.0403 995.662 141.962C1024 197.58 1024 270.386 1024 416V608C1024 753.614 1024 826.42 995.662 882.038C970.735 930.96 930.96 970.735 882.038 995.662C826.42 1024 753.614 1024 608 1024H416C270.386 1024 197.58 1024 141.962 995.662C93.0403 970.735 53.2654 930.96 28.3383 882.038C0 826.42 0 753.614 0 608V416Z"/>"#
    };
}
macro_rules! sun {
    () => {
        r#"<path fill="currentColor" fill-rule="evenodd" d="M512.822 351.314C651.841 351.314 768.459 446.945 800.593 576H876.597C895.661 576 911.116 590.551 911.116 608.5C911.116 626.449 895.661 641 876.597 641H150.636C131.571 641 116.116 626.449 116.116 608.5C116.116 590.551 131.571 576 150.636 576H225.054C257.187 446.946 373.804 351.315 512.822 351.314ZM512.822 415.908C409.823 415.909 322.455 483.072 292.212 576H733.434C703.19 483.072 615.822 415.908 512.822 415.908ZM801.89 281.837C814.502 269.225 834.952 269.224 847.564 281.837C860.177 294.45 860.177 314.899 847.564 327.512L782.512 392.564C769.899 405.177 749.45 405.177 736.837 392.564C724.224 379.952 724.225 359.502 736.837 346.89L801.89 281.837ZM176.837 276.837C189.45 264.224 209.899 264.225 222.512 276.837L287.564 341.89C300.177 354.502 300.177 374.952 287.564 387.564C274.952 400.177 254.502 400.177 241.89 387.564L176.837 322.512C164.225 309.899 164.224 289.45 176.837 276.837ZM512.297 103C530.134 103 544.594 117.46 544.594 135.297V227.294C544.594 245.131 530.134 259.591 512.297 259.591C494.46 259.591 480 245.131 480 227.294V135.297C480 117.46 494.46 103 512.297 103Z"/>"#
    };
}
macro_rules! land {
    () => {
        r#"<path fill="currentColor" d="M613.438 831C629.829 831 643.115 845.551 643.115 863.5C643.115 881.449 629.829 896 613.438 896H413.793C397.403 896 384.115 881.449 384.115 863.5C384.115 845.551 397.403 831 413.793 831H613.438ZM734.842 704C753.771 704 769.116 718.551 769.116 736.5C769.116 754.449 753.771 769 734.842 769H292.391C273.461 769 258.116 754.449 258.116 736.5C258.116 718.551 273.461 704 292.391 704H734.842Z"/><rect fill="currentColor" x="116.116" y="576" width="795" height="65" rx="32.5"/>"#
    };
}

macro_rules! mark {
    ($($name:ident = $view:literal, $body:expr;)*) => {
        $(static $name: Icon = Icon {
            name: stringify!($name),
            view: 0.0,
            body: concat!(r#"<svg viewBox=""#, $view, r#"">"#, $body, "</svg>"),
        };)*
    };
}

mark! {
    SUN = "96 83 835 833", sun!();
    LAND = "96 83 835 833", land!();
    TILE = "0 0 1024 1024", tile!();
    TILE_SUN = "0 0 1024 1024", sun!();
    TILE_LAND = "0 0 1024 1024", land!();
}

/// Icons over each other, each in its color.
fn stacked(size: f32, layers: &[(&'static Icon, Color)]) -> El {
    let layers = layers.iter();
    rune::el()
        .size(size, size)
        .a11y_hidden()
        .children(layers.map(|(sign, color)| icon(sign, size).color(*color).absolute(0.0, 0.0)))
}

/// The half sun of MyCal's icon without its tile, in two colors: the land, and the sun over it.
pub fn mark(size: f32, (land, sun): (Color, Color)) -> El {
    stacked(size, &[(&SUN, sun), (&LAND, land)])
}

/// MyCal's icon: the ground of its tile, and the land with the sun in one color.
pub fn app(size: f32, (ground, ink): (Color, Color)) -> El {
    stacked(
        size,
        &[(&TILE, ground), (&TILE_SUN, ink), (&TILE_LAND, ink)],
    )
}
