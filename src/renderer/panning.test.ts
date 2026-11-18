import { describe, expect, it } from 'vitest'

import { columnAt, columnDates, columnOf, monthOfRows, nearEdge, startOfWeek, yearInView } from './panning'

const day = (date: number): Date => new Date(2026, 10, date)

describe('columnDates', () => {
  it('leaves out weekends when they are hidden', () => {
    expect(columnDates(day(20), day(24), false)).toEqual([day(20), day(23)])
  })
})

describe('columnOf', () => {
  const columns = columnDates(day(16), day(30), false)

  it('gives the next Monday for a hidden weekend day', () => {
    expect(columns[columnOf(columns, day(21))]).toEqual(day(23))
  })

  it('gives the last column for a day past the range', () => {
    expect(columnOf(columns, new Date(2027, 0, 1))).toBe(columns.length - 1)
  })
})

describe('columnAt', () => {
  it('rounds to the nearest column', () => {
    expect(columnAt(149, 100, 35, 7)).toBe(1)
    expect(columnAt(151, 100, 35, 7)).toBe(2)
  })

  it('stops where a full window still fits', () => {
    expect(columnAt(9999, 100, 35, 7)).toBe(28)
    expect(columnAt(-20, 100, 35, 7)).toBe(0)
  })
})

describe('nearEdge', () => {
  it('is false around the middle of the drawn range and true near both ends', () => {
    expect(nearEdge(42, 91, 7)).toBe(false)
    expect(nearEdge(13, 91, 7)).toBe(true)
    expect(nearEdge(71, 91, 7)).toBe(true)
  })

  it('keeps a margin in the day view, where one column fills the window', () => {
    expect(nearEdge(14, 29, 1)).toBe(false)
    expect(nearEdge(3, 29, 1)).toBe(true)
    expect(nearEdge(25, 29, 1)).toBe(true)
  })
})

describe('startOfWeek', () => {
  it('follows the week start setting', () => {
    expect(startOfWeek(day(18), 1)).toEqual(day(16))
    expect(startOfWeek(day(18), 0)).toEqual(day(15))
    expect(startOfWeek(day(15), 1)).toEqual(day(9))
  })
})

describe('monthOfRows', () => {
  it('names the month that most of the six rows belong to', () => {
    // Rows from Monday, October 26: one October week, then all of November.
    expect(monthOfRows(new Date(2026, 9, 26))).toEqual(new Date(2026, 10, 1))
    expect(monthOfRows(new Date(2026, 10, 9))).toEqual(new Date(2026, 10, 1))
    expect(monthOfRows(new Date(2026, 10, 16))).toEqual(new Date(2026, 11, 1))
  })
})

describe('year view', () => {
  it('knows the year view by the length of the range it is asked for', () => {
    expect(yearInView(new Date(2024, 11, 30), new Date(2028, 0, 3))).toBe(2026)
    expect(yearInView(new Date(2026, 9, 5), new Date(2027, 0, 4))).toBeUndefined()
  })
})
