import { beforeAll, describe, expect, it } from 'vitest'

import type { CalendarEvent } from '../shared/types'
import { onlyGuestDeclined, placeEvent } from './event-placement'

beforeAll(() => {
  process.env['TZ'] = 'Europe/Amsterdam'
})

const meeting: CalendarEvent = {
  id: 'm1',
  sourceId: 'acc/cal',
  title: 'Planning',
  // 10:00 to 11:00 in Amsterdam.
  start: '2026-11-18T09:00:00.000Z',
  end: '2026-11-18T10:00:00.000Z',
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
}

describe('placeEvent', () => {
  it('keeps a short timed event in the time grid with no extra styles', () => {
    expect(placeEvent(meeting)).toEqual({
      start: meeting.start,
      end: meeting.end,
      allDay: false,
      spansDays: false,
      classNames: [],
      order: 1,
    })
  })

  it('moves a timed event of a day or longer to the all-day row, covering every day it touches', () => {
    const oncall = { ...meeting, start: '2026-11-30T10:00:00.000Z', end: '2026-12-07T10:00:00.000Z' }
    expect(placeEvent(oncall)).toMatchObject({ start: '2026-11-30', end: '2026-12-08', allDay: true, spansDays: true })
  })

  it('puts a part-day working location first in the all-day row', () => {
    const office = { ...meeting, title: 'Office', workingLocation: 'office' as const }
    expect(placeEvent(office)).toMatchObject({
      start: '2026-11-18',
      end: '2026-11-19',
      allDay: true,
      classNames: ['is-working-location'],
      order: 0,
    })
  })

  it('styles free events, invitation answers and blocks', () => {
    const invite = { ...meeting, busy: false, response: 'maybe' as const, blockOf: { sourceId: 'x', id: 'y' } }
    expect(placeEvent(invite).classNames).toEqual(['is-free', 'is-maybe', 'is-block'])
  })
})

describe('onlyGuestDeclined', () => {
  const me = { email: 'me@example.com', response: 'accepted' as const, self: true }
  const no = { email: 'ann@example.com', response: 'declined' as const }
  const yes = { email: 'bob@example.com', response: 'accepted' as const }

  it('is true only when the one other guest said no', () => {
    expect(onlyGuestDeclined({ ...meeting, guests: [me, no] })).toBe(true)
    expect(onlyGuestDeclined({ ...meeting, guests: [me, yes] })).toBe(false)
    expect(onlyGuestDeclined({ ...meeting, guests: [me, no, yes] })).toBe(false)
    expect(onlyGuestDeclined(meeting)).toBe(false)
  })
})
