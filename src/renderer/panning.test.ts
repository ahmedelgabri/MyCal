import { describe, expect, it } from 'vitest'

import {
  columnAt,
  columnDates,
  columnOf,
  monthOfRows,
  nearEdge,
  netDirection,
  startOfWeek,
  weekSnap,
  weekStarts,
  yearInView,
} from './panning'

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

describe('netDirection', () => {
  it('follows the pan overall, not a last tiny step the other way', () => {
    expect(netDirection(100, 700, -1)).toBe(1)
    expect(netDirection(700, 100, 1)).toBe(-1)
  })

  it('takes the last step when the pan ended where it began', () => {
    expect(netDirection(400, 400, -1)).toBe(-1)
    expect(netDirection(400, 400, 1)).toBe(1)
  })
})

describe('weekStarts', () => {
  it('marks the Monday of each week drawn', () => {
    expect(weekStarts(columnDates(day(16), new Date(2026, 11, 7), true), 1)).toEqual([0, 7, 14])
  })

  it('marks the first weekday of a week whose weekend is hidden', () => {
    const weekdays = columnDates(day(20), day(27), false)
    expect(weekStarts(weekdays, 1)).toEqual([1])
    expect(weekStarts(weekdays, 0)).toEqual([1])
  })

  it('leaves out a week the drawn range starts in the middle of', () => {
    expect(weekStarts(columnDates(day(18), day(25), true), 1)).toEqual([5])
  })
})

describe('weekSnap', () => {
  const weeks = columnDates(day(16), new Date(2026, 11, 7), true)

  it('goes on to the next start when the flick does not reach one', () => {
    expect(weekSnap(weeks, 2, 2, 1, 1)).toBe(7)
    expect(weekSnap(weeks, 9, 9, 1, 1)).toBe(14)
    expect(weekSnap(weeks, 0, 6, 1, 1)).toBe(7)
  })

  it('snaps back to the start of the week a flick lands just after', () => {
    expect(weekSnap(weeks, 0, 8, 1, 1)).toBe(7)
    expect(weekSnap(weeks, 0, 15, 1, 1)).toBe(14)
  })

  it('stays when the flick ends on a start of a week', () => {
    expect(weekSnap(weeks, 0, 7, 1, 1)).toBe(7)
    expect(weekSnap(weeks, 0, 14, 1, 1)).toBe(14)
  })

  it('goes back to the previous start when the flick does not reach one', () => {
    expect(weekSnap(weeks, 14, 14, -1, 1)).toBe(7)
    expect(weekSnap(weeks, 9, 9, -1, 1)).toBe(7)
  })

  it('snaps forward to the start of the week a backward flick lands just before', () => {
    expect(weekSnap(weeks, 14, 6, -1, 1)).toBe(7)
    expect(weekSnap(weeks, 20, 13, -1, 1)).toBe(14)
  })

  it('takes the nearest start when the flick has no direction', () => {
    expect(weekSnap(weeks, 10, 10, 0, 1)).toBe(7)
  })

  it('keeps a day when no start of a week is left in that direction', () => {
    expect(weekSnap(weeks, 20, 20, 1, 1)).toBe(20)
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
