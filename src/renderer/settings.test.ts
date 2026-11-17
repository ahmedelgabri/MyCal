import { describe, expect, it } from 'vitest'

import { zoomedSlotHeight } from './settings'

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
