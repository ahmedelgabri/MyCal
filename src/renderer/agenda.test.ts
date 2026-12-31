import { describe, expect, it } from 'vitest'

import type { CalendarEvent } from '../shared/types'
import { agendaFor } from './agenda'

const at = (hour: number, minute: number): Date => new Date(2026, 10, 20, hour, minute)
const now = at(11, 18)
const event: CalendarEvent = {
  sourceId: 'work',
  id: 'meeting',
  title: 'Planning',
  start: at(12, 0).toISOString(),
  end: at(13, 0).toISOString(),
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
}

const options = {
  isVisible: (id: string) => id !== 'hidden',
  orderOf: () => 0,
  colorOf: () => '#123456',
  showDeclined: false,
}

describe('today in the sidebar', () => {
  it('lists all-day and overnight events but not ones ending at midnight or starting tomorrow', () => {
    const day = { ...event, id: 'day', allDay: true, start: '2026-11-20', end: '2026-11-21' }
    const night = { ...event, id: 'night', start: new Date(2026, 10, 19, 23).toISOString(), end: now.toISOString() }
    const { items, next } = agendaFor(
      [
        event,
        night,
        day,
        { ...day, start: '2026-11-19', end: day.start },
        { ...day, start: day.end, end: '2026-11-22' },
      ],
      now,
      options,
    )
    expect(items).toEqual([day, night, event])
    expect(next).toBeUndefined()
  })

  it('shows Up next only in the 30 minutes before a timed event, even without a call link', () => {
    expect(agendaFor([event], at(11, 29), options)).toEqual({ items: [event], next: undefined })
    expect(agendaFor([event], at(11, 30), options).next).toBe(event)
    expect(agendaFor([event], at(12, 0), options).next).toBeUndefined()
  })

  it('keeps overlapping events distinct, lists copies once, and skips unavailable meetings', () => {
    const other = { ...event, id: 'call', start: at(11, 45).toISOString() }
    const declined = { ...other, id: 'declined', response: 'declined' as const }
    const events = [
      { ...event, id: 'block', sourceId: 'home', title: 'Busy', blockOf: { id: event.id, sourceId: event.sourceId } },
      event,
      declined,
      { ...other, id: 'office', workingLocation: 'office' as const },
      { ...other, id: 'hidden', sourceId: 'hidden' },
      other,
    ]
    expect(agendaFor(events, now, options)).toEqual({ items: [other, event], next: other })
    expect(agendaFor([declined], now, { ...options, showDeclined: true }).next).toBeUndefined()
  })
})
