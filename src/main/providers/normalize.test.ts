import { describe, expect, it } from 'vitest'

import { localTimeZone } from './edits'
import {
  googleEventBody,
  normalizeGoogleCalendar,
  normalizeGoogleEvent,
  sortGoogleCalendars,
  type GoogleEvent,
} from './google'
import { graphEventBody, normalizeGraphEvent, type GraphEvent } from './microsoft'

describe('Google event normalization', () => {
  const timed: GoogleEvent = {
    id: 'g1',
    status: 'confirmed',
    summary: 'Dentist',
    start: { dateTime: '2026-11-18T14:00:00+01:00' },
    end: { dateTime: '2026-11-18T15:00:00+01:00' },
  }

  it('converts timed events to UTC instants', () => {
    expect(normalizeGoogleEvent(timed, 'acc', true)).toEqual({
      id: 'g1',
      sourceId: 'acc',
      title: 'Dentist',
      start: '2026-11-18T13:00:00.000Z',
      end: '2026-11-18T14:00:00.000Z',
      allDay: false,
      busy: true,
      declined: false,
      recurring: false,
      editable: true,
    })
  })

  it('keeps all-day events as dates', () => {
    const event = normalizeGoogleEvent(
      { id: 'g2', start: { date: '2026-11-20' }, end: { date: '2026-11-21' } },
      'acc',
      true,
    )
    expect(event).toMatchObject({ start: '2026-11-20', end: '2026-11-21', allDay: true, title: '(no title)' })
  })

  it('drops cancelled events', () => {
    expect(normalizeGoogleEvent({ ...timed, status: 'cancelled' }, 'acc', true)).toBeNull()
  })

  it('keeps free and declined apart', () => {
    expect(normalizeGoogleEvent({ ...timed, transparency: 'transparent' }, 'acc', true)).toMatchObject({
      busy: false,
      declined: false,
    })
    const declined = { ...timed, attendees: [{ self: true, responseStatus: 'declined' }] }
    expect(normalizeGoogleEvent(declined, 'acc', true)).toMatchObject({ busy: true, declined: true })
  })

  it('allows editing only on writable calendars, for events the user organizes or guests may change', () => {
    expect(normalizeGoogleEvent(timed, 'acc', false)?.editable).toBe(false)
    const invite = { ...timed, organizer: { self: false } }
    expect(normalizeGoogleEvent(invite, 'acc', true)?.editable).toBe(false)
    expect(normalizeGoogleEvent({ ...invite, guestsCanModify: true }, 'acc', true)?.editable).toBe(true)
  })

  it('reads details and prefers the Meet link for video', () => {
    const event = normalizeGoogleEvent(
      {
        ...timed,
        recurringEventId: 'series',
        location: 'Room 4',
        htmlLink: 'https://calendar.google.com/event?eid=abc',
        conferenceData: {
          entryPoints: [
            { entryPointType: 'phone', uri: 'tel:+31' },
            { entryPointType: 'video', uri: 'https://zoom.us/j/1' },
          ],
        },
      },
      'acc',
      true,
    )
    expect(event).toMatchObject({
      recurring: true,
      location: 'Room 4',
      url: 'https://calendar.google.com/event?eid=abc',
      videoUrl: 'https://zoom.us/j/1',
    })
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
      declined: false,
      recurring: false,
      editable: true,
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

  it('keeps free and declined apart', () => {
    expect(normalizeGraphEvent({ ...timed, showAs: 'free' }, 'acc')).toMatchObject({ busy: false, declined: false })
    expect(normalizeGraphEvent({ ...timed, responseStatus: { response: 'declined' } }, 'acc')).toMatchObject({
      busy: true,
      declined: true,
    })
  })

  it('treats invitations as read-only and occurrences as recurring', () => {
    expect(normalizeGraphEvent({ ...timed, isOrganizer: false, type: 'occurrence' }, 'acc')).toMatchObject({
      editable: false,
      recurring: true,
    })
  })
})

describe('Google calendar list', () => {
  it('prefers the name the user gave a shared calendar and keeps Google colors', () => {
    expect(
      normalizeGoogleCalendar({
        id: 'team@group.calendar.google.com',
        summary: 'Team',
        summaryOverride: 'Work team',
        backgroundColor: '#9fe1e7',
      }),
    ).toEqual({ id: 'team@group.calendar.google.com', title: 'Work team', color: '#9fe1e7', writable: false })
  })

  it('treats owner and writer access as writable', () => {
    expect(normalizeGoogleCalendar({ id: 'a', summary: 'A', accessRole: 'owner' }).writable).toBe(true)
    expect(normalizeGoogleCalendar({ id: 'b', summary: 'B', accessRole: 'writer' }).writable).toBe(true)
    expect(normalizeGoogleCalendar({ id: 'c', summary: 'C', accessRole: 'reader' }).writable).toBe(false)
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

describe('Google request body', () => {
  const fields = {
    title: 'Dentist',
    start: '2026-11-18T13:00:00.000Z',
    end: '2026-11-18T14:00:00.000Z',
    allDay: false,
    busy: true,
    location: 'Main St 1',
    description: 'Bring card',
  }

  it('sends both date fields so switching to timed clears the date', () => {
    const body = googleEventBody(fields)
    expect(body['start']).toStrictEqual({ dateTime: fields.start, date: null, timeZone: localTimeZone() })
    expect(body['transparency']).toBe('opaque')
  })

  it('sends dates only for all-day events', () => {
    const body = googleEventBody({ ...fields, allDay: true, start: '2026-11-20', end: '2026-11-21' })
    expect(body['start']).toEqual({ date: '2026-11-20', dateTime: null, timeZone: null })
  })

  it('leaves the HTML description alone unless the user changed it', () => {
    expect(googleEventBody(fields, fields)).not.toHaveProperty('description')
    expect(googleEventBody({ ...fields, description: 'New' }, fields)['description']).toBe('New')
  })
})

describe('Graph request body', () => {
  it('sends timed events as UTC and never the description', () => {
    const body = graphEventBody({
      title: 'Standup',
      start: '2026-11-18T09:00:00.000Z',
      end: '2026-11-18T09:15:00.000Z',
      allDay: false,
      busy: false,
      description: 'only a preview',
    })
    expect(body).toEqual({
      subject: 'Standup',
      isAllDay: false,
      showAs: 'free',
      location: { displayName: '' },
      start: { dateTime: '2026-11-18T09:00:00', timeZone: 'UTC' },
      end: { dateTime: '2026-11-18T09:15:00', timeZone: 'UTC' },
    })
  })

  it('starts and ends all-day events at midnight', () => {
    const body = graphEventBody({ title: 'Off', start: '2026-11-20', end: '2026-11-21', allDay: true, busy: true })
    expect(body['start']).toEqual({ dateTime: '2026-11-20T00:00:00', timeZone: 'UTC' })
  })
})
