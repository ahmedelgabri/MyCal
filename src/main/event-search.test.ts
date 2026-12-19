import { describe, expect, it } from 'vitest'

import { searchEvents } from './event-search'
import { at, standup } from './reminders.fixture'

describe('event search', () => {
  it('prefers title matches, then the next occurrence, with typos last', () => {
    const upcoming = { ...standup, start: new Date(at(14)).toISOString(), end: new Date(at(15)).toISOString() }
    const near = { ...upcoming, title: 'Standpu' }
    const note = { ...upcoming, title: 'Planning', description: 'After standup' }
    expect(searchEvents([near, note, standup, upcoming], 'standup', at(12))).toEqual([upcoming, standup, note, near])
  })

  it('accepts a shortened title with gaps but not letters scattered across unrelated fields', () => {
    const other = { ...standup, title: 'Start', description: 'Daily planning' }
    expect(searchEvents([other, standup], 'stdp', at(9))).toEqual([standup])
  })

  it('matches words across fields, including a misspelled guest and an accented place', () => {
    const review = {
      ...standup,
      location: 'Café',
      guests: [{ email: 'ivy@example.com', name: 'Marion', response: 'pending' as const }],
    }
    expect(searchEvents([standup, review], 'cafe maroin stand', at(9))).toEqual([review])
    expect(searchEvents([review], 'ivy missing', at(9))).toEqual([])
    expect(searchEvents([review], '   ', at(9))).toEqual([])
  })
})
