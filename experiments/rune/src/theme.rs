//! The colors, corners, fonts and timings of the four themes, from `src/renderer/tokens.css` and
//! `themes.css`.

use rune::tok::{Family, TextStyle};
use rune::{Color, OpticalSize, SelectionStyle, Shadow, TextSubstitutions};
use rune::{Curve, Easing};

use crate::prefs::ThemeName;

pub const FALLBACK_COLOR: &str = "#8e8e93";
/// Notion's palette, minus red, which marks today and the current time.
pub const PALETTE: [&str; 7] = [
    "#2383e2", "#9065b0", "#4dab9a", "#d9730d", "#c14c8a", "#cb912f", "#9f6b53",
];

#[derive(Clone, Copy)]
pub struct Theme {
    pub name: ThemeName,
    pub dark: bool,
    pub canvas: Color,
    /// The ground that the lines over the calendar take their color from.
    pub card: Color,
    pub side: Color,
    pub surface: Color,
    pub field: Color,
    pub line: Color,
    pub line_strong: Color,
    pub text: Color,
    pub text_2: Color,
    pub text_3: Color,
    pub accent: Color,
    pub on_accent: Color,
    pub link: Color,
    pub now: Color,
    pub bad: Color,
    pub good: Color,
    pub maybe: Color,
    pub hover: Color,
    pub selected: Color,
    pub ring: Color,
    pub scrim: Color,
    pub button: Color,
    pub input: Color,
    pub knob: Color,
    pub danger: Color,
    pub on_danger: Color,
    pub group: Color,
    pub group_line: Color,
    /// The ground of the calendar, and how it stands in the window.
    pub grid: Color,
    pub main_inset: f32,
    pub main_radius: f32,
    pub side_line: Color,
    pub off_hours: Color,
    pub off_hatch: f32,
    pub sky_everywhere: bool,
    pub logo: (Color, Color),
    pub control: f32,
    pub control_small: f32,
    pub control_text: f32,
    /// The width that Chromium gives a field without one of its own: 20 letters of the font, as wide as
    /// its letters are on average, and the padding.
    pub own_field: f32,
    /// The caret of a field. The pictures of `compare` have none: it would come and go in them.
    pub caret: Option<Color>,
    pub selection: SelectionStyle,
    /// What a field changes in the text that is typed.
    pub substitutions: TextSubstitutions,
    pub r_s: f32,
    pub r_m: f32,
    pub r_l: f32,
    pub r_xl: f32,
    pub check_radius: f32,
    pub event_radius: f32,
    pub bar: f32,
    pub bar_radius: f32,
    pub lead: f32,
    ink: f32,
    boost: f32,
    sans: Family,
    display: Family,
    pub display_weight: f32,
    /// The font features of all text, and of numbers that stand under each other.
    features: (&'static str, &'static str),
    /// The ascent, descent and height of capitals of the font, for one point of size.
    metrics: (f32, f32, f32),
    display_metrics: (f32, f32, f32),
    pub month_day: (f32, f32),
    pub year_title: (f32, f32),
    pub round_swatch: bool,
    pub scrim_blur: f32,
    /// How long a movement takes, as a share of the times that follow.
    pub pace: f32,
    enter: (f32, Easing),
    exit: f32,
    travel: (f32, Easing),
    pub rise: f32,
    pub from: f32,
}

/// From the `hhea` and `OS/2` tables of the fonts.
const INTER: (f32, f32, f32) = (1984.0 / 2048.0, 494.0 / 2048.0, 1490.0 / 2048.0);
const SCHIBSTED: (f32, f32, f32) = (2000.0 / 2048.0, 528.0 / 2048.0, 1440.0 / 2048.0);
const FIGTREE: (f32, f32, f32) = (0.95, 0.25, 0.7);
const HANKEN: (f32, f32, f32) = (1.0, 0.303, 0.697);
const NEWSREADER: (f32, f32, f32) = (0.735, 0.265, 0.67);

