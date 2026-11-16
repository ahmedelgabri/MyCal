import type { CalendarEvent } from '../../shared/types'
import { getJson, requireEnv, type ProviderAdapter } from './types'

export interface GraphEvent {
  id: string
  subject?: string
  isAllDay: boolean
  isCancelled?: boolean
  showAs?: 'free' | 'tentative' | 'busy' | 'oof' | 'workingElsewhere' | 'unknown'
  responseStatus?: { response?: string }
  /** With `Prefer: outlook.timezone="UTC"`, dateTime is UTC without an offset suffix. */
  start: { dateTime: string; timeZone: string }
  end: { dateTime: string; timeZone: string }
}

interface GraphEventsPage {
  value: GraphEvent[]
  '@odata.nextLink'?: string
}

const toInstant = (utcWithoutOffset: string): string => new Date(`${utcWithoutOffset}Z`).toISOString()

export function normalizeGraphEvent(event: GraphEvent, sourceId: string): CalendarEvent | null {
  if (event.isCancelled) return null

  return {
    id: event.id,
    sourceId,
    title: event.subject || '(no title)',
    start: event.isAllDay ? event.start.dateTime.slice(0, 10) : toInstant(event.start.dateTime),
    end: event.isAllDay ? event.end.dateTime.slice(0, 10) : toInstant(event.end.dateTime),
    allDay: event.isAllDay,
    busy: event.showAs !== 'free' && event.responseStatus?.response !== 'declined',
  }
}

export const microsoft: ProviderAdapter = {
  oauthClient: () => ({
    authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    clientId: requireEnv('MAIN_VITE_MICROSOFT_CLIENT_ID', import.meta.env.MAIN_VITE_MICROSOFT_CLIENT_ID),
    scopes: ['openid', 'email', 'profile', 'offline_access', 'https://graph.microsoft.com/Calendars.ReadWrite'],
    // Entra accepts any port for a registered `http://localhost` redirect on desktop clients.
    redirectHost: 'localhost',
    scopeOnRefresh: true,
    extraAuthorizeParams: { prompt: 'select_account' },
  }),

  // Personal Microsoft accounts often omit `email`; `preferred_username` holds the sign-in address.
  emailFromClaims: (claims) => String(claims['email'] ?? claims['preferred_username']),

  // Only the default calendar for now; Graph's /me/calendars can list the rest later.
  listCalendars: async () => [{ id: 'primary', title: 'Calendar' }],

  async fetchEvents(accessToken, _calendarId, sourceId, range) {
    const events: CalendarEvent[] = []
    const first = new URL('https://graph.microsoft.com/v1.0/me/calendarView')
    first.search = new URLSearchParams({
      startDateTime: range.start.toISOString(),
      endDateTime: range.end.toISOString(),
      $select: 'id,subject,isAllDay,isCancelled,showAs,responseStatus,start,end',
      $top: '200',
    }).toString()

    let next: string | undefined = first.toString()
    while (next) {
      const page: GraphEventsPage = await getJson<GraphEventsPage>(next, accessToken, {
        Prefer: 'outlook.timezone="UTC"',
      })
      for (const item of page.value) {
        const event = normalizeGraphEvent(item, sourceId)
        if (event) events.push(event)
      }
      next = page['@odata.nextLink']
    }

    return events
  },
}
