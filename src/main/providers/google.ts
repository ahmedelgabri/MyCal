import type { CalendarEvent, EventFields } from '../../shared/types'
import { localTimeZone, shiftNaive, wallClockShift } from './edits'
import { getJson, requireEnv, sendJson, type ProviderAdapter, type RemoteCalendar } from './types'

const API = 'https://www.googleapis.com/calendar/v3'
const eventUrl = (calendarId: string, eventId?: string): string =>
  `${API}/calendars/${encodeURIComponent(calendarId)}/events${eventId ? `/${encodeURIComponent(eventId)}` : ''}`

interface GoogleTime {
  dateTime?: string
  date?: string
  timeZone?: string
}

export interface GoogleEvent {
  id: string
  status?: 'confirmed' | 'tentative' | 'cancelled'
  summary?: string
  start: GoogleTime
  end: GoogleTime
  transparency?: 'opaque' | 'transparent'
  attendees?: { self?: boolean; responseStatus?: string }[]
  organizer?: { self?: boolean }
  guestsCanModify?: boolean
  recurringEventId?: string
  location?: string
  description?: string
  htmlLink?: string
  hangoutLink?: string
  conferenceData?: { entryPoints?: { entryPointType: string; uri: string }[] }
}

export interface GoogleCalendarListEntry {
  id: string
  summary: string
  /** The name the user gave a calendar shared with them. */
  summaryOverride?: string
  backgroundColor?: string
  primary?: boolean
  accessRole?: 'owner' | 'writer' | 'reader' | 'freeBusyReader'
}

interface GoogleCalendarListPage {
  items: GoogleCalendarListEntry[]
  nextPageToken?: string
}

interface GoogleEventsPage {
  items: GoogleEvent[]
  nextPageToken?: string
}

export function normalizeGoogleEvent(
  event: GoogleEvent,
  sourceId: string,
  calendarWritable: boolean,
): CalendarEvent | null {
  if (event.status === 'cancelled') return null

  const allDay = Boolean(event.start.date)
  // Events without an organizer field were created on this calendar by its owner.
  const organizedByMe = event.organizer?.self ?? true

  return {
    id: event.id,
    sourceId,
    title: event.summary ?? '(no title)',
    start: allDay ? event.start.date! : new Date(event.start.dateTime!).toISOString(),
    end: allDay ? event.end.date! : new Date(event.end.dateTime!).toISOString(),
    allDay,
    busy: event.transparency !== 'transparent',
    declined: event.attendees?.some((a) => a.self && a.responseStatus === 'declined') ?? false,
    recurring: Boolean(event.recurringEventId),
    editable: calendarWritable && (organizedByMe || Boolean(event.guestsCanModify)),
    location: event.location,
    description: event.description,
    url: event.htmlLink,
    videoUrl: event.hangoutLink ?? event.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri,
  }
}

/**
 * Request body for create and patch. Both date fields are always sent, one as null,
 * because patching an event between all-day and timed otherwise fails. The description
 * is only sent when it changed: it is HTML in Google and the editor works in plain text.
 */
export function googleEventBody(fields: EventFields, previous?: EventFields): Record<string, unknown> {
  const time = (value: string) =>
    fields.allDay
      ? { date: value, dateTime: null, timeZone: null }
      : { dateTime: value, date: null, timeZone: localTimeZone() }
  return {
    summary: fields.title,
    location: fields.location ?? '',
    transparency: fields.busy ? 'opaque' : 'transparent',
    start: time(fields.start),
    end: time(fields.end),
    ...(!previous || fields.description !== previous.description ? { description: fields.description ?? '' } : {}),
  }
}

/** Moves a series start or end by a wall-clock delta, in the series' own time zone. */
function shiftGoogleTime(time: GoogleTime, deltaMs: number): GoogleTime {
  if (time.date) return { date: shiftNaive(time.date, deltaMs) }
  return { dateTime: shiftNaive(time.dateTime!, deltaMs), timeZone: time.timeZone ?? localTimeZone() }
}

async function seriesId(accessToken: string, calendarId: string, eventId: string): Promise<string> {
  const instance = await getJson<GoogleEvent>(eventUrl(calendarId, eventId), accessToken)
  return instance.recurringEventId ?? eventId
}