/// `t` of the way from one color to another in OKLab, as CSS `color-mix(in oklab)`.
pub fn mix(from: Color, to: Color, t: f32) -> Color {
    let (a, b) = (from.to_oklab(), to.to_oklab());
    let alpha = a[3] + (b[3] - a[3]) * t;
    let part = |i: usize| (a[i] * a[3] * (1.0 - t) + b[i] * b[3] * t) / alpha.max(f32::EPSILON);
    Color::from_oklab([part(0), part(1), part(2), alpha])
}

/// `color-mix(in srgb, color share, #000)`.
pub fn darker(color: Color, share: f32) -> Color {
    let [r, g, b, _] = channels(color).map(|c| (c * share * 255.0).round() as u32);
    Color::srgb(r << 16 | g << 8 | b)
}

/// `color-mix(in srgb, over share, under)`.
pub fn blend(under: Color, over: Color, share: f32) -> Color {
    let (under, over) = (channels(under), channels(over));
    let alpha = under[3] + (over[3] - under[3]) * share;
    let mixed: [u32; 3] = std::array::from_fn(|at| {
        let (from, to) = (under[at] * under[3], over[at] * over[3]);
        ((from + (to - from) * share) / alpha * 255.0).round() as u32
    });
    let [r, g, b] = mixed;
    Color::srgb(r << 16 | g << 8 | b).alpha(alpha)
}

/// How Chromium shows selected text: in the color of the system, but thin enough that a color under it
/// can be seen. On a light ground it is made so that it looks the same over white.
fn selection(of_the_system: Color, dark: bool) -> SelectionStyle {
    // Rune has no color of the system in a window that is not on a screen.
    let active = match (of_the_system.a < 1.0, dark) {
        (false, _) => of_the_system,
        (true, false) => Color::srgb(0xb3d7ff),
        (true, true) => Color::srgb(0x3f638b),
    };
    let inactive = Color::srgb(if dark { 0x464646 } else { 0xdcdcdc });
    let thin = |color: Color| {
        if dark {
            return color.alpha(0.8);
        }
        let parts = channels(color);
        let over_white = |share: f32| parts.map(|part| (part - (1.0 - share)) / share);
        let shares = [153.0, 170.0, 187.0, 204.0].map(|share: f32| share / 255.0);
        let fits = |share: &f32| over_white(*share)[..3].iter().all(|part| *part >= 0.0);
        let share = shares.into_iter().find(fits).unwrap_or(shares[3]);
        let [r, g, b, _] = over_white(share).map(|part| (part.max(0.0) * 255.0) as u32);
        Color::srgb(r << 16 | g << 8 | b).alpha(share)
    };
    SelectionStyle::new(thin(active)).inactive(thin(inactive), None)
}

/// The same hue with another lightness, and at most this chroma. The result may lie outside sRGB:
/// CSS lets it, and brings it back only after it is mixed with what is under it.
fn shade(color: Color, lightness: f32, chroma: f32) -> Color {
    let [_, a, b, _] = color.to_oklab();
    let scale = chroma.min(a.hypot(b)) / a.hypot(b).max(f32::EPSILON);
    Color::from_oklab_unclamped([lightness, a * scale, b * scale, 1.0])
}

/// A calendar's color from its hex text.
pub fn parse(text: &str) -> Color {
    let digits = text.trim().trim_start_matches('#');
    let whole = match digits.len() {
        3 => digits.chars().flat_map(|c| [c, c]).collect(),
        6 | 8 if digits.is_char_boundary(6) => digits[..6].to_owned(),
        _ => String::new(),
    };
    u32::from_str_radix(&whole, 16).map_or_else(|_| Color::srgb(0x8e8e93), Color::srgb)
}

