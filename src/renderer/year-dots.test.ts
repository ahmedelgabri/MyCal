import { describe, expect, it } from 'vitest'

import { dotFit, DOTS, dotsByDay, dotsCss, dotStyle } from './year-dots'

describe('year view dots', () => {
  it('gives every day one dot per event that touches it, and not the day an event ends at midnight', () => {
    const days = dotsByDay([
      // Timed, over midnight: two days.
      { color: 'red', start: new Date(2026, 10, 18, 23).toISOString(), end: new Date(2026, 10, 19, 2).toISOString() },
      // Timed, ends at midnight: its own day only.
      { color: 'blue', start: new Date(2026, 10, 19, 21).toISOString(), end: new Date(2026, 10, 20).toISOString() },
      // All-day, two days; the end is the day after the last one.
      { color: 'green', start: '2026-11-19', end: '2026-11-21' },
    ])
    expect([...days]).toEqual([
      ['2026-11-18', ['red']],
      ['2026-11-19', ['red', 'blue', 'green']],
      ['2026-11-20', ['green']],
    ])
  })

  it('draws one dot per event in its color, in rows', () => {
    const style = dotStyle(['red', 'blue', 'red'])
    expect(style.match(/radial-gradient/gu)).toHaveLength(3)
    expect(style).toContain(`width: ${3 * DOTS.step}px; height: ${DOTS.step}px;`)
    expect(style).toContain('blue')
    // The ninth dot starts the second row.
    expect(dotStyle(Array.from({ length: 9 }, () => 'red'))).toContain(`0px ${DOTS.step}px / `)
  })

  it('shows the dots that fit and a plus sign on a day with more', () => {
    const places = DOTS.perRow * DOTS.rows
    const full = dotStyle(Array.from({ length: places }, () => 'red'))
    expect(full.match(/radial-gradient/gu)).toHaveLength(places)
    expect(full).not.toContain('linear-gradient')

    const over = dotStyle(Array.from({ length: places + 5 }, () => 'red'))
    expect(over.match(/radial-gradient/gu)).toHaveLength(places - 1)
    expect(over.match(/linear-gradient/gu)).toHaveLength(2)
  })

  it('shows fewer dots in a small day cell', () => {
    // 30 px wide and 9 px high: four in a row, one row.
    const fit = dotFit(30, 9)
    expect(fit).toEqual({ perRow: 4, rows: 1 })
    const style = dotStyle(['red', 'red', 'red', 'red', 'red'], fit)
    expect(style.match(/radial-gradient/gu)).toHaveLength(3)
    expect(style).toContain('linear-gradient')
    expect(dotFit(500, 500)).toEqual({ perRow: DOTS.perRow, rows: DOTS.rows })
  })

  it('lets days with the same dots share one rule', () => {
    const css = dotsCss(
      new Map([
        ['2026-11-18', ['red']],
        ['2026-11-19', ['red']],
        ['2026-11-20', ['blue']],
      ]),
    )
    expect(css.split('\n')).toHaveLength(2)
    expect(css).toContain('[data-date="2026-11-18"] .nt-day-top::after,[data-year-scroll] [data-date="2026-11-19"]')
  })
})
