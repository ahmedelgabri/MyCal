import { describe, expect, it } from 'vitest'

import { DEFAULT_SETTINGS, storedSettings, zoomedSlotHeight } from './settings'

describe('zoomedSlotHeight', () => {
  it('steps through the zoom levels and stops at either end', () => {
    expect(zoomedSlotHeight(24, 1)).toBe(32)
    expect(zoomedSlotHeight(24, -1)).toBe(18)
    expect(zoomedSlotHeight(52, 1)).toBe(52)
    expect(zoomedSlotHeight(14, -1)).toBe(14)
  })

  it('goes back to the default for Actual Size', () => {
    expect(zoomedSlotHeight(40, 0)).toBe(24)
  })
})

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
