import type { CalendarEvent } from '../../shared/types'
import { getJson, requireEnv, type ProviderAdapter } from './types'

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

interface GoogleEventsPage {
  items: GoogleEvent[]
  nextPageToken?: string
}

export function normalizeGoogleEvent(event: GoogleEvent, accountId: string): CalendarEvent | null {
  if (event.status === 'cancelled') return null

  const allDay = Boolean(event.start.date)
  const declined = event.attendees?.some((a) => a.self && a.responseStatus === 'declined') ?? false

  return {
    id: event.id,
    accountId,
    title: event.summary ?? '(no title)',
    start: allDay ? event.start.date! : new Date(event.start.dateTime!).toISOString(),
    end: allDay ? event.end.date! : new Date(event.end.dateTime!).toISOString(),
    allDay,
    busy: event.transparency !== 'transparent' && !declined,
  }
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

  async fetchEvents(accessToken, accountId, range) {
    const events: CalendarEvent[] = []
    let pageToken: string | undefined

    do {
      const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events')
      url.search = new URLSearchParams({
        timeMin: range.start.toISOString(),
        timeMax: range.end.toISOString(),
        singleEvents: 'true',
        maxResults: '2500',
        ...(pageToken ? { pageToken } : {}),
      }).toString()

      const page = await getJson<GoogleEventsPage>(url.toString(), accessToken)
      for (const item of page.items) {
        const event = normalizeGoogleEvent(item, accountId)
        if (event) events.push(event)
      }
      pageToken = page.nextPageToken
    } while (pageToken)

    return events
  },
}
