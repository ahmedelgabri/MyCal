import { describe, expect, it } from 'vitest'

import { initialWindowState } from './window-state'

const displays = [{ x: 0, y: 0, width: 2560, height: 1440 }]
const bounds = { x: 120, y: 80, width: 960, height: 720 }

describe('initialWindowState', () => {
  it('reopens a resized window at its last size and position without maximizing it', () => {
    const saved = { bounds, maximized: false }
    expect(initialWindowState(saved, displays)).toEqual(saved)
  })

  it('opens maximized on first launch and after closing a maximized window', () => {
    expect(initialWindowState(undefined, displays).maximized).toBe(true)
    const saved = { bounds, maximized: true }
    expect(initialWindowState(saved, displays)).toEqual(saved)
  })
})
