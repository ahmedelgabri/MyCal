import { describe, expect, it } from 'vitest'

import type { CalendarEvent, ImportedEvent } from '../shared/types'
import { alreadyOn, canTake, repeatText } from './import-events'

const imported = (uid: string, title: string, start: string): ImportedEvent => ({
  uid,
  title,
  start,
  end: start,
  allDay: false,
  busy: true,
  guests: 0,
})

const known = (sourceId: string, title: string, start: string, uid?: string): CalendarEvent => ({
  id: `${sourceId}-${title}`,
  sourceId,
  title,
  start,
  end: start,
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
  ...(uid === undefined ? {} : { uid }),
})

describe('alreadyOn', () => {
  const file = [
    imported('a', 'Kickoff', '2027-03-03T09:00:00.000Z'),
    imported('b', 'Retro', '2027-03-04T09:00:00.000Z'),
  ]

  it('finds an event by its UID, and by its title and time when the calendar gave the copy another UID', () => {
    expect(alreadyOn(file, [known('work', 'Renamed since', '2027-03-09T09:00:00Z', 'a')], 'work')).toEqual(
      new Set(['a']),
    )
    expect(alreadyOn(file, [known('work', 'Retro', '2027-03-04T09:00:00Z', 'from-macos')], 'work')).toEqual(
      new Set(['b']),
    )
  })

  it('looks only at the calendar asked about', () => {
    expect(alreadyOn(file, [known('home', 'Kickoff', '2027-03-03T09:00:00Z', 'a')], 'work')).toEqual(new Set())
  })
})

it('lets Google take any series, and a calendar on this Mac only one with a rule the forms know', () => {
  const odd = {
    ...imported('s', 'Odd', '2027-03-01T10:00:00.000Z'),
    series: { lines: [], rule: null, skipped: [], moved: 0 },
  }
  expect(canTake(odd, 'account/main')).toBe(true)
  expect(canTake(odd, 'mac:home')).toBe(false)
})

it('says how a series repeats', () => {
  const series = { lines: [], skipped: [], moved: 0 }
  expect(repeatText({ ...series, rule: { unit: 'week', interval: 2, weekdays: [1, 3] } })).toBe(
    'Every 2 weeks on Mon, Wed',
  )
  expect(repeatText({ ...series, rule: { unit: 'month', interval: 1 } })).toBe('Every month')
  expect(repeatText({ ...series, rule: null })).toBe('Repeats')
})
