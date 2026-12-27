//! The sky behind the logo at an hour of the day, and when the sun rises and sets. As `src/renderer/sky.ts`.

use std::f64::consts::PI;

use chrono::{Datelike, NaiveDate};
use rune::{Color, Pixels};

use crate::theme::channels;

pub struct Sky {
    pub top: Color,
    pub haze: Color,
    pub bottom: Color,
    pub orb: Color,
    /// Where the sun or the moon stands, as a share of the sky's width and height.
    pub orb_at: (f32, f32),
    /// The sun is above the horizon.
    pub day: bool,
    /// How clear the stars are, from 0 for none to 1.
    pub stars: f32,
    /// The sky is light enough that dark text reads on it.
    pub bright: bool,
}

/// The sky at fixed hours. The hours between are mixed from their neighbors.
const AT: [(f64, u32, u32, u32, u32); 10] = [
    (0.0, 0x060d23, 0x112142, 0x40517a, 0xfffbe3),
    (4.5, 0x0d1333, 0x222c56, 0x645b8c, 0xfffbe3),
    (6.0, 0x162958, 0x65679e, 0xfd8863, 0xffbe75),
    (6.5, 0x264784, 0x9a96b8, 0xffa66c, 0xffd3a6),
    (9.0, 0x3985cc, 0x8bccf5, 0xe3f0f8, 0xfff4c8),
    (13.0, 0x267bd0, 0x66bcf4, 0xdbecfb, 0xffffff),
    (17.0, 0x3566a3, 0x99b4d2, 0xffc16f, 0xffda94),
    (19.5, 0x131e4e, 0x6e4a86, 0xfe6d42, 0xffb07a),
    (21.0, 0x090f32, 0x222555, 0x825c86, 0xfffbe3),
    (24.0, 0x060d23, 0x112142, 0x40517a, 0xfffbe3),
];

/// When the sun rises and sets on a day, in hours. "Up" where it does not set, "Down" where it does not rise.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Sun {
    Times { rise: f64, set: f64 },
    Up,
    Down,
}

const SUNRISE: f64 = 6.0;
const SUNSET: f64 = 19.5;
pub const FIXED_SUN: Sun = Sun::Times {
    rise: SUNRISE,
    set: SUNSET,
};

/// The hour in the list above that looks like `hour` on a day with this sunrise and sunset.
fn list_hour(hour: f64, sun: Sun) -> f64 {
    match sun {
        Sun::Up => 13.0,
        Sun::Down => 0.0,
        // A clock far from the place's own can put sunset before sunrise; the fixed hours are right enough then.
        Sun::Times { rise, set } if !(rise > 0.0 && rise < set && set < 24.0) => hour,
        Sun::Times { rise, .. } if hour < rise => hour / rise * SUNRISE,
        Sun::Times { rise, set } if hour <= set => {
            SUNRISE + (hour - rise) / (set - rise) * (SUNSET - SUNRISE)
        }
        Sun::Times { set, .. } => SUNSET + (hour - set) / (24.0 - set) * (24.0 - SUNSET),
    }
}

/// The color a share of the way between two, as the screen counts them.
fn mixed(from: u32, to: u32, share: f64) -> [f64; 3] {
    [16, 8, 0].map(|shift| {
        let channel = |color: u32| f64::from(color >> shift & 0xff);
        channel(from) + (channel(to) - channel(from)) * share
    })
}

fn color([r, g, b]: [f64; 3]) -> Color {
    Color::srgb_u8(r.round() as u8, g.round() as u8, b.round() as u8)
}

pub fn at(clock_hour: f64, sun: Sun) -> Sky {
    let hour = list_hour(clock_hour, sun);
    let after = AT
        .iter()
        .position(|(at, ..)| *at >= hour)
        .unwrap_or(AT.len() - 1)
        .max(1);
    let (from, to) = (AT[after - 1], AT[after]);
    let share = (hour - from.0) / (to.0 - from.0);
    let haze = mixed(from.2, to.2, share);
    let day = (SUNRISE..=SUNSET).contains(&hour);
    // The sun crosses from left to right and is highest in the middle; the moon stays in one place.
    let across = (hour - SUNRISE) / (SUNSET - SUNRISE);
    Sky {
        top: color(mixed(from.1, to.1, share)),
        haze: color(haze),
        bottom: color(mixed(from.3, to.3, share)),
        orb: color(mixed(from.4, to.4, share)),
        orb_at: if day {
            (
                (0.1 + across * 0.8) as f32,
                (0.51 - (across * PI).sin() * 0.39) as f32,
            )
        } else {
            (0.84, 0.2)
        },
        day,
        stars: ((SUNRISE - hour).max(hour - SUNSET).max(0.0) / 1.5).min(1.0) as f32,
        bright: (haze[0] * 299.0 + haze[1] * 587.0 + haze[2] * 114.0) / 1000.0 > 150.0,
    }
}