impl Theme {
    pub fn new(name: ThemeName, dark: bool) -> Self {
        let pick = |light: u32, night: u32| Color::srgba(if dark { night } else { light });
        let rgb = |light: u32, night: u32| Color::srgb(if dark { night } else { light });
        let gray = |light: f32, night: f32| {
            if dark {
                Color::WHITE.alpha(night)
            } else {
                Color::srgb(0x37352f).alpha(light)
            }
        };
        let classic = Self {
            name,
            dark,
            canvas: rgb(0xffffff, 0x191919),
            card: rgb(0xffffff, 0x202020),
            side: rgb(0xf7f7f5, 0x202020),
            surface: rgb(0xffffff, 0x252525),
            field: rgb(0xf1f1ef, 0x2c2c2c),
            line: pick(0xedededff, 0xffffff12),
            line_strong: pick(0xe3e2e0ff, 0xffffff1f),
            text: gray(1.0, 0.87),
            text_2: pick(0x696865ff, 0xffffff8c),
            text_3: gray(0.45, 0.35),
            accent: gray(1.0, 0.87),
            on_accent: rgb(0xffffff, 0x191919),
            link: rgb(0x1a6fc4, 0x6ab0f3),
            now: Color::srgb(0xe5533a),
            bad: rgb(0xc33434, 0xff8181),
            good: rgb(0x1f9d63, 0x3fbf82),
            maybe: rgb(0xc58a12, 0xe0ac3a),
            hover: gray(0.06, 0.055),
            selected: gray(0.1, 0.09),
            ring: gray(0.35, 0.35),
            scrim: Color::BLACK.alpha(0.8),
            button: if dark {
                Color::WHITE.alpha(0.036)
            } else {
                Color::TRANSPARENT
            },
            input: if dark {
                Color::WHITE.alpha(0.036)
            } else {
                Color::srgb(0xe3e2e0).alpha(0.2)
            },
            knob: if dark {
                Color::WHITE.alpha(0.87)
            } else {
                Color::WHITE
            },
            danger: Color::srgb(0xeb5757).alpha(if dark { 0.2 } else { 0.1 }),
            on_danger: rgb(0xc33434, 0xff8181),
            group: rgb(0xffffff, 0x252525),
            group_line: pick(0xedededff, 0xffffff12),
            grid: rgb(0xffffff, 0x191919),
            main_inset: 0.0,
            main_radius: 0.0,
            side_line: pick(0xedededff, 0xffffff12),
            off_hours: rgb(0xf7f7f5, 0x202020).alpha(0.75),
            off_hatch: 0.03,
            sky_everywhere: false,
            logo: (gray(1.0, 0.87), gray(1.0, 0.87)),
            control: 28.0,
            control_small: 24.0,
            control_text: 12.0,
            own_field: 152.0,
            caret: None,
            selection: selection(rune::system_accent().selection(dark), dark),
            substitutions: TextSubstitutions::NONE,
            r_s: 6.0,
            r_m: 8.0,
            r_l: 10.0,
            r_xl: 14.0,
            check_radius: 4.0,
            event_radius: 4.0,
            bar: 3.0,
            bar_radius: 2.0,
            lead: 8.0,
            ink: 0.0,
            boost: 0.0,
            sans: Family::Sans,
            display: Family::Sans,
            display_weight: 500.0,
            features: ("'cv11' 1, 'ss01' 1", "'cv11' 1, 'ss01' 1, 'tnum' 1"),
            metrics: INTER,
            display_metrics: INTER,
            month_day: (12.0, 400.0),
            year_title: (13.0, 600.0),
            round_swatch: true,
            scrim_blur: 4.0,
            pace: 1.0,
            enter: (0.11, Easing::cubic(0.2, 0.8, 0.2, 1.0)),
            exit: 0.09,
            travel: (0.15, Easing::cubic(0.3, 0.7, 0.2, 1.0)),
            rise: 0.0,
            from: 0.95,
        };
        // What Daylight, Pebble and Dial share.
        let warm = |t: Self| Self {
            button: t.surface,
            input: t.field,
            knob: Color::WHITE,
            danger: t.bad,
            on_danger: rgb(0xffffff, 0x2a0d08),
            group: t.surface,
            group_line: t.line,
            side_line: t.line,
            grid: t.canvas,
            card: t.canvas,
            off_hours: t.side.alpha(0.75),
            control: 30.0,
            control_small: 26.0,
            control_text: 13.0,
            ink: 1.0,
            ..t
        };
        match name {
            ThemeName::Classic => classic,
            ThemeName::Daylight => warm(Self {
                canvas: rgb(0xfbfcfd, 0x12151c),
                side: rgb(0xf2f5f9, 0x0d1016),
                surface: rgb(0xffffff, 0x1b202b),
                field: rgb(0xf4f6f9, 0x232936),
                line: rgb(0xe2e7ee, 0x262c39),
                line_strong: rgb(0xd3dae4, 0x343c4d),
                text: rgb(0x1a2231, 0xe8ecf4),
                text_2: rgb(0x586377, 0xa1abbc),
                text_3: rgb(0x8a94a6, 0x6c7789),
                accent: rgb(0x3257d6, 0x7f9cff),
                on_accent: rgb(0xffffff, 0x0c1022),
                link: rgb(0x3257d6, 0x7f9cff),
                now: rgb(0xee5b3c, 0xff7a5c),
                bad: rgb(0xcf3f2b, 0xff7b66),
                hover: pick(0x1a22310c, 0xffffff0d),
                selected: pick(0x3257d614, 0x7f9cff24),
                ring: pick(0x3257d68c, 0x7f9cff8c),
                scrim: pick(0x1a223159, 0x00000099),
                logo: (rgb(0x1e3f9e, 0xffc98a), rgb(0x1e3f9e, 0xffc98a)),
                r_m: 9.0,
                r_l: 14.0,
                r_xl: 16.0,
                sans: Family::Named("Schibsted Grotesk"),
                display: Family::Named("Schibsted Grotesk"),
                display_weight: 650.0,
                // With digits of one width, Schibsted Grotesk sets the colon of a time far from its digits.
                features: ("", ""),
                own_field: 171.0,
                metrics: SCHIBSTED,
                display_metrics: SCHIBSTED,
                scrim_blur: 2.0,
                enter: (0.22, Easing::cubic(0.2, 0.8, 0.2, 1.0)),
                exit: 0.15,
                travel: (0.32, Easing::cubic(0.3, 0.7, 0.2, 1.0)),
                rise: 8.0,
                from: 0.97,
                event_radius: 7.0,
                boost: if dark { 0.06 } else { 0.0 },
                ..classic
            }),
            ThemeName::Pebble => Self {
                grid: rgb(0xffffff, 0x1e1a29),
                card: rgb(0xffffff, 0x1e1a29),
                main_inset: 8.0,
                // macOS draws the window's corner at 16 points. The card stands the inset inside it.
                main_radius: 8.0,
                side_line: Color::TRANSPARENT,
                sky_everywhere: true,
                off_hours: rgb(0xece8f2, 0x15121c).alpha(0.55),
                off_hatch: 0.0,
                group: rgb(0xf3f0f8, 0x2f2940),
                group_line: Color::TRANSPARENT,
                ..warm(Self {
                    canvas: rgb(0xece8f2, 0x15121c),
                    side: rgb(0xece8f2, 0x15121c),
                    surface: rgb(0xffffff, 0x272235),
                    field: rgb(0xf3f0f8, 0x2f2940),
                    line: rgb(0xe4dfee, 0x322b44),
                    line_strong: rgb(0xd6cfe4, 0x40385a),
                    text: rgb(0x221e2d, 0xefebf8),
                    text_2: rgb(0x605a70, 0xb0a8c5),
                    text_3: rgb(0x938da4, 0x7b7391),
                    accent: rgb(0x6a4bd8, 0xa58cff),
                    on_accent: rgb(0xffffff, 0x140f24),
                    link: rgb(0x6a4bd8, 0xa58cff),
                    now: rgb(0x6a4bd8, 0xa58cff),
                    bad: rgb(0xcf3f2b, 0xff7b66),
                    hover: pick(0x221e2d0b, 0xffffff0d),
                    selected: pick(0x6a4bd81a, 0xa58cff26),
                    ring: pick(0x6a4bd88c, 0xa58cff8c),
                    scrim: pick(0x221e2d59, 0x00000099),
                    logo: (rgb(0x6a4bd8, 0xa58cff), rgb(0x6a4bd8, 0xa58cff)),
                    r_s: 9.0,
                    r_m: 12.0,
                    r_l: 20.0,
                    r_xl: 24.0,
                    check_radius: 8.0,
                    sans: Family::Named("Figtree Light"),
                    display: Family::Named("Figtree Light"),
                    display_weight: 700.0,
                    features: ("", "'tnum' 1"),
                    own_field: 148.0,
                    metrics: FIGTREE,
                    display_metrics: FIGTREE,
                    scrim_blur: 6.0,
                    enter: (0.38, Easing::cubic(0.3, 1.5, 0.5, 1.0)),
                    exit: 0.18,
                    travel: (0.46, Easing::cubic(0.3, 1.25, 0.4, 1.0)),
                    rise: 12.0,
                    from: 0.9,
                    event_radius: 10.0,
                    boost: if dark { 0.18 } else { 0.08 },
                    bar: 0.0,
                    lead: 0.0,
                    ..classic
                })
            },
            ThemeName::Dial => warm(Self {
                canvas: rgb(0xfdfdfc, 0x161715),
                side: rgb(0xf5f5f2, 0x101110),
                surface: rgb(0xffffff, 0x1f201d),
                field: rgb(0xffffff, 0x1a1b18),
                line: rgb(0xd9d9d2, 0x33342f),
                line_strong: rgb(0xc4c4bb, 0x45463f),
                text: rgb(0x1b1c19, 0xecece5),
                text_2: rgb(0x5b5d55, 0xa8a99e),
                text_3: rgb(0x8f9188, 0x73746b),
                accent: rgb(0x1f5c4a, 0x73c2a3),
                on_accent: rgb(0xffffff, 0x0d1814),
                link: rgb(0x1f5c4a, 0x73c2a3),
                now: rgb(0xc8402b, 0xea6a52),
                bad: rgb(0xc8402b, 0xea6a52),
                hover: pick(0x1b1c190a, 0xffffff0b),
                selected: pick(0x1f5c4a14, 0x73c2a322),
                ring: pick(0x1f5c4a8c, 0x73c2a38c),
                scrim: pick(0x1b1c1959, 0x00000099),
                logo: (rgb(0x1f5c4a, 0x73c2a3), rgb(0x1f5c4a, 0x73c2a3)),
                r_s: 4.0,
                r_m: 5.0,
                r_l: 8.0,
                r_xl: 10.0,
                sans: Family::Named("Hanken Grotesk"),
                display: Family::Named("Newsreader 16pt 16pt"),
                display_weight: 450.0,
                features: ("", "'tnum' 1"),
                own_field: 162.0,
                metrics: HANKEN,
                display_metrics: NEWSREADER,
                month_day: (15.0, 450.0),
                year_title: (17.0, 450.0),
                round_swatch: false,
                scrim_blur: 0.0,
                enter: (0.13, Easing::cubic(0.4, 0.0, 0.2, 1.0)),
                exit: 0.09,
                travel: (0.22, Easing::cubic(0.6, 0.0, 0.2, 1.0)),
                rise: 0.0,
                from: 0.985,
                event_radius: 3.0,
                bar: 2.0,
                bar_radius: 1.0,
                lead: 7.0,
                ..classic
            }),
        }
    }

