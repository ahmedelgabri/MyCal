import { describe, expect, it } from 'vitest'

import { fitToDisplays } from './window-state'

const laptop = { x: 0, y: 25, width: 1512, height: 920 }
const monitor = { x: 1512, y: 0, width: 2560, height: 1415 }

describe('fitToDisplays', () => {
  it('keeps position and size on a connected display', () => {
    const bounds = { x: 1700, y: 100, width: 1400, height: 900 }
    expect(fitToDisplays(bounds, [laptop, monitor])).toEqual(bounds)
  })

  it('keeps only the size when the display it was on is gone', () => {
    const bounds = { x: 1700, y: 100, width: 1400, height: 900 }
    expect(fitToDisplays(bounds, [laptop])).toEqual({ width: 1400, height: 900 })
  })

  it('drops the position when only a sliver would be visible', () => {
    const bounds = { x: 1480, y: 100, width: 1200, height: 800 }
    expect(fitToDisplays(bounds, [laptop])).toEqual({ width: 1200, height: 800 })
  })
})