/// Sunrise and sunset at a place, by the method the US weather service (NOAA) publishes for general
/// use; good to about a minute. `offset_minutes` is how far the clock is ahead of UTC.
pub fn sun_times(day: NaiveDate, latitude: f64, longitude: f64, offset_minutes: f64) -> Sun {
    // The sun's middle is this far under the horizon when its upper edge shows.
    let zenith = 90.833_f64.to_radians();
    let turn = 2.0 * PI / 365.0 * (f64::from(day.ordinal()) - 1.0);
    let wave = |n: f64| (n * turn).sin_cos();
    let ((sin1, cos1), (sin2, cos2), (sin3, cos3)) = (wave(1.0), wave(2.0), wave(3.0));
    let noon_shift = 229.18
        * (0.000_075 + 0.001_868 * cos1 - 0.032_077 * sin1 - 0.014_615 * cos2 - 0.040_849 * sin2);
    let tilt = 0.006_918 - 0.399_912 * cos1 + 0.070_257 * sin1 - 0.006_758 * cos2
        + 0.000_907 * sin2
        - 0.002_697 * cos3
        + 0.001_48 * sin3;
    let place = latitude.to_radians();
    let reach = zenith.cos() / (place.cos() * tilt.cos()) - place.tan() * tilt.tan();
    if reach > 1.0 {
        return Sun::Down;
    }
    if reach < -1.0 {
        return Sun::Up;
    }
    let half_day = reach.acos().to_degrees();
    let hour = |utc_minutes: f64| (utc_minutes + offset_minutes) / 60.0;
    Sun::Times {
        rise: hour(720.0 - 4.0 * (longitude + half_day) - noon_shift),
        set: hour(720.0 - 4.0 * (longitude - half_day) - noon_shift),
    }
}

/// How the picture of the sky ends.
#[derive(Clone, Copy, PartialEq)]
pub enum End {
    /// Fades out downwards, behind the sidebar.
    Down,
    /// Fades out to the right, in the corner of the top bar.
    Right,
    /// Goes on to the edge, with a soft shade at the top and the bottom for the white text on it.
    Shaded,
}

pub const HEIGHT: f32 = 132.0;
/// The sky in the corner of the top bar, while the sidebar is hidden.
pub const CORNER: f32 = 300.0;
/// Pixels for each point: every Mac that MyCal is drawn for has a Retina screen.
const SCALE: f32 = 2.0;
/// The clouds of `src/renderer/clouds.svg` as Chromium draws them: how much of a cloud is at each pixel.
static CLOUDS: std::sync::LazyLock<Vec<u8>> = std::sync::LazyLock::new(|| {
    miniz_oxide::inflate::decompress_to_vec_zlib(include_bytes!("../assets/clouds.z"))
        .unwrap_or_default()
});
const CLOUD: (usize, usize) = (920, 264);

/// A color between the stops of a gradient, each with its alpha. As CSS: with the alpha counted in.
type Rgba = [f32; 4];

fn rgba(color: Color) -> Rgba {
    channels(color)
}

fn along(stops: &[(f32, Rgba)], at: f32) -> Rgba {
    let after = stops.iter().position(|(stop, _)| *stop > at);
    match after {
        Some(0) => stops[0].1,
        None => stops[stops.len() - 1].1,
        Some(after) => {
            let ((from, a), (to, b)) = (stops[after - 1], stops[after]);
            let share = (at - from) / (to - from);
            let alpha = a[3] + (b[3] - a[3]) * share;
            if alpha <= 0.0 {
                return [0.0; 4];
            }
            let mixed = |i: usize| (a[i] * a[3] * (1.0 - share) + b[i] * b[3] * share) / alpha;
            [mixed(0), mixed(1), mixed(2), alpha]
        }
    }
}

