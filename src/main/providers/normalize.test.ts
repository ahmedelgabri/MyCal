import { describe, expect, it } from 'vitest'

import { localTimeZone } from './edits'
import { exdateFor, googleEventBody, normalizeGoogleCalendar, normalizeGoogleEvent, type GoogleEvent } from './google'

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

  it('keeps the existing zone and HTML description on unrelated edits', () => {
    expect(googleEventBody(fields, fields)).not.toHaveProperty('description')
    const renamed = googleEventBody({ ...fields, title: 'Renamed' }, fields)
    expect(renamed).not.toHaveProperty('start')
    expect(renamed).not.toHaveProperty('end')
    expect(googleEventBody({ ...fields, description: 'New' }, fields)['description']).toBe('New')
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

  it('never changes the type of an existing event', () => {
    const fields = { ...base, special: { kind: 'outOfOffice' as const, autoDecline: 'all' as const } }
    expect(googleEventBody(fields, base)).not.toHaveProperty('eventType')
  })
})
