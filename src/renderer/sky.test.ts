import { describe, expect, it } from 'vitest'

import { skyAt } from './sky'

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

  it('is the same at midnight from either side', () => {
    expect(skyAt(24).top).toBe(skyAt(0).top)
  })
})
