import type { CalendarEvent } from '../../shared/types'
import { getJson, requireEnv, type ProviderAdapter, type RemoteCalendar } from './types'

interface GoogleTime {
  dateTime?: string
  date?: string
}

export interface GoogleEvent {
  id: string
  status?: 'confirmed' | 'tentative' | 'cancelled'
  summary?: string
  start: GoogleTime
  end: GoogleTime
  transparency?: 'opaque' | 'transparent'
  attendees?: { self?: boolean; responseStatus?: string }[]
}

export interface GoogleCalendarListEntry {
  id: string
  summary: string
  /** The name the user gave a calendar shared with them. */
  summaryOverride?: string
  backgroundColor?: string
  primary?: boolean
}

interface GoogleCalendarListPage {
  items: GoogleCalendarListEntry[]
  nextPageToken?: string
}

interface GoogleEventsPage {
  items: GoogleEvent[]
  nextPageToken?: string
}

export function normalizeGoogleEvent(event: GoogleEvent, sourceId: string): CalendarEvent | null {
  if (event.status === 'cancelled') return null

  const allDay = Boolean(event.start.date)
  const declined = event.attendees?.some((a) => a.self && a.responseStatus === 'declined') ?? false

  return {
    id: event.id,
    sourceId,
    title: event.summary ?? '(no title)',
    start: allDay ? event.start.date! : new Date(event.start.dateTime!).toISOString(),
    end: allDay ? event.end.date! : new Date(event.end.dateTime!).toISOString(),
    allDay,
    busy: event.transparency !== 'transparent' && !declined,
  }
}

export function normalizeGoogleCalendar(entry: GoogleCalendarListEntry): RemoteCalendar {
  return { id: entry.id, title: entry.summaryOverride ?? entry.summary, color: entry.backgroundColor }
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

  async fetchEvents(accessToken, calendarId, sourceId, range) {
    const events: CalendarEvent[] = []
    let pageToken: string | undefined

    do {
      const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`)
      url.search = new URLSearchParams({
        timeMin: range.start.toISOString(),
        timeMax: range.end.toISOString(),
        singleEvents: 'true',
        maxResults: '2500',
        ...(pageToken ? { pageToken } : {}),
      }).toString()

      const page = await getJson<GoogleEventsPage>(url.toString(), accessToken)
      for (const item of page.items) {
        const event = normalizeGoogleEvent(item, sourceId)
        if (event) events.push(event)
      }
      pageToken = page.nextPageToken
    } while (pageToken)

    return events
  },
}
