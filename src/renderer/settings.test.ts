import { describe, expect, it } from 'vitest'

import { DEFAULT_SETTINGS, storedSettings } from './settings'

describe('storedSettings', () => {
  it('keeps each stored setting MyCal can use, and gives the others their default', () => {
    const stored = {
      theme: 'pebble',
      slotHeight: 'tall',
      zoneColumns: [{ zone: 'Asia/Tokyo' }],
      sunPlace: { latitude: 52.4, longitude: 4.9 },
      shortcuts: { today: 'Cmd+T', nothing: 'X' },
      removedLongAgo: true,
    }
    expect(storedSettings(stored)).toEqual({
      ...DEFAULT_SETTINGS,
      theme: 'pebble',
      sunPlace: { latitude: 52.4, longitude: 4.9 },
      shortcuts: { today: 'Cmd+T' },
    })
    expect(storedSettings('not settings')).toEqual(DEFAULT_SETTINGS)
  })
})
