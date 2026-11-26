import { describe, expect, it } from 'vitest'

import type { CalendarEvent } from '../shared/types'
import { stackCopies, eventChanges } from './event-copies'

const event = (sourceId: string, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: 'invite',
  uid: 'invite@example.com',
  sourceId,
  title: 'Planning',
  start: '2026-11-18T09:00:00.000Z',
  end: '2026-11-18T10:00:00.000Z',
  allDay: false,
  busy: true,
  recurring: false,
  editable: false,
  ...over,
})
const SIDEBAR = ['work', 'home', 'shared']
const stack = (events: CalendarEvent[]): (string | undefined)[] =>
  stackCopies(events, { colorOf: (e) => e.sourceId, orderOf: (sourceId) => SIDEBAR.indexOf(sourceId) }).map(
    ({ stack: found }) => found && `${found.place} of ${found.colors.join(',')}`,
  )

describe('stackCopies', () => {
  it('stacks the copies of one invitation, the one the user can edit on top, then sidebar order', () => {
    const copies = [event('shared'), event('home', { editable: true }), event('work')]
    expect(stack(copies)).toEqual(['2 of home,work,shared', '0 of home,work,shared', '1 of home,work,shared'])
  })

  it('puts the actionable iCloud invitation above an earlier Mac copy', () => {
    const mac = event('mac:home', { response: 'pending' })
    const direct = event('icloud:account/cal', { response: 'pending', replyable: true })
    expect(
      stackCopies([mac, direct], {
        colorOf: (item) => item.sourceId,
        orderOf: (id) => [mac.sourceId, direct.sourceId].indexOf(id),
      }).map(({ stack: found }) => found?.place),
    ).toEqual([1, 0])
  })

  it('puts an original over the block MyCal made for it', () => {
    const original = event('home', { id: 'dentist', uid: 'a' })
    const block = event('work', { id: 'busy', uid: 'b', title: 'Busy', blockOf: { sourceId: 'home', id: 'dentist' } })
    expect(stack([block, original])).toEqual(['1 of home,work', '0 of home,work'])
  })

  it('leaves two occurrences at the same time in one calendar independently selectable', () => {
    const sourceId = 'icloud:account/calendar'
    const first = event(sourceId, { id: 'series.ics/2026-11-18T09:00:00.000Z', recurring: true })
    const moved = event(sourceId, { id: 'series.ics/2026-11-25T09:00:00.000Z', recurring: true })
    const other = event('mac:calendar')
    expect(stack([first, moved, other])).toEqual([undefined, undefined, undefined])
  })

  it('leaves alone what is not a copy: another time, another occurrence, no UID', () => {
    const later = { start: '2026-11-25T09:00:00.000Z', end: '2026-11-25T10:00:00.000Z' }
    expect(stack([event('work'), event('home', later), event('shared', { uid: undefined })])).toEqual([
      undefined,
      undefined,
      undefined,
    ])
    // A block that fell behind its original shows apart from it.
    const original = event('home', { id: 'dentist', uid: 'a' })
    const stale = event('work', { id: 'busy', uid: 'b', ...later, blockOf: { sourceId: 'home', id: 'dentist' } })
    expect(stack([original, stale])).toEqual([undefined, undefined])
  })
})

const titled = (id: string, title: string): CalendarEvent => event('a/work', { id, title })

const drawn = (...events: CalendarEvent[]): { event: CalendarEvent }[] => events.map((e) => ({ event: e }))

it('leaves an unchanged event alone, redraws a changed one, and adds and removes the rest', () => {
  const before = drawn(titled('same', 'Standup'), titled('renamed', 'Lunch'), titled('gone', 'Dentist'))
  const after = drawn(titled('same', 'Standup'), titled('renamed', 'Lunch with Ada'), titled('new', 'Review'))
  expect(eventChanges(before, after)).toEqual({
    remove: ['a/work|renamed', 'a/work|gone'],
    add: drawn(titled('renamed', 'Lunch with Ada'), titled('new', 'Review')),
  })
  expect(eventChanges(before, before)).toEqual({ remove: [], add: [] })
})

it('redraws an event whose look changed though the event did not, as when it gets a copy', () => {
  const alone = [{ event: titled('same', 'Standup') }]
  const stacked = [{ event: titled('same', 'Standup'), stack: { place: 0 } }]
  expect(eventChanges(alone, stacked)).toEqual({ remove: ['a/work|same'], add: stacked })
})
