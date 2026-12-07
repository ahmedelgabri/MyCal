import { describe, expect, it } from 'vitest'

import { daySpan, formatEventTime, isoWeek, monthGrid } from './dates'

const iso = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

describe('monthGrid', () => {
  it('always has six weeks of seven consecutive days', () => {
    const days = monthGrid(new Date(2026, 1, 1), 1).flat()
    expect(days).toHaveLength(42)
    // Crosses the DST change in late March without skipping or repeating a day.
    const march = monthGrid(new Date(2026, 2, 1), 1)
      .flat()
      .map(iso)
    expect(new Set(march).size).toBe(42)
    expect(march).toContain('2026-03-29')
    expect(march).toContain('2026-03-30')
  })
})

describe('formatEventTime', () => {
  it('shows the last included day for a multi-day all-day event', () => {
    expect(formatEventTime({ start: '2026-11-20', end: '2026-11-23', allDay: true }, { locale: 'en-US' })).toMatch(
      /^Fri, Nov 20\s–\sSun, Nov 22$/u,
    )
  })
})

describe('daySpan', () => {
  it('covers every day a multi-day timed event touches', () => {
    // On-call from Monday 11:00 to the next Monday 11:00 touches eight days.
    expect(daySpan(new Date(2026, 10, 30, 11), new Date(2026, 11, 7, 11))).toEqual({
      start: '2026-11-30',
      end: '2026-12-08',
    })
  })

  it('does not add a day for an event that ends at midnight', () => {
    expect(daySpan(new Date(2026, 10, 30), new Date(2026, 11, 2))).toEqual({ start: '2026-11-30', end: '2026-12-02' })
  })
})

describe('isoWeek', () => {
  it('numbers weeks from the one with the first Thursday', () => {
    expect(isoWeek(new Date(2026, 10, 17))).toBe(47)
    // January 1, 2027 is a Friday, so it still belongs to week 53 of 2026.
    expect(isoWeek(new Date(2027, 0, 1))).toBe(53)
    expect(isoWeek(new Date(2027, 0, 4))).toBe(1)
    // December 29, 2025 is a Monday in week 1 of 2026.
    expect(isoWeek(new Date(2025, 11, 29))).toBe(1)
  })
})
