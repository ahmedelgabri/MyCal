import { describe, expect, it } from 'vitest'
import { normalizeGoogleCalendar, normalizeGoogleEvent, sortGoogleCalendars, type GoogleEvent } from './google'
import { normalizeGraphEvent, type GraphEvent } from './microsoft'

describe('Google event normalization', () => {
  const timed: GoogleEvent = {
    id: 'g1',
    status: 'confirmed',
    summary: 'Dentist',
    start: { dateTime: '2026-11-18T14:00:00+01:00' },
    end: { dateTime: '2026-11-18T15:00:00+01:00' },
  }

  it('converts timed events to UTC instants', () => {
    expect(normalizeGoogleEvent(timed, 'acc')).toEqual({
      id: 'g1',
      sourceId: 'acc',
      title: 'Dentist',
      start: '2026-11-18T13:00:00.000Z',
      end: '2026-11-18T14:00:00.000Z',
      allDay: false,
      busy: true,
    })
  })

  it('keeps all-day events as dates', () => {
    const event = normalizeGoogleEvent(
      { id: 'g2', start: { date: '2026-11-20' }, end: { date: '2026-11-21' } },
      'acc',
    )
    expect(event).toMatchObject({ start: '2026-11-20', end: '2026-11-21', allDay: true, title: '(no title)' })
  })

  it('drops cancelled events', () => {
    expect(normalizeGoogleEvent({ ...timed, status: 'cancelled' }, 'acc')).toBeNull()
  })

  it('marks transparent and declined events as not busy', () => {
    expect(normalizeGoogleEvent({ ...timed, transparency: 'transparent' }, 'acc')?.busy).toBe(false)
    const declined = { ...timed, attendees: [{ self: true, responseStatus: 'declined' }] }
    expect(normalizeGoogleEvent(declined, 'acc')?.busy).toBe(false)
  })
})

describe('Microsoft Graph event normalization', () => {
  const timed: GraphEvent = {
    id: 'm1',
    subject: 'Standup',
    isAllDay: false,
    showAs: 'busy',
    start: { dateTime: '2026-11-18T09:00:00.0000000', timeZone: 'UTC' },
    end: { dateTime: '2026-11-18T09:15:00.0000000', timeZone: 'UTC' },
  }

  it('reads offset-less UTC times as UTC instants', () => {
    expect(normalizeGraphEvent(timed, 'acc')).toEqual({
      id: 'm1',
      sourceId: 'acc',
      title: 'Standup',
      start: '2026-11-18T09:00:00.000Z',
      end: '2026-11-18T09:15:00.000Z',
      allDay: false,
      busy: true,
    })
  })

  it('keeps all-day events as dates', () => {
    const event = normalizeGraphEvent(
      {
        ...timed,
        isAllDay: true,
        start: { dateTime: '2026-11-20T00:00:00.0000000', timeZone: 'UTC' },
        end: { dateTime: '2026-11-21T00:00:00.0000000', timeZone: 'UTC' },
      },
      'acc',
    )
    expect(event).toMatchObject({ start: '2026-11-20', end: '2026-11-21', allDay: true })
  })

  it('drops cancelled events', () => {
    expect(normalizeGraphEvent({ ...timed, isCancelled: true }, 'acc')).toBeNull()
  })

  it('marks free and declined events as not busy', () => {
    expect(normalizeGraphEvent({ ...timed, showAs: 'free' }, 'acc')?.busy).toBe(false)
    expect(normalizeGraphEvent({ ...timed, responseStatus: { response: 'declined' } }, 'acc')?.busy).toBe(false)
  })
})

describe('Google calendar list', () => {
  it('prefers the name the user gave a shared calendar and keeps Google colors', () => {
    expect(
      normalizeGoogleCalendar({ id: 'team@group.calendar.google.com', summary: 'Team', summaryOverride: 'Work team', backgroundColor: '#9fe1e7' }),
    ).toEqual({ id: 'team@group.calendar.google.com', title: 'Work team', color: '#9fe1e7' })
  })

  it('puts the primary calendar first', () => {
    const sorted = sortGoogleCalendars([
      { id: 'holidays', summary: 'Holidays' },
      { id: 'me@gmail.com', summary: 'me@gmail.com', primary: true },
      { id: 'family', summary: 'Family' },
    ])
    expect(sorted.map((c) => c.id)).toEqual(['me@gmail.com', 'holidays', 'family'])
  })
})
