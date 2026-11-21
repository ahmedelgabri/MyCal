import { describe, expect, it } from 'vitest'

import { sunTimes, type Sun } from './sun'

const AMSTERDAM = [52.4, 4.9] as const
const TROMSO = [69.6, 18.9] as const

/** Sunrise and sunset to a tenth of an hour. */
const hours = (sun: Sun): number[] =>
  typeof sun === 'string' ? [] : [sun.rise, sun.set].map((hour) => Math.round(hour * 10) / 10)

describe('sunrise and sunset', () => {
  it('finds a long day in June and a short one in December, on the clock of the place', () => {
    // Summer time, two hours ahead of UTC: about 05:18 and 22:06.
    const june = sunTimes(new Date(2026, 5, 21), ...AMSTERDAM, 120)
    expect(hours(june)).toEqual([5.3, 22.1])
    // Winter time, one hour ahead: about 08:48 and 16:29.
    const december = sunTimes(new Date(2026, 11, 21), ...AMSTERDAM, 60)
    expect(hours(december)).toEqual([8.8, 16.5])
  })

  it('says so where the sun does not set, or does not rise', () => {
    expect(sunTimes(new Date(2026, 5, 21), ...TROMSO, 120)).toBe('up')
    expect(sunTimes(new Date(2026, 11, 21), ...TROMSO, 60)).toBe('down')
  })
})
