import { describe, expect, it } from 'vitest'
import { monthGrid } from './dates'

const iso = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

describe('monthGrid', () => {
  it('starts on the Monday on or before the first of the month', () => {
    // November 2026 starts on a Sunday.
    const grid = monthGrid(new Date(2026, 10, 16))
    expect(iso(grid[0]![0]!)).toBe('2026-10-26')
    expect(iso(grid[0]![6]!)).toBe('2026-11-01')
  })

  it('starts on the first itself when the month begins on a Monday', () => {
    // June 2026 starts on a Monday.
    expect(iso(monthGrid(new Date(2026, 5, 10))[0]![0]!)).toBe('2026-06-01')
  })

  it('always has six weeks of seven consecutive days', () => {
    const days = monthGrid(new Date(2026, 1, 1)).flat()
    expect(days).toHaveLength(42)
    // Crosses the DST change in late March without skipping or repeating a day.
    const march = monthGrid(new Date(2026, 2, 1)).flat().map(iso)
    expect(new Set(march).size).toBe(42)
    expect(march).toContain('2026-03-29')
    expect(march).toContain('2026-03-30')
  })
})
