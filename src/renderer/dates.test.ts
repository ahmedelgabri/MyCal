import { describe, expect, it } from 'vitest'

import {
  daySpan,
  durationMs,
  formatEventTime,
  formatHour,
  formatTime,
  isoWeek,
  monthGrid,
  timeZoneLabel,
} from './dates'

const iso = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

describe('monthGrid', () => {
  it('starts on the Monday on or before the first of the month', () => {
    // November 2026 starts on a Sunday.
    const days = monthGrid(new Date(2026, 10, 16), 1)
      .flat()
      .map((day) => iso(day))
    expect(days[0]).toBe('2026-10-26')
    expect(days[6]).toBe('2026-11-01')
  })

  it('starts on the first itself when the month begins on a Monday', () => {
    // June 2026 starts on a Monday.
    const days = monthGrid(new Date(2026, 5, 10), 1)
      .flat()
      .map((day) => iso(day))
    expect(days[0]).toBe('2026-06-01')
  })

  it('starts on Sunday when the week starts on Sunday', () => {
    // November 2026 starts on a Sunday, so it is the first cell.
    const days = monthGrid(new Date(2026, 10, 16), 0)
      .flat()
      .map((day) => iso(day))
    expect(days[0]).toBe('2026-11-01')
  })

  it('always has six weeks of seven consecutive days', () => {
    const days = monthGrid(new Date(2026, 1, 1), 1).flat()
    expect(days).toHaveLength(42)
    // Crosses the DST change in late March without skipping or repeating a day.
    const march = monthGrid(new Date(2026, 2, 1), 1)
      .flat()
      .map((day) => iso(day))
    expect(new Set(march).size).toBe(42)
    expect(march).toContain('2026-03-29')
    expect(march).toContain('2026-03-30')
  })
})

describe('formatTime', () => {
  it('keeps the format of each kind apart: 12 or 24 hours, and the time zone', () => {
    const at = new Date('2026-11-18T14:05:00.000Z')
    expect(formatTime(at, true, 'en-US', 'UTC')).toBe('14:05')
    expect(formatTime(at, false, 'en-US', 'UTC')).toMatch(/^2:05\sPM$/u)
    expect(formatTime(at, true, 'en-US', 'Asia/Tokyo')).toBe('23:05')
    expect(formatTime(at, true, 'en-US', 'UTC')).toBe('14:05')
  })
})

describe('formatEventTime', () => {
  it('shows one date and a time range for a timed event', () => {
    const text = formatEventTime(
      { start: '2026-11-18T14:00:00.000Z', end: '2026-11-18T15:00:00.000Z', allDay: false },
      { use24Hour: false, locale: 'en-US', timeZone: 'UTC' },
    )
    expect(text).toMatch(/^Wed, Nov 18, 2:00\s–\s3:00\sPM$/u)
  })

  it('uses 24 hour time by default', () => {
    const text = formatEventTime(
      { start: '2026-11-18T09:00:00.000Z', end: '2026-11-18T15:00:00.000Z', allDay: false },
      { locale: 'en-US', timeZone: 'UTC' },
    )
    expect(text).toMatch(/^Wed, Nov 18, 09:00\s–\s15:00$/u)
  })

  it('shows a single day for a one-day all-day event', () => {
    expect(formatEventTime({ start: '2026-11-20', end: '2026-11-21', allDay: true }, { locale: 'en-US' })).toBe(
      'Fri, Nov 20',
    )
  })

  it('shows the last included day for a multi-day all-day event', () => {
    expect(formatEventTime({ start: '2026-11-20', end: '2026-11-23', allDay: true }, { locale: 'en-US' })).toMatch(
      /^Fri, Nov 20\s–\sSun, Nov 22$/u,
    )
  })
})

describe('daySpan', () => {
  it('leaves events shorter than a day in the time grid', () => {
    expect(daySpan(new Date(2026, 10, 30, 22), new Date(2026, 11, 1, 9))).toBeNull()
  })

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

describe('time zone columns', () => {
  const noonUtc = new Date('2026-11-18T12:00:00Z')

  it('writes the hour in another zone', () => {
    expect(formatHour(noonUtc, true, 'en-US', 'America/Los_Angeles')).toBe('04:00')
    expect(formatHour(noonUtc, false, 'en-US', 'America/Los_Angeles')).toBe('4 AM')
  })

  it('keeps the minutes for zones with half-hour offsets', () => {
    expect(formatHour(noonUtc, true, 'en-US', 'Asia/Kolkata')).toBe('17:30')
    expect(formatHour(noonUtc, false, 'en-US', 'Asia/Kolkata')).toMatch(/^5:30\sPM$/u)
  })

  it('names the zone briefly', () => {
    expect(timeZoneLabel('America/Los_Angeles', noonUtc, 'en-US')).toBe('PST')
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

describe('durationMs', () => {
  it('reads a CSS time in milliseconds or seconds, as the build may write either', () => {
    expect([' 90ms', '.22s', '0s', '1.5s', '120ms '].map((value) => durationMs(value))).toEqual([90, 220, 0, 1500, 120])
  })

  it('takes what is no CSS time as no time at all', () => {
    expect(['', 'auto', 'ms'].map((value) => durationMs(value))).toEqual([0, 0, 0])
  })
})
