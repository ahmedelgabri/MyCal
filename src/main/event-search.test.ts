import { describe, expect, it } from 'vitest'

import { eventSearch } from '../shared/event-search'
import { at, standup } from './reminders.fixture'

describe('event search', () => {
  it('prefers title matches, then the next occurrence, with typos last', () => {
    const upcoming = { ...standup, start: new Date(at(14)).toISOString(), end: new Date(at(15)).toISOString() }
    const near = { ...upcoming, title: 'Standpu' }
    const note = { ...upcoming, title: 'Planning', description: 'After standup' }
    expect(eventSearch([near, note, standup, upcoming])('standup', at(12))).toEqual([upcoming, standup, note, near])
  })

  it('accepts a shortened title with gaps but not letters scattered across unrelated fields', () => {
    const other = { ...standup, title: 'Start', description: 'Daily planning' }
    expect(eventSearch([other, standup])('stdp', at(9))).toEqual([standup])
  })

  it('matches words across fields, including a misspelled guest and an accented place', () => {
    const review = {
      ...standup,
      location: 'Café',
      guests: [{ email: 'ivy@example.com', name: 'Marion', response: 'pending' as const }],
    }
    const search = eventSearch([standup, review])
    expect(search('cafe maroin stand', at(9))).toEqual([review])
    expect(search('ivy missing', at(9))).toEqual([])
    expect(search('   ', at(9))).toEqual([])
  })
})
