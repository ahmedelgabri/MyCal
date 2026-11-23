/** What the sky behind the logo looks like at an hour of the day. */
export interface Sky {
  /** The sky's color at its top and near the horizon, and the color of the sun or the moon. */
  top: string
  bottom: string
  orb: string
  /** Where the sun or the moon stands, in percent of the sky's width and height. */
  orbX: number
  orbY: number
  /** By day: the sun, a wide soft glow. At night: the moon, small with a crisp edge. */
  day: boolean
  /** How clear the stars are, from 0 for none to 1. */
  stars: number
  /** The sky is light enough that dark text reads on it. */
  bright: boolean
}

/** The sky at an hour: top, horizon and orb. */
type Hour = [hour: number, top: string, bottom: string, orb: string]

const MIDNIGHT: Hour = [0, '#0a0e2c', '#1c1a4d', '#cdd6ff']

/** The sky at fixed hours. The hours between are mixed from their neighbors. */
const AT: Hour[] = [
  MIDNIGHT,
  [4.5, '#11143a', '#3a2a6a', '#cdd6ff'],
  [6.5, '#3d4d9e', '#f3a27e', '#ffd3a6'],
  [9, '#7db4ec', '#dcedfb', '#fff4c8'],
  [13, '#5ea8ee', '#d2e8fb', '#ffffff'],
  [17, '#6e9cd9', '#f8cf9c', '#ffc377'],
  [19, '#3b3b88', '#ee8a6b', '#ffb07a'],
  [21, '#141949', '#3b2b68', '#cdd6ff'],
  [24, '#0a0e2c', '#1c1a4d', '#cdd6ff'],
]

const SUNRISE = 6
const SUNSET = 19.5
const BRIGHT_FROM = 150
const NOON = 13
const FIXED_SUN: Sun = { rise: SUNRISE, set: SUNSET }

/**
 * The hour in the list above that looks like `hour` on a day with this sunrise and sunset: the real
 * morning, day and night are each stretched onto the list's own.
 */
function listHour(hour: number, sun: Sun): number {
  // No sunset: the sky of midday. No sunrise: the sky of midnight.
  if (sun === 'up') return NOON
  if (sun === 'down') return 0
  const { rise, set } = sun
  // A clock far from the place's own can put sunset before sunrise; the fixed hours are right enough then.
  if (!(rise > 0 && rise < set && set < 24)) return hour
  if (hour < rise) return (hour / rise) * SUNRISE
  if (hour <= set) return SUNRISE + ((hour - rise) / (set - rise)) * (SUNSET - SUNRISE)
  return SUNSET + ((hour - set) / (24 - set)) * (24 - SUNSET)
}

const channels = (hex: string): number[] => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))

const mixed = (from: string, to: string, share: number): number[] => {
  const end = channels(to)
  return channels(from).map((value, i) => Math.round(value + ((end[i] ?? value) - value) * share))
}

const rgb = (values: number[]): string => `rgb(${values.join(' ')})`

/**
 * The sky at an hour of the day, from 0 to 24 with minutes as a fraction. Without `sun` the hours are
 * fixed: the sun rises at 6 and sets at 19:30 on every day of the year, wherever the Mac is. With it, the
 * sky follows the real sunrise and sunset.
 */
export function skyAt(clockHour: number, sun: Sun = FIXED_SUN): Sky {
  const hour = listHour(clockHour, sun)
  const after = Math.max(
    1,
    AT.findIndex(([at]) => at >= hour),
  )
  const [h0, top0, bottom0, orb0] = AT[after - 1] ?? MIDNIGHT
  const [h1, top1, bottom1, orb1] = AT[after] ?? MIDNIGHT
  const share = (hour - h0) / (h1 - h0 || 1)
  const top = mixed(top0, top1, share)
  const day = hour >= SUNRISE && hour <= SUNSET
  // The sun crosses from left to right and is highest in the middle; the moon stays in one place.
  const across = day ? (hour - SUNRISE) / (SUNSET - SUNRISE) : 0.78
  const [r = 0, g = 0, b = 0] = top
  return {
    top: rgb(top),
    bottom: rgb(mixed(bottom0, bottom1, share)),
    orb: rgb(mixed(orb0, orb1, share)),
    orbX: 8 + across * 84,
    orbY: day ? 62 - Math.sin(across * Math.PI) * 44 : 26,
    day,
    stars: Math.max(0, Math.min(1, hour < 12 ? (6.5 - hour) / 1.5 : (hour - 19) / 1.5)),
    bright: (r * 299 + g * 587 + b * 114) / 1000 > BRIGHT_FROM,
  }
}

/**
 * When the sun rises and sets on a day: hours of the day, with minutes as a fraction. "up" where the sun
 * does not set that day, "down" where it does not rise, as north of the polar circle.
 */
export type Sun = { rise: number; set: number } | 'up' | 'down'

const RADIANS = Math.PI / 180
/** The sun's middle is this far under the horizon when its upper edge shows, with the air's bending of light. */
const ZENITH = 90.833 * RADIANS
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Sunrise and sunset at a place, by the method the US weather service (NOAA) publishes for general use;
 * good to about a minute, which the sky does not need. `offsetMinutes` is how far the clock is ahead
 * of UTC: the Mac's own on that day, unless given.
 */
export function sunTimes(
  date: Date,
  latitude: number,
  longitude: number,
  offsetMinutes = -date.getTimezoneOffset(),
): Sun {
  const dayOfYear = Math.floor(
    (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(date.getFullYear(), 0, 0)) / DAY_MS,
  )
  const turn = ((2 * Math.PI) / 365) * (dayOfYear - 1)
  // How far the sun's noon is from the clock's noon, in minutes, and how far the sun stands from the equator.
  const noonShift =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(turn) -
      0.032077 * Math.sin(turn) -
      0.014615 * Math.cos(2 * turn) -
      0.040849 * Math.sin(2 * turn))
  const tilt =
    0.006918 -
    0.399912 * Math.cos(turn) +
    0.070257 * Math.sin(turn) -
    0.006758 * Math.cos(2 * turn) +
    0.000907 * Math.sin(2 * turn) -
    0.002697 * Math.cos(3 * turn) +
    0.00148 * Math.sin(3 * turn)
  const place = latitude * RADIANS
  const reach = Math.cos(ZENITH) / (Math.cos(place) * Math.cos(tilt)) - Math.tan(place) * Math.tan(tilt)
  if (reach > 1) return 'down'
  if (reach < -1) return 'up'
  const halfDay = Math.acos(reach) / RADIANS
  const hourOf = (utcMinutes: number): number => (utcMinutes + offsetMinutes) / 60
  return {
    rise: hourOf(720 - 4 * (longitude + halfDay) - noonShift),
    set: hourOf(720 - 4 * (longitude - halfDay) - noonShift),
  }
}
