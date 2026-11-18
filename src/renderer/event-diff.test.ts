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

it('leaves an unchanged event alone, redraws a changed one, and adds and removes the rest', () => {
  const before = [event('same', 'Standup'), event('renamed', 'Lunch'), event('gone', 'Dentist')]
  const after = [event('same', 'Standup'), event('renamed', 'Lunch with Ada'), event('new', 'Review')]
  expect(eventChanges(before, after)).toEqual({
    remove: ['a/work|renamed', 'a/work|gone'],
    add: [event('renamed', 'Lunch with Ada'), event('new', 'Review')],
  })
  expect(eventChanges(before, before)).toEqual({ remove: [], add: [] })
})
