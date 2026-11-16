import { describe, expect, it } from 'vitest'

import { formatEventTime, monthGrid } from './dates'

const iso = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

describe('monthGrid', () => {
  it('starts on the Monday on or before the first of the month', () => {
    // November 2026 starts on a Sunday.
    const days = monthGrid(new Date(2026, 10, 16))
      .flat()
      .map((day) => iso(day))
    expect(days[0]).toBe('2026-10-26')
    expect(days[6]).toBe('2026-11-01')
  })

  it('starts on the first itself when the month begins on a Monday', () => {
    // June 2026 starts on a Monday.
    const days = monthGrid(new Date(2026, 5, 10))
      .flat()
      .map((day) => iso(day))
    expect(days[0]).toBe('2026-06-01')
  })

  it('always has six weeks of seven consecutive days', () => {
    const days = monthGrid(new Date(2026, 1, 1)).flat()
    expect(days).toHaveLength(42)
    // Crosses the DST change in late March without skipping or repeating a day.
    const march = monthGrid(new Date(2026, 2, 1))
      .flat()
      .map((day) => iso(day))
    expect(new Set(march).size).toBe(42)
    expect(march).toContain('2026-03-29')
    expect(march).toContain('2026-03-30')
  })
})

describe('formatEventTime', () => {
  it('shows one date and a time range for a timed event', () => {
    const text = formatEventTime(
      { start: '2026-11-18T14:00:00.000Z', end: '2026-11-18T15:00:00.000Z', allDay: false },
      'en-US',
      'UTC',
    )
    expect(text).toMatch(/^Wed, Nov 18, 2:00\s–\s3:00\sPM$/u)
  })

  it('shows a single day for a one-day all-day event', () => {
    expect(formatEventTime({ start: '2026-11-20', end: '2026-11-21', allDay: true }, 'en-US')).toBe('Fri, Nov 20')
  })

  it('shows the last included day for a multi-day all-day event', () => {
    expect(formatEventTime({ start: '2026-11-20', end: '2026-11-23', allDay: true }, 'en-US')).toMatch(
      /^Fri, Nov 20\s–\sSun, Nov 22$/u,
    )
  })
})