    pub const fn font(&self, size: f32, weight: f32) -> TextStyle {
        TextStyle {
            size,
            weight,
            family: self.sans,
            line_height: css(size * 1.4),
            tracking: 0.0,
            variations: "",
            features: self.features.0,
            optical_size: OpticalSize::Auto,
            italic: false,
        }
    }

    /// Text on a line of this height.
    pub const fn lined(&self, size: f32, weight: f32, line: f32) -> TextStyle {
        TextStyle {
            line_height: line,
            ..self.font(size, weight)
        }
    }

    /// Digits of one width, for numbers that stand under each other.
    pub const fn numeric(&self, style: TextStyle) -> TextStyle {
        TextStyle {
            features: self.features.1,
            ..style
        }
    }
    /// Numbers that stand under each other in every theme.
    pub const fn tabular(&self, style: TextStyle) -> TextStyle {
        TextStyle {
            features: if self.features.1.is_empty() {
                "'tnum' 1"
            } else {
                self.features.1
            },
            ..style
        }
    }

    /// The typeface of a code to type somewhere else.
    pub const fn code(&self) -> TextStyle {
        TextStyle {
            family: Family::Named("Menlo"),
            features: "",
            ..self.lined(12.0, 400.0, 16.0)
        }
    }

    /// The typeface of headings and of the days.
    pub const fn display(&self, size: f32) -> TextStyle {
        TextStyle {
            family: self.display,
            weight: self.display_weight,
            ..self.font(size, 400.0)
        }
    }

