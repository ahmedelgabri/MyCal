import { describe, expect, it } from 'vitest'

import { localTimeZone } from './edits'
import {
  exdateFor,
  googleEventBody,
  normalizeGoogleCalendar,
  normalizeGoogleEvent,
  sortGoogleCalendars,
  specialEventBody,
  workingLocationBody,
  type GoogleEvent,
} from './google'
import { apiErrorMessage } from './types'

describe('Google event normalization', () => {
  const timed: GoogleEvent = {
    id: 'g1',
    status: 'confirmed',
    summary: 'Dentist',
    start: { dateTime: '2026-11-18T14:00:00+01:00' },
    end: { dateTime: '2026-11-18T15:00:00+01:00' },
  }

  /** The user's own invitation response, among other guests. */
  const answer = (responseStatus: string): string | undefined =>
    normalizeGoogleEvent(
      { ...timed, attendees: [{ responseStatus: 'accepted' }, { self: true, responseStatus }] },
      'acc',
      true,
    )?.response

  it('converts timed events to UTC instants', () => {
    expect(normalizeGoogleEvent(timed, 'acc', true)).toEqual({
      id: 'g1',
      sourceId: 'acc',
      title: 'Dentist',
      start: '2026-11-18T13:00:00.000Z',
      end: '2026-11-18T14:00:00.000Z',
      allDay: false,
      busy: true,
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
    const free = normalizeGoogleEvent({ ...timed, transparency: 'transparent' }, 'acc', true)
    expect(free).toMatchObject({ busy: false })
    expect(free?.response).toBeUndefined()
    const declined = { ...timed, attendees: [{ self: true, responseStatus: 'declined' }] }
    expect(normalizeGoogleEvent(declined, 'acc', true)).toMatchObject({ busy: true, response: 'declined' })
  })

  it("reads the user's own answer to an invitation", () => {
    expect(answer('needsAction')).toBe('pending')
    expect(answer('tentative')).toBe('maybe')
    expect(answer('accepted')).toBe('accepted')
  })

  it("uses the event's own color when it has one", () => {
    expect(normalizeGoogleEvent({ ...timed, colorId: '6' }, 'acc', true)?.color).toBe('#f4511e')
    expect(normalizeGoogleEvent(timed, 'acc', true)?.color).toBeUndefined()
  })

  it('marks working location entries and keeps them read-only', () => {
    const home: GoogleEvent = {
      ...timed,
      summary: 'Home',
      eventType: 'workingLocation',
      workingLocationProperties: { type: 'homeOffice' },
    }
    expect(normalizeGoogleEvent(home, 'acc', true)).toMatchObject({ workingLocation: 'home', editable: false })
    expect(normalizeGoogleEvent({ ...home, workingLocationProperties: {} }, 'acc', true)?.workingLocation).toBe('other')
    expect(normalizeGoogleEvent(timed, 'acc', true)?.workingLocation).toBeUndefined()
  })

  it('allows editing only on writable calendars, for events the user organizes', () => {
    expect(normalizeGoogleEvent(timed, 'acc', false)?.editable).toBe(false)
    const invite = { ...timed, organizer: { self: false } }
    expect(normalizeGoogleEvent(invite, 'acc', true)?.editable).toBe(false)
    expect(normalizeGoogleEvent({ ...timed, organizer: {} }, 'acc', true)?.editable).toBe(false)
    // Google keeps a guest's change from an app on the guest's copy, so MyCal sends none.
    expect(normalizeGoogleEvent({ ...invite, guestsCanModify: true }, 'acc', true)).toMatchObject({
      editable: false,
      guestsCanModify: true,
    })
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

describe('workingLocationBody', () => {
  it('builds Google working locations for home, an office and another place', () => {
    expect(workingLocationBody({ kind: 'home' })).toEqual({
      summary: 'Home',
      workingLocationProperties: { type: 'homeOffice', homeOffice: {}, officeLocation: null, customLocation: null },
    })
    expect(workingLocationBody({ kind: 'office', label: ' Amsterdam office ' })).toEqual({
      summary: 'Amsterdam office',
      workingLocationProperties: {
        type: 'officeLocation',
        homeOffice: null,
        officeLocation: { label: 'Amsterdam office' },
        customLocation: null,
      },
    })
    expect(workingLocationBody({ kind: 'other', label: '' })).toMatchObject({ summary: 'Other' })
    expect(workingLocationBody({ kind: 'home' }, { forNewEntry: true })).toEqual({
      summary: 'Home',
      workingLocationProperties: { type: 'homeOffice', homeOffice: {} },
    })
  })
})

describe('apiErrorMessage', () => {
  it("shows Google's own explanation rather than the raw JSON", () => {
    const body = JSON.stringify({
      error: { code: 400, message: 'Attempt made to modify a working location event in a way that is not valid.' },
    })
    expect(apiErrorMessage(400, body)).toBe(
      'Google Calendar: Attempt made to modify a working location event in a way that is not valid. (error 400)',
    )
  })

  it('keeps a body that is not JSON', () => {
    expect(apiErrorMessage(502, 'Bad Gateway')).toBe('Google Calendar: Bad Gateway (error 502)')
  })
})

describe('exdateFor', () => {
  it('leaves out a day of an all-day series, or an instant of a timed one', () => {
    expect(exdateFor({ date: '2026-11-18' })).toBe('EXDATE;VALUE=DATE:20261118')
    expect(exdateFor({ dateTime: '2026-11-18T09:00:00+01:00' })).toBe('EXDATE:20261118T080000Z')
  })
})

describe('special event types', () => {
  const base = {
    title: 'Away',
    start: '2026-11-18T08:00:00.000Z',
    end: '2026-11-18T16:00:00.000Z',
    allDay: false,
    busy: true,
  }

  it('creates out of office with its decline options', () => {
    expect(specialEventBody({ kind: 'outOfOffice', autoDecline: 'new', declineMessage: 'Back Monday' })).toEqual({
      eventType: 'outOfOffice',
      transparency: 'opaque',
      outOfOfficeProperties: { autoDeclineMode: 'declineOnlyNewConflictingInvitations', declineMessage: 'Back Monday' },
    })
  })

  it('creates focus time with the chat status', () => {
    expect(specialEventBody({ kind: 'focusTime', autoDecline: 'none', doNotDisturb: true })).toEqual({
      eventType: 'focusTime',
      transparency: 'opaque',
      focusTimeProperties: { autoDeclineMode: 'declineNone', chatStatus: 'doNotDisturb' },
    })
  })

  it('sends a working location with only its place and time', () => {
    const fields = {
      ...base,
      special: { kind: 'workingLocation' as const, location: { kind: 'office' as const, label: 'HQ' } },
    }
    const body = googleEventBody(fields)
    expect(body).toMatchObject({ eventType: 'workingLocation', summary: 'HQ', visibility: 'public' })
    expect(body).not.toHaveProperty('description')
    expect(body).not.toHaveProperty('location')
  })

  it('never changes the type of an existing event', () => {
    const fields = { ...base, special: { kind: 'outOfOffice' as const, autoDecline: 'all' as const } }
    expect(googleEventBody(fields, base)).not.toHaveProperty('eventType')
  })

  it('marks out of office and focus time, and the main calendar', () => {
    const event = { id: 'o', start: { dateTime: base.start }, end: { dateTime: base.end }, eventType: 'outOfOffice' }
    expect(normalizeGoogleEvent(event, 'acc', true)?.kind).toBe('outOfOffice')
    expect(normalizeGoogleCalendar({ id: 'me', summary: 'Me', primary: true, accessRole: 'owner' }).primary).toBe(true)
  })
})