fn lay(over: Rgba, ground: &mut [f32; 3], opacity: f32) {
    let alpha = over[3] * opacity;
    for (under, over) in ground.iter_mut().zip(over) {
        *under += (over - *under) * alpha;
    }
}

/// How much of a cloud is at a point of the sky.
fn cloud(x: f32, y: f32) -> f32 {
    let (px, row) = (
        (x * SCALE - 0.5).rem_euclid(CLOUD.0 as f32),
        (y * SCALE) as usize % CLOUD.1,
    );
    let (left, share) = (px as usize, px.fract());
    let at = |column: usize| {
        f32::from(
            CLOUDS
                .get(row * CLOUD.0 + column % CLOUD.0)
                .copied()
                .unwrap_or(0),
        )
    };
    (at(left) * (1.0 - share) + at(left + 1) * share) / 255.0
}

/// Where the stars are in each tile of 112 by 86 points: the place as a share, the size, how white.
const STARS: [(f32, f32, f32, f32); 9] = [
    (0.12, 0.18, 1.0, 1.0),
    (0.31, 0.09, 1.0, 1.0),
    (0.47, 0.30, 1.5, 1.0),
    (0.63, 0.14, 1.0, 1.0),
    (0.78, 0.36, 1.0, 0.8),
    (0.90, 0.12, 1.5, 1.0),
    (0.22, 0.40, 1.0, 0.667),
    (0.55, 0.06, 1.0, 0.667),
    (0.84, 0.42, 1.0, 1.0),
];

fn star(x: f32, y: f32) -> f32 {
    let (x, y) = (x.rem_euclid(112.0), y.rem_euclid(86.0));
    let hit = STARS
        .iter()
        .find(|(sx, sy, size, _)| (x - sx * 112.0).hypot(y - sy * 86.0) < size * 0.505);
    hit.map_or(0.0, |star| star.3)
}

/// The light around the moon: a disc of 16 points, blurred as `box-shadow` does with 16 points.
fn glow(distance: f32) -> f32 {
    const SIGMA: f32 = 8.0;
    // No ring reaches the disc from here, and that is almost all of the sky.
    if distance >= 3.0 * SIGMA + 8.0 {
        return 0.0;
    }
    // The share of a wide soft brush that falls on the disc, added up in rings around the point.
    let (mut sum, steps) = (0.0, 24);
    for ring in 0..steps {
        let r = (ring as f32 + 0.5) / steps as f32 * 3.0 * SIGMA;
        let weight = r * (-r * r / (2.0 * SIGMA * SIGMA)).exp() / (SIGMA * SIGMA)
            * (3.0 * SIGMA / steps as f32);
        // How much of the ring lies inside the disc.
        let share = if distance < 0.01 {
            f32::from(u8::from(r < 8.0))
        } else {
            let cos = (distance * distance + r * r - 64.0) / (2.0 * distance * r);
            cos.clamp(-1.0, 1.0).acos() / std::f32::consts::PI
        };
        sum += weight * share;
    }
    sum
}

