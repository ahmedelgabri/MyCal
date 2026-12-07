import { describe, expect, it } from 'vitest'

import { dotsByDay } from './year-dots'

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
})