    fn metrics_of(&self, style: &TextStyle) -> (f32, f32, f32) {
        if style.family == self.sans {
            self.metrics
        } else {
            self.display_metrics
        }
    }

    /// How far letters reach over and under their line. They stand on whole pixels of a Retina screen.
    pub fn letters(&self, style: &TextStyle) -> (f32, f32) {
        let (ascent, descent, _) = self.metrics_of(style);
        (pixel(ascent * style.size), pixel(descent * style.size))
    }

    /// The style without room around its letters, and how far down in a box of `height` it starts so
    /// that its capitals stand in the middle, as `text-box: trim-both cap alphabetic` does.
    pub fn capped(&self, style: TextStyle, height: f32) -> (TextStyle, f32) {
        let cap = self.metrics_of(&style).2;
        let (ascent, descent) = self.letters(&style);
        let baseline = (height + cap * style.size) / 2.0;
        (
            TextStyle {
                line_height: ascent + descent,
                ..style
            },
            baseline - ascent,
        )
    }

    /// The shadows of something that lies over the window.
    pub fn shadows(&self) -> Vec<Shadow> {
        let pick = |light: u32, night: u32| Color::srgba(if self.dark { night } else { light });
        let shadow = |y, blur, spread, color: Color| Shadow {
            x: 0.0,
            y,
            blur,
            spread,
            color,
            inset: false,
        };
        let all = match self.name {
            ThemeName::Classic => [
                shadow(0.0, 0.0, 1.0, pick(0x0f0f0f0d, 0xffffff14)),
                shadow(3.0, 6.0, 0.0, pick(0x0f0f0f1a, 0x0000004d)),
                shadow(9.0, 24.0, 0.0, pick(0x0f0f0f33, 0x00000066)),
            ],
            ThemeName::Daylight => [
                shadow(0.0, 0.0, 1.0, pick(0x1a223112, 0xffffff14)),
                shadow(12.0, 32.0, -8.0, pick(0x1a223133, 0x000000b0)),
                shadow(2.0, 6.0, 0.0, pick(0x1a223112, 0)),
            ],
            ThemeName::Pebble => [
                shadow(24.0, 48.0, -16.0, pick(0x3a2a6e40, 0x000000b8)),
                shadow(4.0, 12.0, 0.0, pick(0x3a2a6e14, 0)),
                shadow(0.0, 0.0, 1.0, pick(0x3a2a6e0f, 0xffffff0f)),
            ],
            ThemeName::Dial => [
                shadow(0.0, 0.0, 1.0, pick(0x1b1c1926, 0xffffff1c)),
                shadow(10.0, 24.0, -10.0, pick(0x1b1c1940, 0x000000c0)),
                shadow(0.0, 0.0, 0.0, Color::TRANSPARENT),
            ],
        };
        all.into_iter()
            .filter(|shadow| shadow.color.a > 0.0)
            .collect()
    }

