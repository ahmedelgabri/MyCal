import { expect, it } from 'vitest'

import type { CalendarEvent } from '../shared/types'
import { eventChanges } from './event-diff'

const event = (id: string, title: string): CalendarEvent => ({
  id,
  sourceId: 'a/work',
  title,
  start: '2026-11-18T09:00:00.000Z',
  end: '2026-11-18T10:00:00.000Z',
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
})

const drawn = (...events: CalendarEvent[]): { event: CalendarEvent }[] => events.map((e) => ({ event: e }))

it('leaves an unchanged event alone, redraws a changed one, and adds and removes the rest', () => {
  const before = drawn(event('same', 'Standup'), event('renamed', 'Lunch'), event('gone', 'Dentist'))
  const after = drawn(event('same', 'Standup'), event('renamed', 'Lunch with Ada'), event('new', 'Review'))
  expect(eventChanges(before, after)).toEqual({
    remove: ['a/work|renamed', 'a/work|gone'],
    add: drawn(event('renamed', 'Lunch with Ada'), event('new', 'Review')),
  })
  expect(eventChanges(before, before)).toEqual({ remove: [], add: [] })
})

it('redraws an event whose look changed though the event did not, as when it gets a copy', () => {
  const alone = [{ event: event('same', 'Standup') }]
  const stacked = [{ event: event('same', 'Standup'), stack: { place: 0 } }]
  expect(eventChanges(alone, stacked)).toEqual({ remove: ['a/work|same'], add: stacked })
})
