import { describe, expect, it } from 'vitest'

import { durationMs } from './dom-effects'

describe('durationMs', () => {
  it('reads a CSS time in milliseconds or seconds, as the build may write either', () => {
    expect([' 90ms', '.22s', '0s', '1.5s', '120ms '].map((value) => durationMs(value))).toEqual([90, 220, 0, 1500, 120])
  })

  it('takes what is no CSS time as no time at all', () => {
    expect(['', 'auto', 'ms'].map((value) => durationMs(value))).toEqual([0, 0, 0])
  })
})