    /// The shadows of the calendar where it is a card.
    pub fn main_shadows(&self) -> Vec<Shadow> {
        if self.name != ThemeName::Pebble {
            return vec![];
        }
        let color = Color::srgba(if self.dark { 0x000000cc } else { 0x3a2a6e59 });
        vec![
            Shadow {
                x: 0.0,
                y: 0.0,
                blur: 0.0,
                spread: 1.0,
                color: self.line,
                inset: false,
            },
            Shadow {
                x: 0.0,
                y: 12.0,
                blur: 32.0,
                spread: -18.0,
                color,
                inset: false,
            },
        ]
    }

    const fn timed(&self, seconds: f32, easing: Easing) -> Curve {
        Curve::tween(seconds * self.pace, easing)
    }
    pub const fn enter(&self) -> Curve {
        self.timed(self.enter.0, self.enter.1)
    }
    /// How it fades in, on the way.
    pub const fn fade(&self) -> Curve {
        self.timed(self.enter.0 * 0.6, Easing::Linear)
    }
    pub const fn exit(&self) -> Curve {
        self.timed(self.exit, Easing::Linear)
    }
    /// How it goes back to where it came from, while it fades out.
    pub const fn leave(&self) -> Curve {
        self.timed(self.exit, Easing::cubic(0.42, 0.0, 1.0, 1.0))
    }
    /// How something goes to another place, in this share of the theme's time for it.
    pub const fn travel(&self, share: f32) -> Curve {
        self.timed(self.travel.0 * share, self.travel.1)
    }
    /// How long the sidebar takes to come or go.
    pub const fn panel_time(&self) -> f32 {
        self.travel.0.min(0.12) * self.pace
    }
    /// How the days and the row of whole days move, for a length that the window counts itself.
    pub const fn move_time(&self) -> (f32, Easing) {
        (self.travel.0 * self.pace, self.travel.1)
    }
    /// How the tick of a calendar grows.
    pub const fn grow(&self) -> Curve {
        self.timed(self.travel.0, self.enter.1)
    }

