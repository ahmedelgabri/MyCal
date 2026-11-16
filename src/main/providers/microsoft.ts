import { hasText } from '../../shared/text'
import type { CalendarEvent, EventFields } from '../../shared/types'
import { shiftNaive, wallClockShift } from './edits'
import { collectPages, getJson, postJson, requireEnv, sendJson, type ProviderAdapter } from './types'

const GRAPH = 'https://graph.microsoft.com/v1.0'
const UTC_HEADERS = { Prefer: 'outlook.timezone="UTC"' }

export interface GraphEvent {
  id: string
  subject?: string
  isAllDay: boolean
  isCancelled?: boolean
  showAs?: 'free' | 'tentative' | 'busy' | 'oof' | 'workingElsewhere' | 'unknown'
  responseStatus?: { response?: string }
  isOrganizer?: boolean
  type?: 'singleInstance' | 'occurrence' | 'exception' | 'seriesMaster'
  seriesMasterId?: string
  location?: { displayName?: string }
  /** Plain-text start of the body; the full body is HTML. */
  bodyPreview?: string
  webLink?: string
  onlineMeeting?: { joinUrl?: string } | null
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
  if (event.isCancelled === true) return null

  return {
    id: event.id,
    sourceId,
    title: hasText(event.subject) ? event.subject : '(no title)',
    start: event.isAllDay ? event.start.dateTime.slice(0, 10) : toInstant(event.start.dateTime),
    end: event.isAllDay ? event.end.dateTime.slice(0, 10) : toInstant(event.end.dateTime),
    allDay: event.isAllDay,
    busy: event.showAs !== 'free',
    declined: event.responseStatus?.response === 'declined',
    recurring: event.type === 'occurrence' || event.type === 'exception',
    editable: event.isOrganizer ?? true,
    location: hasText(event.location?.displayName) ? event.location.displayName : undefined,
    description: hasText(event.bodyPreview) ? event.bodyPreview : undefined,
    url: event.webLink,
    videoUrl: event.onlineMeeting?.joinUrl,
  }
}

/**
 * Request body for create and patch. The description is never written: Graph only
 * returns a short plain-text preview of the HTML body, and writing it back would
 * replace the full body.
 */
export function graphEventBody(fields: EventFields): Record<string, unknown> {
  // All-day events start and end at midnight; timed ones are sent as UTC.
  const time = (value: string): { dateTime: string; timeZone: string } =>
    fields.allDay
      ? { dateTime: `${value}T00:00:00`, timeZone: 'UTC' }
      : { dateTime: new Date(value).toISOString().slice(0, 19), timeZone: 'UTC' }
  return {
    subject: fields.title,
    isAllDay: fields.allDay,
    showAs: fields.busy ? 'busy' : 'free',
    location: { displayName: fields.location ?? '' },
    start: time(fields.start),
    end: time(fields.end),
  }
}

async function seriesMasterId(accessToken: string, eventId: string): Promise<string> {
  const event = await getJson<GraphEvent>(`${GRAPH}/me/events/${eventId}?$select=seriesMasterId`, accessToken)
  return event.seriesMasterId ?? eventId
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
  listCalendars: async () => [{ id: 'primary', title: 'Calendar', writable: true }],

  async createEvent(accessToken, _calendar, sourceId, fields) {
    const created = await postJson<GraphEvent>(`${GRAPH}/me/events`, accessToken, graphEventBody(fields), UTC_HEADERS)
    const event = normalizeGraphEvent(created, sourceId)
    if (event === null) throw new Error('Outlook returned the new event as cancelled')
    return event
  },

  async updateEvent(accessToken, _calendarId, { id, previous, fields, scope }) {
    if (scope === 'this') {
      await sendJson('PATCH', `${GRAPH}/me/events/${id}`, accessToken, graphEventBody(fields))
      return
    }
    const masterId = await seriesMasterId(accessToken, id)
    // Without the UTC header Graph returns the series in its own time zone, which is what gets shifted.
    const master = await getJson<GraphEvent>(`${GRAPH}/me/events/${masterId}?$select=start,end`, accessToken)
    const shift = wallClockShift(previous, fields)
    const { start: _start, end: _end, ...rest } = graphEventBody(fields)
    await sendJson('PATCH', `${GRAPH}/me/events/${masterId}`, accessToken, {
      ...rest,
      start: { dateTime: shiftNaive(master.start.dateTime, shift.start), timeZone: master.start.timeZone },
      end: { dateTime: shiftNaive(master.end.dateTime, shift.end), timeZone: master.end.timeZone },
    })
  },

  async deleteEvent(accessToken, _calendarId, eventId, scope) {
    const target = scope === 'all' ? await seriesMasterId(accessToken, eventId) : eventId
    await sendJson('DELETE', `${GRAPH}/me/events/${target}`, accessToken)
  },

  async fetchEvents(accessToken, _calendar, sourceId, range) {
    const first = new URL(`${GRAPH}/me/calendarView`)
    first.search = new URLSearchParams({
      startDateTime: range.start.toISOString(),
      endDateTime: range.end.toISOString(),
      $select:
        'id,subject,isAllDay,isCancelled,showAs,responseStatus,start,end,isOrganizer,type,location,bodyPreview,webLink,onlineMeeting',
      $top: '200',
    }).toString()

    // Graph's next link is a complete URL that already carries the query.
    const items = await collectPages(async (cursor) => {
      const page = await getJson<GraphEventsPage>(cursor ?? first.toString(), accessToken, UTC_HEADERS)
      return { items: page.value, next: page['@odata.nextLink'] }
    })
    return items.flatMap((item) => normalizeGraphEvent(item, sourceId) ?? [])
  },
}
