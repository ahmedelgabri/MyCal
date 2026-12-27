import { describe, expect, it, vi } from 'vitest'

import { columnOf, dateOf, dayAt, dayOf, dayText, timeAt, weekOf } from './days'

vi.hoisted(() => {
  process.env['TZ'] = 'Europe/Amsterdam'
})

const FRIDAY = dayOf(new Date(2026, 11, 25))

describe('days', () => {
  it('counts a day for each date, also over a clock change', () => {
    // The clocks change on 28 March 2027.
    const before = dayOf(new Date(2027, 2, 27))
    expect([0, 1, 2].map((more) => dayText(before + more))).toEqual(['2027-03-27', '2027-03-28', '2027-03-29'])
    expect(dateOf(before + 2)).toEqual(new Date(2027, 2, 29))
    expect(timeAt(before + 1, 9 * 60)).toEqual(new Date(2027, 2, 28, 9))
  })

  it('finds the first day of a week for each first weekday', () => {
    expect(dayText(weekOf(FRIDAY, 1))).toBe('2026-12-21')
    expect(dayText(weekOf(FRIDAY, 0))).toBe('2026-12-20')
    expect(dayText(weekOf(FRIDAY, 6))).toBe('2026-12-19')
    // Before 1970 the count is negative.
    expect(dayText(weekOf(dayOf(new Date(1969, 11, 31)), 1))).toBe('1969-12-29')
  })

  it('leaves out the weekends when they are hidden, and goes on with Monday', () => {
    const friday = columnOf(FRIDAY, false)
    expect([1, 2, 3].map((more) => columnOf(FRIDAY + more, false) - friday)).toEqual([1, 1, 1])
    expect(dayText(dayAt(friday + 1, false))).toBe('2026-12-28')
  })
})
