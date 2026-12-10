import { describe, expect, it } from 'vitest'

import { addDays, columnDates, MONTH_ROWS, nearEdge, nearRowEdge, panBuffer, stepDate } from './panning'

describe('stepDate', () => {
  it('moves by calendar days when weekends are shown', () => {
    const monday = new Date(2026, 10, 16)
    expect(stepDate(monday, 7, true)).toEqual(new Date(2026, 10, 23))
    expect(stepDate(monday, -7, true)).toEqual(new Date(2026, 10, 9))
    expect(stepDate(monday, 0, true)).toEqual(monday)
  })

  it('skips Saturday and Sunday when weekends are hidden', () => {
    const monday = new Date(2026, 10, 16)
    const friday = new Date(2026, 10, 20)
    expect(stepDate(monday, 5, false)).toEqual(new Date(2026, 10, 23))
    expect(stepDate(monday, -5, false)).toEqual(new Date(2026, 10, 9))
    expect(stepDate(friday, 1, false)).toEqual(new Date(2026, 10, 23))
    expect(stepDate(monday, -1, false)).toEqual(new Date(2026, 10, 13))
  })
})

describe('panBuffer and edge checks', () => {
  it('stays compact on initial mount and expands enough for a full-page slide even without weekends', () => {
    expect(panBuffer('timeGridWeek', false)).toBe(4)
    expect(panBuffer('timeGridWeek', true)).toBeGreaterThanOrEqual(7)
    // Worst-case 6-day view without weekends: a Monday focus must still have 6 weekday columns drawn to its left.
    const monday = new Date(2026, 10, 23)
    const leftWeekdays = columnDates(addDays(monday, -panBuffer('timeGridDays', true)), monday, false)
    expect(leftWeekdays.length).toBeGreaterThanOrEqual(6)
    expect(nearEdge(10, 27, 7)).toBe(false)
    expect(nearEdge(4, 27, 7)).toBe(true)
    expect(nearRowEdge(MONTH_ROWS.buffer, MONTH_ROWS.visible + 2 * MONTH_ROWS.buffer)).toBe(false)
    expect(nearRowEdge(0, MONTH_ROWS.visible + 2 * MONTH_ROWS.buffer)).toBe(true)
  })
})
