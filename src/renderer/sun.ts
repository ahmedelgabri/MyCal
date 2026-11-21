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