    /// Small date numbers need a lighter ground than the time line in some themes.
    pub fn today_fill(&self) -> Color {
        let [l, a, b, _] = self.now.to_oklab();
        Color::from_oklab([l.max(0.64), a, b, 1.0])
    }
    pub fn on_today(&self) -> Color {
        shade(self.now, 0.19, 0.04)
    }
    /// The name of the present month in the year.
    pub fn this_month(&self) -> Color {
        let [_, a, b, _] = self.now.to_oklab();
        Color::from_oklab([if self.dark { 0.8 } else { 0.5 }, a, b, 1.0])
    }
    pub fn today_wash(&self) -> Color {
        self.text.alpha(0.04 * self.text.a)
    }

    /// A calendar's color, made fit to draw with: never so light or so dark that it is lost on the ground.
    pub fn drawable(&self, color: Color) -> Color {
        let [l, a, b, alpha] = color.to_oklab();
        let (low, high) = if self.dark { (0.62, 0.9) } else { (0.5, 0.78) };
        Color::from_oklab([l.clamp(low, high), a, b, alpha])
    }

    /// The ground an event's color is mixed with, and the color of its text.
    pub fn event_ground(&self, color: Color) -> Color {
        mix(self.grid, color, self.boost)
    }
    pub fn event_ink(&self, color: Color) -> Color {
        if self.ink == 0.0 {
            self.text
        } else {
            shade(color, if self.dark { 0.87 } else { 0.36 }, 0.13)
        }
    }
}

/// The nearest place on the pixels of a Retina screen.
pub fn pixel(points: f32) -> f32 {
    (points * 2.0).round() / 2.0
}

/// Chromium counts lengths in 64ths of a pixel, two to a point on a Retina screen, and drops the rest.
pub const fn css(length: f32) -> f32 {
    (length * 128.0) as i32 as f32 / 128.0
}

/// The channels as pictures and CSS count them: Rune keeps them linear.
pub fn channels(color: Color) -> [f32; 4] {
    let [r, g, b, _] = color.alpha(1.0).premul_srgb(1.0);
    [r, g, b, color.a]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_calendar_color_is_read_and_made_fit_for_its_ground() {
        assert_eq!(parse("#fff"), Color::WHITE);
        assert_eq!(parse("url(evil)"), Color::srgb(0x8e8e93));
        let light = Theme::new(ThemeName::Classic, false);
        let dark = Theme::new(ThemeName::Classic, true);
        assert!((light.drawable(Color::WHITE).to_oklab()[0] - 0.78).abs() < 0.01);
        assert!((dark.drawable(Color::BLACK).to_oklab()[0] - 0.62).abs() < 0.01);
    }
}