pub fn picture(sky: &Sky, width: f32, height: f32, dark: bool, end: End) -> Pixels {
    let (top, haze, bottom, orb) = (
        rgba(sky.top),
        rgba(sky.haze),
        rgba(sky.bottom),
        rgba(sky.orb),
    );
    let ground = [(0.0, top), (0.3, haze), (0.54, bottom)];
    let clouds = [(0.0, haze), (0.48, orb), (0.68, top)];
    let clear = [0.0; 4];
    let sun = [(4.0, rgba(Color::srgb(0xfffce9))), (6.0, clear)];
    let halo = [(0.0, orb), (30.0, clear)];
    let shine = [(0.0, [orb[0], orb[1], orb[2], 0.7]), (1.0, clear)];
    let alpha = |a: u8| [0.0, 0.0, 0.0, f32::from(a) / 255.0];
    let shade = |a: u8| rgba(Color::srgb(0x0a0e28).alpha(f32::from(a) / 255.0));
    let shades = [
        (0.0, shade(0x38)),
        (0.28, clear),
        (0.52, clear),
        (1.0, shade(0x66)),
    ];
    let fade = match end {
        End::Right => vec![
            (0.2, alpha(255)),
            (0.36, [0.0, 0.0, 0.0, 0.8]),
            (0.54, [0.0, 0.0, 0.0, 0.5]),
            (0.72, [0.0, 0.0, 0.0, 0.22]),
            (0.88, [0.0, 0.0, 0.0, 0.06]),
            (1.0, clear),
        ],
        End::Down => vec![
            (0.29, alpha(255)),
            (0.38, alpha(0xee)),
            (0.55, alpha(0x77)),
            (0.7, alpha(0x22)),
            (0.88, clear),
        ],
        End::Shaded => vec![(0.0, alpha(255))],
    };
    let (orb_x, orb_y) = (sky.orb_at.0 * width, sky.orb_at.1 * height);
    let moon_x = orb_x.min(width - 60.0);
    let (columns, rows) = (
        (width * SCALE).round() as u32,
        (height * SCALE).round() as u32,
    );
    let mut picture = Vec::with_capacity((columns * rows * 4) as usize);
    for row in 0..rows {
        let y = (row as f32 + 0.5) / SCALE;
        let (back, cloud_color) = (along(&ground, y / height), along(&clouds, y / height));
        for column in 0..columns {
            let x = (column as f32 + 0.5) / SCALE;
            let mut color = [back[0], back[1], back[2]];
            if sky.day {
                let far = (x - orb_x).hypot(y - orb_y);
                lay(
                    along(&shine, ((x - orb_x) / 96.0).hypot((y - orb_y) / 70.0)),
                    &mut color,
                    1.0,
                );
                lay(along(&halo, far), &mut color, 1.0);
                lay(along(&sun, far), &mut color, 1.0);
            } else {
                lay([1.0; 4], &mut color, star(x, y) * sky.stars);
                let far = (x - moon_x).hypot(y - orb_y);
                let inside = ((8.0 - far) * SCALE + 0.5).clamp(0.0, 1.0);
                lay(
                    [0.804, 0.839, 1.0, 0.502],
                    &mut color,
                    glow(far) * (1.0 - inside) * sky.stars,
                );
                // The bright part is the disc without the same disc moved to the left and down.
                let shade = ((8.0 - (x - moon_x + 4.0).hypot(y - orb_y - 2.0)) * SCALE + 0.5)
                    .clamp(0.0, 1.0);
                let dim = rgba(Color::srgb(0x435577));
                let face: [f32; 3] = std::array::from_fn(|i| orb[i] + (dim[i] - orb[i]) * shade);
                lay(
                    [face[0], face[1], face[2], 1.0],
                    &mut color,
                    inside * sky.stars,
                );
            }
            let drift = (width - CLOUD.0 as f32 / SCALE) * sky.orb_at.0;
            lay(
                cloud_color,
                &mut color,
                cloud(x - drift, y) * (0.74 - 0.6 * sky.stars),
            );
            if dark {
                lay([0.0, 0.0, 0.0, 0.38], &mut color, 1.0);
            }
            if end == End::Shaded {
                lay(along(&shades, y / height), &mut color, 1.0);
            }
            let kept = along(
                &fade,
                if end == End::Right {
                    x / width
                } else {
                    y / height
                },
            )[3];
            picture.extend(color.map(|c| (c * 255.0).round() as u8));
            picture.push((kept * 255.0).round() as u8);
        }
    }
    Pixels::from_rgba(columns, rows, picture)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sun_follows_the_place_and_the_day() {
        let summer = NaiveDate::from_ymd_opt(2026, 6, 21).unwrap();
        // Amsterdam in summer time: up at 05:18, down at 22:06.
        let Sun::Times { rise, set } = sun_times(summer, 52.37, 4.9, 120.0) else {
            panic!("the sun rises there")
        };
        assert!(
            (rise - 5.3).abs() < 0.1 && (set - 22.1).abs() < 0.1,
            "{rise} {set}"
        );
        assert_eq!(sun_times(summer, 78.0, 15.0, 120.0), Sun::Up);
        assert_eq!(
            sun_times(
                NaiveDate::from_ymd_opt(2026, 12, 21).unwrap(),
                78.0,
                15.0,
                60.0
            ),
            Sun::Down
        );
    }

    #[test]
    fn the_sky_is_bright_by_day_and_has_stars_at_night() {
        let (noon, night) = (at(13.0, FIXED_SUN), at(23.5, FIXED_SUN));
        assert!(noon.day && noon.bright && noon.stars == 0.0);
        assert!(!night.day && !night.bright && night.stars == 1.0);
    }
}
