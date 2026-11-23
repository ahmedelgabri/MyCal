import { describe, expect, it } from 'vitest'

import { skyAt, sunTimes, type Sun } from './sky'

describe('the sky behind the logo', () => {
  it('has a sun that crosses from left to right and is highest at midday', () => {
    const morning = skyAt(8)
    const midday = skyAt(12.75)
    const evening = skyAt(18)
    expect(morning.orbX).toBeLessThan(midday.orbX)
    expect(midday.orbX).toBeLessThan(evening.orbX)
    expect(midday.orbY).toBeLessThan(morning.orbY)
    expect(midday.orbY).toBeLessThan(evening.orbY)
  })

  it('is bright by day, and dark with stars and a moon at night', () => {
    expect(skyAt(13)).toMatchObject({ day: true, stars: 0, bright: true })
    expect(skyAt(23)).toMatchObject({ day: false, stars: 1, bright: false })
  })

  it('mixes the colors of the hours around it', () => {
    expect(skyAt(9).top).toBe('rgb(125 180 236)')
    // Halfway from 9 to 13.
    expect(skyAt(11).top).toBe('rgb(110 174 237)')
  })

  it('follows the real sunrise and sunset when it knows them', () => {
    // A winter day: at 7 it is still night, and at 17:30 already. By the fixed hours both are day.
    const winter = { rise: 8.8, set: 16.5 }
    expect(skyAt(7, winter).day).toBe(false)
    expect(skyAt(17.5, winter).day).toBe(false)
    expect(skyAt(12, winter)).toMatchObject({ day: true, bright: true })
    // Where the sun does not set it is day at midnight, and night at noon where it does not rise.
    expect(skyAt(0, 'up').day).toBe(true)
    expect(skyAt(12, 'down')).toMatchObject({ day: false, stars: 1 })
  })

  it('is the same at midnight from either side', () => {
    expect(skyAt(24).top).toBe(skyAt(0).top)
  })
})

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
