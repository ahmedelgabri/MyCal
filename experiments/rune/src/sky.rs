//! The sky behind the logo at an hour of the day, and when the sun rises and sets. As `src/renderer/sky.ts`.

use std::f64::consts::PI;

use chrono::{Datelike, NaiveDate};
use rune::Color;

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
pub const FIXED_SUN: Sun = Sun::Times { rise: SUNRISE, set: SUNSET };

/// The hour in the list above that looks like `hour` on a day with this sunrise and sunset.
fn list_hour(hour: f64, sun: Sun) -> f64 {
    match sun {
        Sun::Up => 13.0,
        Sun::Down => 0.0,
        // A clock far from the place's own can put sunset before sunrise; the fixed hours are right enough then.
        Sun::Times { rise, set } if !(rise > 0.0 && rise < set && set < 24.0) => hour,
        Sun::Times { rise, .. } if hour < rise => hour / rise * SUNRISE,
        Sun::Times { rise, set } if hour <= set => SUNRISE + (hour - rise) / (set - rise) * (SUNSET - SUNRISE),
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
    let after = AT.iter().position(|(at, ..)| *at >= hour).unwrap_or(AT.len() - 1).max(1);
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
        orb_at: if day { ((0.1 + across * 0.8) as f32, (0.51 - (across * PI).sin() * 0.39) as f32) } else { (0.84, 0.2) },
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
    let noon_shift = 229.18 * (0.000_075 + 0.001_868 * cos1 - 0.032_077 * sin1 - 0.014_615 * cos2 - 0.040_849 * sin2);
    let tilt = 0.006_918 - 0.399_912 * cos1 + 0.070_257 * sin1 - 0.006_758 * cos2 + 0.000_907 * sin2 - 0.002_697 * cos3 + 0.001_48 * sin3;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sun_follows_the_place_and_the_day() {
        let summer = NaiveDate::from_ymd_opt(2026, 6, 21).unwrap();
        // Amsterdam in summer time: up at 05:18, down at 22:06.
        let Sun::Times { rise, set } = sun_times(summer, 52.37, 4.9, 120.0) else { panic!("the sun rises there") };
        assert!((rise - 5.3).abs() < 0.1 && (set - 22.1).abs() < 0.1, "{rise} {set}");
        assert_eq!(sun_times(summer, 78.0, 15.0, 120.0), Sun::Up);
        assert_eq!(sun_times(NaiveDate::from_ymd_opt(2026, 12, 21).unwrap(), 78.0, 15.0, 60.0), Sun::Down);
    }

    #[test]
    fn the_sky_is_bright_by_day_and_has_stars_at_night() {
        let (noon, night) = (at(13.0, FIXED_SUN), at(23.5, FIXED_SUN));
        assert!(noon.day && noon.bright && noon.stars == 0.0);
        assert!(!night.day && !night.bright && night.stars == 1.0);
    }
}
