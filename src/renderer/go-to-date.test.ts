import { describe, expect, it } from 'vitest'

import { parseDate } from './go-to-date'

// Wednesday, November 18, 2026.
const now = new Date(2026, 10, 18, 15)
const read = (text: string, dayFirst = true): string | null => {
  const date = parseDate(text, now, dayFirst)
  return date && `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

describe('parseDate', () => {
  it('reads words for days near today', () => {
    expect(read('today')).toBe('2026-11-18')
    expect(read('Tomorrow')).toBe('2026-11-19')
    expect(read('yesterday')).toBe('2026-11-17')
    expect(read('wed')).toBe('2026-11-18')
    expect(read('friday')).toBe('2026-11-20')
    expect(read('monday')).toBe('2026-11-23')
    expect(read('next friday')).toBe('2026-11-27')
  })

  it('reads a day and a month in either order, and takes the next time the date comes', () => {
    expect(read('18 nov')).toBe('2026-11-18')
    expect(read('nov 19')).toBe('2026-11-19')
    expect(read('3 March')).toBe('2027-3-3')
    expect(read('march 3, 2026')).toBe('2026-3-3')
    expect(read('december')).toBe('2026-12-1')
    expect(read('sept 2027')).toBe('2027-9-1')
  })

  it('reads numbers in the order the Mac writes dates', () => {
    expect(read('2027-02-10')).toBe('2027-2-10')
    expect(read('5/12')).toBe('2026-12-5')
    expect(read('5/12', false)).toBe('2027-5-12')
    expect(read('5.12.2028')).toBe('2028-12-5')
  })

  it('reads a year and an ISO week', () => {
    expect(read('2028')).toBe('2028-1-1')
    expect(read('w47')).toBe('2026-11-16')
    expect(read('week 1 2027')).toBe('2027-1-4')
  })

  it('gives nothing for what is no date', () => {
    for (const text of ['', 'week', 'new event', '31 feb', '2026-13-01', 'nov 18 19', 'week 60', 'mo']) {
      expect(read(text)).toBeNull()
    }
  })
})
