import { describe, expect, it } from 'vitest'

import { skyAt, sunTimes, type Sun } from './sky'

const AMSTERDAM = [52.4, 4.9] as const

/** Sunrise and sunset to a tenth of an hour. */
const hours = (sun: Sun): number[] =>
  typeof sun === 'string' ? [] : [sun.rise, sun.set].map((hour) => Math.round(hour * 10) / 10)

describe('sky at twilight', () => {
  it('fades the stars before local sunrise and brings them back after sunset', () => {
    const sun = { rise: 8, set: 16 }
    const stars = (hour: number): number => skyAt(hour, sun).stars
    expect(stars(7)).toBeGreaterThan(0)
    expect(stars(7)).toBeLessThan(stars(0))
    expect(stars(8)).toBe(0)
    expect(stars(16)).toBe(0)
    expect(stars(17)).toBeGreaterThan(0)
    expect(stars(17)).toBeLessThan(stars(23))
  })

  it('uses dark lettering over the bright afternoon haze and light lettering at dusk', () => {
    expect(skyAt(17).bright).toBe(true)
    expect(skyAt(19.5).bright).toBe(false)
  })

  it('keeps the stars out of the midnight sun and visible through polar night', () => {
    expect(skyAt(0, 'up').stars).toBe(0)
    expect(skyAt(12, 'down').stars).toBe(1)
  })
})

describe('sunrise and sunset', () => {
  it('finds a long day in June and a short one in December, on the clock of the place', () => {
    // Summer time, two hours ahead of UTC: about 05:18 and 22:06.
    const june = sunTimes(new Date(2026, 5, 21), ...AMSTERDAM, 120)
    expect(hours(june)).toEqual([5.3, 22.1])
    // Winter time, one hour ahead: about 08:48 and 16:29.
    const december = sunTimes(new Date(2026, 11, 21), ...AMSTERDAM, 60)
    expect(hours(december)).toEqual([8.8, 16.5])
  })
})
