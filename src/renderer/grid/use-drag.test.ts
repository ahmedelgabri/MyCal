import { describe, expect, it, vi } from 'vitest'

import type { CalendarEvent } from '../../shared/types'
import { dayOf } from './days'
import { toDrawn, type DrawnEvent } from './drawn'
import type { Hit } from './grid'
import { movedWhen, resizedWhen, selectedWhen } from './use-drag'

vi.hoisted(() => {
  process.env['TZ'] = 'Europe/Amsterdam'
})

const MONDAY = dayOf(new Date(2026, 11, 21))
const drawn = (event: Partial<CalendarEvent>): DrawnEvent =>
  toDrawn({
    event: {
      id: 'planning',
      sourceId: 'google:work',
      title: 'Planning',
      start: '2026-12-21T10:15:00+01:00',
      end: '2026-12-21T11:00:00+01:00',
      allDay: false,
      busy: true,
      recurring: false,
      editable: true,
      ...event,
    },
    color: '#3b78e7',
  })
const PLANNING = drawn({})
const HOLIDAY = drawn({ allDay: true, start: '2026-12-21', end: '2026-12-23' })
const TRIP = drawn({ start: '2026-12-21T10:00:00+01:00', end: '2026-12-23T18:00:00+01:00' })

const at = (day: number, hours: number | null): Hit => ({
  day: MONDAY + day,
  minutes: hours === null ? null : hours * 60,
})
const date = (day: number, hours = 0, minutes = 0): Date => new Date(2026, 11, 21 + day, hours, minutes)

describe('dragging', () => {
  it('moves an event as far as the pointer went, so it keeps its minutes and its length', () => {
    expect(movedWhen(PLANNING, at(0, 10.5), at(2, 9))).toMatchObject({ start: date(2, 8, 45), end: date(2, 9, 30) })
  })

  it('keeps the time by the clock over a clock change', () => {
    // The clocks change on 28 March 2027.
    const before = drawn({ start: '2027-03-27T10:00:00+01:00', end: '2027-03-27T11:00:00+01:00' })
    const day = dayOf(new Date(2027, 2, 27))
    const moved = movedWhen(before, { day, minutes: 600 }, { day: day + 1, minutes: 600 })
    expect(moved).toMatchObject({ start: new Date(2027, 2, 28, 10), end: new Date(2027, 2, 28, 11) })
  })

  it('makes a timed event a day long in the all-day row, and an all-day event an hour long among the hours', () => {
    expect(movedWhen(PLANNING, at(0, 10), at(1, null))).toMatchObject({ allDay: true, start: date(1), end: date(2) })
    expect(movedWhen(HOLIDAY, at(0, null), at(1, 9))).toMatchObject({
      allDay: false,
      start: date(1, 9),
      end: date(1, 10),
    })
  })

  it('moves a timed event that covers whole days by days only', () => {
    expect(movedWhen(TRIP, at(1, null), at(2, 9))).toMatchObject({ allDay: true, start: date(1), end: date(4) })
  })

  it('makes an event longer or shorter, but never ends it before it starts', () => {
    expect(resizedWhen(PLANNING, at(0, 10.5), at(0, 12))).toMatchObject({ start: PLANNING.start, end: date(0, 12, 30) })
    expect(resizedWhen(PLANNING, at(0, 10.5), at(0, 9))).toBeNull()
    expect(resizedWhen(HOLIDAY, at(1, null), at(-3, null))).toMatchObject({ start: date(0), end: date(1) })
  })

  it('selects from the first quarter of an hour to the last, in both directions', () => {
    const time = { start: date(0, 9), end: date(0, 11, 15) }
    expect(selectedWhen(at(0, 9), at(0, 11))).toMatchObject(time)
    expect(selectedWhen(at(0, 11), at(0, 9))).toMatchObject(time)
    expect(selectedWhen(at(2, null), at(0, null))).toMatchObject({ allDay: true, start: date(0), end: date(3) })
  })
})
