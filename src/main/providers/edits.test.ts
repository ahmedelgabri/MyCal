import { beforeAll, describe, expect, it } from 'vitest'

import type { EventFields } from '../../shared/types'
import { shiftNaive, wallClockShift } from './edits'

const timed = (start: string, end: string): EventFields => ({ title: 'x', start, end, allDay: false, busy: true })

describe('wallClockShift', () => {
  beforeAll(() => {
    process.env['TZ'] = 'Europe/Amsterdam'
  })

  it('measures a move and a resize separately', () => {
    const shift = wallClockShift(
      timed('2026-11-18T08:00:00.000Z', '2026-11-18T09:00:00.000Z'),
      timed('2026-11-18T09:00:00.000Z', '2026-11-18T10:30:00.000Z'),
    )
    expect(shift).toEqual({ start: 60 * 60_000, end: 90 * 60_000 })
  })

  it('counts a move across the daylight-saving switch as whole days', () => {
    // Saturday 9:00 CET to Monday 9:00 CEST (clocks go forward on Sunday 29 March 2026).
    const shift = wallClockShift(
      timed('2026-03-28T08:00:00.000Z', '2026-03-28T09:00:00.000Z'),
      timed('2026-03-30T07:00:00.000Z', '2026-03-30T08:00:00.000Z'),
    )
    expect(shift.start).toBe(2 * 24 * 60 * 60_000)
  })

  it('refuses to switch a series between all-day and timed', () => {
    const allDay: EventFields = { title: 'x', start: '2026-11-18', end: '2026-11-19', allDay: true, busy: true }
    expect(() => wallClockShift(allDay, timed('2026-11-18T08:00:00.000Z', '2026-11-18T09:00:00.000Z'))).toThrow(
      'all-day',
    )
  })
})

describe('shiftNaive', () => {
  it('shifts a local date-time and keeps its format', () => {
    expect(shiftNaive('2026-01-05T09:00:00.0000000', 90 * 60_000)).toBe('2026-01-05T10:30:00')
  })

  it('shifts a date by whole days', () => {
    expect(shiftNaive('2026-12-31', 24 * 60 * 60_000)).toBe('2027-01-01')
  })
})