export function normalizeGoogleCalendar(entry: GoogleCalendarListEntry): RemoteCalendar {
  return {
    id: entry.id,
    title: entry.summaryOverride ?? entry.summary,
    color: entry.backgroundColor,
    writable: entry.accessRole === 'owner' || entry.accessRole === 'writer',
  }
}

/** Google lists calendars in no fixed order; the primary one goes first, like in Google Calendar. */
export function sortGoogleCalendars(entries: GoogleCalendarListEntry[]): GoogleCalendarListEntry[] {
  return [...entries].sort((a, b) => Number(Boolean(b.primary)) - Number(Boolean(a.primary)))
}

export const google: ProviderAdapter = {
  oauthClient: () => ({
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    clientId: requireEnv('MAIN_VITE_GOOGLE_CLIENT_ID', import.meta.env.MAIN_VITE_GOOGLE_CLIENT_ID),
    clientSecret: requireEnv('MAIN_VITE_GOOGLE_CLIENT_SECRET', import.meta.env.MAIN_VITE_GOOGLE_CLIENT_SECRET),
    scopes: ['openid', 'email', 'https://www.googleapis.com/auth/calendar'],
    redirectHost: '127.0.0.1',
    // `consent` makes Google return a refresh token again when an account signs in a second time.
    extraAuthorizeParams: { access_type: 'offline', prompt: 'select_account consent' },
  }),

  emailFromClaims: (claims) => String(claims['email']),

  async listCalendars(accessToken) {
    const entries: GoogleCalendarListEntry[] = []
    let pageToken: string | undefined
    do {
      const url = new URL('https://www.googleapis.com/calendar/v3/users/me/calendarList')
      if (pageToken) url.searchParams.set('pageToken', pageToken)
      const page = await getJson<GoogleCalendarListPage>(url.toString(), accessToken)
      entries.push(...page.items)
      pageToken = page.nextPageToken
    } while (pageToken)

    return sortGoogleCalendars(entries).map(normalizeGoogleCalendar)
  },

  async createEvent(accessToken, calendar, sourceId, fields) {
    const created = await sendJson<GoogleEvent>('POST', eventUrl(calendar.id), accessToken, googleEventBody(fields))
    return normalizeGoogleEvent(created!, sourceId, calendar.writable)!
  },

  async updateEvent(accessToken, calendarId, { id, previous, fields, scope }) {
    if (scope === 'this') {
      await sendJson('PATCH', eventUrl(calendarId, id), accessToken, googleEventBody(fields, previous))
      return
    }
    const masterId = await seriesId(accessToken, calendarId, id)
    const master = await getJson<GoogleEvent>(eventUrl(calendarId, masterId), accessToken)
    const shift = wallClockShift(previous, fields)
    const { start: _start, end: _end, ...rest } = googleEventBody(fields, previous)
    await sendJson('PATCH', eventUrl(calendarId, masterId), accessToken, {
      ...rest,
      start: shiftGoogleTime(master.start, shift.start),
      end: shiftGoogleTime(master.end, shift.end),
    })
  },

  async setCalendarColor(accessToken, calendarId, color) {
    // colorRgbFormat lets the calendar list take any hex color instead of a palette index.
    const url = `${API}/users/me/calendarList/${encodeURIComponent(calendarId)}?colorRgbFormat=true`
    await sendJson('PATCH', url, accessToken, { backgroundColor: color, foregroundColor: '#ffffff' })
  },

  async deleteEvent(accessToken, calendarId, eventId, scope) {
    const target = scope === 'all' ? await seriesId(accessToken, calendarId, eventId) : eventId
    await sendJson('DELETE', eventUrl(calendarId, target), accessToken)
  },

  async fetchEvents(accessToken, calendar, sourceId, range) {
    const events: CalendarEvent[] = []
    let pageToken: string | undefined

    do {
      const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendar.id)}/events`)
      url.search = new URLSearchParams({
        timeMin: range.start.toISOString(),
        timeMax: range.end.toISOString(),
        singleEvents: 'true',
        maxResults: '2500',
        ...(pageToken ? { pageToken } : {}),
      }).toString()

      const page = await getJson<GoogleEventsPage>(url.toString(), accessToken)
      for (const item of page.items) {
        const event = normalizeGoogleEvent(item, sourceId, calendar.writable)
        if (event) events.push(event)
      }
      pageToken = page.nextPageToken
    } while (pageToken)

    return events
  },
}
