import { hasText } from '../../shared/text'
import type {
  AutoDecline,
  CalendarEvent,
  Contact,
  EventFields,
  GoogleClient,
  Guest,
  InviteReply,
  InviteResponse,
  SpecialEvent,
  WorkingLocation,
  WorkingLocationChange,
} from '../../shared/types'
import { settle } from '../settle'
import { fromRRule, localTimeZone, shiftNaive, toRRule, wallClockShift } from './edits'
import {
  ApiError,
  apiErrorMessage,
  collectPages,
  getJson,
  postJson,
  sendJson,
  type ProviderAdapter,
  type RemoteCalendar,
} from './types'

/** Where MyCal talks to Google. End-to-end tests point these at a local stand-in. */
export interface GoogleEndpoints {
  api: string
  /** The People API, for guest suggestions. */
  people: string
  authorize: string
  token: string
}

export const GOOGLE_ENDPOINTS: GoogleEndpoints = {
  api: 'https://www.googleapis.com/calendar/v3',
  people: 'https://people.googleapis.com/v1',
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
}

const eventUrl = (api: string, calendarId: string, eventId?: string): string =>
  `${api}/calendars/${encodeURIComponent(calendarId)}/events${eventId === undefined ? '' : `/${encodeURIComponent(eventId)}`}`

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
  attendees?: {
    email?: string
    displayName?: string
    self?: boolean
    organizer?: boolean
    /** A room or a piece of equipment, not a person. */
    resource?: boolean
    responseStatus?: string
    comment?: string
  }[]
  organizer?: { self?: boolean }
  guestsCanModify?: boolean
  recurringEventId?: string
  iCalUID?: string
  reminders?: { useDefault?: boolean; overrides?: GoogleReminder[] }
  /** On an occurrence: when the series put it, before any move. */
  originalStartTime?: GoogleTime
  /** On a series: its RRULE and EXDATE lines. */
  recurrence?: string[]
  location?: string
  description?: string
  htmlLink?: string
  hangoutLink?: string
  conferenceData?: { entryPoints?: { entryPointType: string; uri: string }[] }
  eventType?: string
  colorId?: string
  workingLocationProperties?: { type?: 'homeOffice' | 'officeLocation' | 'customLocation' }
}

/**
 * Google's event color IDs as Google Calendar shows them. The API's colors endpoint still returns the
 * older, paler palette, which would not match what the user sees in Google Calendar.
 */
const EVENT_COLORS: Record<string, string> = {
  '1': '#7986cb',
  '2': '#33b679',
  '3': '#8e24aa',
  '4': '#e67c73',
  '5': '#f6bf26',
  '6': '#f4511e',
  '7': '#039be5',
  '8': '#616161',
  '9': '#3f51b5',
  '10': '#0b8043',
  '11': '#d50000',
}

const RESPONSES: Record<string, InviteResponse> = {
  needsAction: 'pending',
  accepted: 'accepted',
  tentative: 'maybe',
  declined: 'declined',
}
const REPLY_STATUS: Record<InviteReply, string> = { accepted: 'accepted', maybe: 'tentative', declined: 'declined' }

const WORKING_LOCATIONS: Record<string, WorkingLocation> = { homeOffice: 'home', officeLocation: 'office' }

/**
 * The recurrence line that leaves one occurrence out of a series: a date for all-day series, a UTC instant
 * for timed ones.
 */
export function exdateFor(start: GoogleTime): string {
  if (start.date !== undefined) return `EXDATE;VALUE=DATE:${start.date.replaceAll('-', '')}`
  const instant = new Date(start.dateTime ?? '').toISOString().replaceAll(/[-:]|\.\d{3}/gu, '')
  return `EXDATE:${instant}`
}

/**
 * Google's request body for a working location; the summary is what Google Calendar shows too. A patch
 * merges nested objects, so the other two kinds are cleared with null.
 */
export function workingLocationBody(
  { kind, label }: WorkingLocationChange,
  { forNewEntry = false } = {},
): Record<string, unknown> {
  const name = label?.trim() ?? ''
  // A new entry has nothing to clear.
  const cleared = forNewEntry ? {} : { homeOffice: null, officeLocation: null, customLocation: null }
  if (kind === 'home') {
    return { summary: 'Home', workingLocationProperties: { ...cleared, type: 'homeOffice', homeOffice: {} } }
  }
  if (kind === 'office') {
    const office = name || 'Office'
    return {
      summary: office,
      workingLocationProperties: { ...cleared, type: 'officeLocation', officeLocation: { label: office } },
    }
  }
  const place = name || 'Other'
  return {
    summary: place,
    workingLocationProperties: { ...cleared, type: 'customLocation', customLocation: { label: place } },
  }
}

function workingLocationOf(event: GoogleEvent): WorkingLocation | undefined {
  if (event.eventType !== 'workingLocation') return undefined
  return WORKING_LOCATIONS[event.workingLocationProperties?.type ?? ''] ?? 'other'
}

interface GoogleReminder {
  /** `popup` is an alert on screen; `email` is not MyCal's to send. */
  method?: string
  minutes?: number
}

const popupMinutes = (reminders: GoogleReminder[] | undefined): number[] =>
  (reminders ?? []).flatMap((r) => (r.method === 'popup' && r.minutes !== undefined ? [r.minutes] : []))

export interface GoogleCalendarListEntry {
  id: string
  summary: string
  /** The name the user gave a calendar shared with them. */
  summaryOverride?: string
  backgroundColor?: string
  primary?: boolean
  accessRole?: 'owner' | 'writer' | 'reader' | 'freeBusyReader'
  defaultReminders?: GoogleReminder[]
}

interface GoogleCalendarListPage {
  items: GoogleCalendarListEntry[]
  nextPageToken?: string
}

interface GoogleEventsPage {
  items: GoogleEvent[]
  nextPageToken?: string
  /** On the last page of a list that has no `orderBy`. */
  nextSyncToken?: string
}

/**
 * Every page of an events list, as single occurrences, with the sync token of the last page. Null when
 * Google answers 410 Gone: the sync token in `query` is too old.
 */
async function listEvents(
  api: string,
  accessToken: string,
  calendarId: string,
  query: Record<string, string>,
  pageToken?: string,
): Promise<{ items: GoogleEvent[]; syncToken?: string } | null> {
  const url = new URL(eventUrl(api, calendarId))
  url.search = new URLSearchParams({
    ...query,
    singleEvents: 'true',
    maxResults: '2500',
    ...(pageToken === undefined ? {} : { pageToken }),
  }).toString()
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })
  if (res.status === 410) return null
  if (!res.ok) throw new ApiError(res.status, apiErrorMessage(res.status, await res.text()))
  const page = (await res.json()) as GoogleEventsPage
  if (!hasText(page.nextPageToken)) {
    return { items: page.items, ...(page.nextSyncToken === undefined ? {} : { syncToken: page.nextSyncToken }) }
  }
  const rest = await listEvents(api, accessToken, calendarId, query, page.nextPageToken)
  return rest && { ...rest, items: [...page.items, ...rest.items] }
}

/** All-day events carry a date; timed ones a date-time with offset, stored as a UTC instant. */
function timeText(time: GoogleTime): string {
  if (time.date !== undefined) return time.date
  if (time.dateTime !== undefined) return new Date(time.dateTime).toISOString()
  throw new Error('Google returned an event without a start or end time')
}

function guestsOf(event: GoogleEvent): Guest[] {
  return (event.attendees ?? [])
    .filter((attendee) => attendee.resource !== true)
    .map((attendee) => ({
      email: attendee.email ?? '',
      ...(attendee.displayName === undefined ? {} : { name: attendee.displayName }),
      response: RESPONSES[attendee.responseStatus ?? ''] ?? 'pending',
      ...(attendee.self === true ? { self: true } : {}),
      ...(attendee.organizer === true ? { organizer: true } : {}),
    }))
}

/** The fields only some events have: a special type, guests and the user's answer, and an own color. */
function optionalParts(event: GoogleEvent): Pick<CalendarEvent, 'kind' | 'response' | 'color' | 'guests'> {
  const guests = guestsOf(event)
  const color = EVENT_COLORS[event.colorId ?? '']
  const response = RESPONSES[event.attendees?.find((a) => a.self === true)?.responseStatus ?? '']
  return {
    ...(event.eventType === 'outOfOffice' || event.eventType === 'focusTime' ? { kind: event.eventType } : {}),
    ...(response === undefined ? {} : { response }),
    ...(guests.length === 0 ? {} : { guests }),
    ...(color === undefined ? {} : { color }),
  }
}

/**
 * What the user may do to an event on one of their calendars. Working locations are set in Google
 * Calendar's settings, not edited as events. As in Google Calendar, an invitation can be deleted from the
 * user's own calendar, though only the organizer can change it.
 */
function permissions(ownCalendar: boolean, organizedByMe: boolean): Pick<CalendarEvent, 'editable' | 'deletable'> {
  if (!ownCalendar) return { editable: false }
  return organizedByMe ? { editable: true } : { editable: false, deletable: true }
}

export function normalizeGoogleEvent(
  event: GoogleEvent,
  sourceId: string,
  calendarWritable: boolean,
  /** The calendar's own alert times, for an event that uses them. */
  defaultReminders: number[] = [],
): CalendarEvent | null {
  if (event.status === 'cancelled') return null

  const allDay = event.start.date !== undefined
  // Events without an organizer field were created on this calendar by its owner. `self` is
  // optional and false by default, so only an explicit true counts.
  const organizedByMe = event.organizer === undefined || event.organizer.self === true
  const workingLocation = workingLocationOf(event)
  const reminders = event.reminders?.useDefault === true ? defaultReminders : popupMinutes(event.reminders?.overrides)

  return {
    id: event.id,
    ...(hasText(event.iCalUID) ? { uid: event.iCalUID } : {}),
    sourceId,
    title: event.summary ?? '(no title)',
    start: timeText(event.start),
    end: timeText(event.end),
    allDay,
    busy: event.transparency !== 'transparent',
    recurring: event.recurringEventId !== undefined,
    ...permissions(workingLocation === undefined && calendarWritable, organizedByMe),
    ...(!organizedByMe && event.guestsCanModify === true ? { guestsCanModify: true as const } : {}),
    location: event.location,
    description: event.description,
    url: event.htmlLink,
    videoUrl: event.hangoutLink ?? event.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri,
    ...optionalParts(event),
    ...(reminders.length === 0 ? {} : { reminders }),
    ...(workingLocation === undefined ? {} : { workingLocation }),
  }
}

const AUTO_DECLINE_MODES: Record<AutoDecline, string> = {
  none: 'declineNone',
  new: 'declineOnlyNewConflictingInvitations',
  all: 'declineAllConflictingInvitations',
}

/** The extra fields that make a new event out of office, focus time or a working location. */
export function specialEventBody(special: SpecialEvent): Record<string, unknown> {
  if (special.kind === 'workingLocation') {
    return {
      ...workingLocationBody(special.location, { forNewEntry: true }),
      eventType: 'workingLocation',
      visibility: 'public',
      transparency: 'transparent',
    }
  }
  const declining = {
    autoDeclineMode: AUTO_DECLINE_MODES[special.autoDecline],
    ...(hasText(special.declineMessage) ? { declineMessage: special.declineMessage } : {}),
  }
  return special.kind === 'outOfOffice'
    ? { eventType: 'outOfOffice', transparency: 'opaque', outOfOfficeProperties: declining }
    : {
        eventType: 'focusTime',
        transparency: 'opaque',
        focusTimeProperties: { ...declining, chatStatus: special.doNotDisturb ? 'doNotDisturb' : 'available' },
      }
}

/**
 * Request body for create and patch. Both date fields are always sent, one as null,
 * because patching an event between all-day and timed otherwise fails. The description
 * is only sent when it changed: it is HTML in Google and the editor works in plain text.
 */
export function googleEventBody(fields: EventFields, previous?: EventFields): Record<string, unknown> {
  const time = (value: string): Record<string, string | null> =>
    fields.allDay
      ? { date: value, dateTime: null, timeZone: null }
      : { dateTime: value, date: null, timeZone: localTimeZone() }
  // An event's type is set when it is created and cannot change later.
  const special = previous === undefined && fields.special ? specialEventBody(fields.special) : {}
  // A working location has only its place and time; Google names it after the place.
  if (fields.special?.kind === 'workingLocation' && previous === undefined) {
    return { start: time(fields.start), end: time(fields.end), ...special }
  }
  return {
    summary: fields.title,
    location: fields.location ?? '',
    transparency: fields.busy ? 'opaque' : 'transparent',
    start: time(fields.start),
    end: time(fields.end),
    ...(previous === undefined || fields.description !== previous.description
      ? { description: fields.description ?? '' }
      : {}),
    ...(fields.repeat ? { recurrence: [`RRULE:${toRRule(fields.repeat, fields.allDay)}`] } : {}),
    // A single event that stops repeating has nothing to stop; a series is handled where it is changed.
    ...special,
  }
}

type Attendees = NonNullable<GoogleEvent['attendees']>

const guestsChanged = (fields: EventFields, previous?: EventFields): boolean =>
  fields.guests !== undefined &&
  [...fields.guests].toSorted().join('\n') !== [...(previous?.guests ?? [])].toSorted().join('\n')

/**
 * The attendee list after the form's change. Entries that stay are kept as Google has them, with their
 * answers; the user's own entry and rooms are not in the form and so always stay.
 */
export function attendeesAfter(current: Attendees, fields: EventFields, previous?: EventFields): Attendees {
  const before = new Set(previous?.guests)
  const after = new Set(fields.guests)
  const kept = current.filter((attendee) => !before.has(attendee.email ?? '') || after.has(attendee.email ?? ''))
  const added = [...after].filter((email) => !kept.some((attendee) => attendee.email === email))
  return [...kept, ...added.map((email) => ({ email }))]
}

/** Whether Google emails the guests. Without guests the question does not come up. */
function sendUpdates(fields: EventFields, previous?: EventFields): string {
  const hasGuests = (fields.guests?.length ?? 0) > 0 || (previous?.guests?.length ?? 0) > 0
  return hasGuests ? `?sendUpdates=${fields.notifyGuests === false ? 'none' : 'all'}` : ''
}

/**
 * A series' recurrence lines after a change of its rule: the new rule, with the days left out of the
 * series kept. No rule makes it a single event. Nothing when the form left the rule alone.
 */
function seriesRecurrence(master: GoogleEvent, fields: EventFields): { recurrence?: string[] } {
  if (fields.repeat === undefined) return {}
  if (fields.repeat === null) return { recurrence: [] }
  const kept = (master.recurrence ?? []).filter((line) => !line.startsWith('RRULE:'))
  return { recurrence: [`RRULE:${toRRule(fields.repeat, fields.allDay)}`, ...kept] }
}

/** When a person is busy, as events without any detail. For a calendar the user cannot read. */
async function busyTimes(
  api: string,
  accessToken: string,
  calendarId: string,
  sourceId: string,
  span: { timeMin: string; timeMax: string },
): Promise<CalendarEvent[]> {
  const answer = await postJson<{
    calendars?: Record<string, { busy?: { start: string; end: string }[]; errors?: { reason: string }[] }>
  }>(`${api}/freeBusy`, accessToken, { ...span, items: [{ id: calendarId }] })
  const found = answer.calendars?.[calendarId]
  if (!found || (found.errors?.length ?? 0) > 0) throw new ApiError(404, `There is no calendar for ${calendarId}.`)
  return (found.busy ?? []).map(({ start, end }) => ({
    id: `busy-${start}`,
    sourceId,
    title: 'Busy',
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
    allDay: false,
    busy: true,
    recurring: false,
    editable: false,
  }))
}

/** Moves a series start or end by a wall-clock delta, in the series' own time zone. */
function shiftGoogleTime(time: GoogleTime, deltaMs: number): GoogleTime {
  if (time.date !== undefined) return { date: shiftNaive(time.date, deltaMs) }
  if (time.dateTime === undefined) throw new Error('Google returned a series without a start or end time')
  return { dateTime: shiftNaive(time.dateTime, deltaMs), timeZone: time.timeZone ?? localTimeZone() }
}

async function seriesId(api: string, accessToken: string, calendarId: string, eventId: string): Promise<string> {
  const instance = await getJson<GoogleEvent>(eventUrl(api, calendarId, eventId), accessToken)
  return instance.recurringEventId ?? eventId
}

export function normalizeGoogleCalendar(entry: GoogleCalendarListEntry): RemoteCalendar {
  return {
    id: entry.id,
    title: entry.summaryOverride ?? entry.summary,
    color: entry.backgroundColor,
    writable: entry.accessRole === 'owner' || entry.accessRole === 'writer',
    ...(entry.primary === true ? { primary: true } : {}),
    ...(popupMinutes(entry.defaultReminders).length === 0
      ? {}
      : { defaultReminders: popupMinutes(entry.defaultReminders) }),
  }
}

/** Google lists calendars in no fixed order; the primary one goes first, like in Google Calendar. */
export function sortGoogleCalendars(entries: GoogleCalendarListEntry[]): GoogleCalendarListEntry[] {
  return entries.toSorted((a, b) => Number(b.primary === true) - Number(a.primary === true))
}

/** The first lets MyCal read contacts; the others add the people written to and the organization's directory. */
const CALENDARS = 'https://www.googleapis.com/auth/calendar'
const READ_CONTACTS = 'https://www.googleapis.com/auth/contacts.readonly'
const CONTACT_SCOPES = [
  READ_CONTACTS,
  'https://www.googleapis.com/auth/contacts.other.readonly',
  'https://www.googleapis.com/auth/directory.readonly',
]

interface Person {
  names?: { displayName?: string }[]
  emailAddresses?: { value?: string }[]
}

/** A page of any of the People API's three lists; each puts its people under its own name. */
interface PeoplePage {
  connections?: Person[]
  otherContacts?: Person[]
  people?: Person[]
  nextPageToken?: string
}

export function createGoogle(
  endpoints: GoogleEndpoints,
  /** The OAuth client to sign in with; null until the user has entered one or the build carries one. */
  client: () => Promise<GoogleClient | null>,
): ProviderAdapter {
  const { api } = endpoints
  return {
    async oauthClient() {
      const own = await client()
      if (!own) throw new Error('MyCal needs a Google client ID and secret first. Add them in Settings.')
      return {
        authorizeUrl: endpoints.authorize,
        tokenUrl: endpoints.token,
        clientId: own.id,
        clientSecret: own.secret,
        scopes: ['openid', 'email', CALENDARS],
        // `consent` makes Google return a refresh token again when an account signs in a second time.
        extraAuthorizeParams: { access_type: 'offline', prompt: 'select_account consent' },
      }
    },

    emailFromClaims: (claims) => String(claims['email']),

    canUseCalendars: (granted) => granted.split(' ').includes(CALENDARS),
    contactScopes: CONTACT_SCOPES,
    canReadContacts: (granted) => granted.split(' ').includes(READ_CONTACTS),

    async fetchContacts(accessToken) {
      const { people } = endpoints
      const lists = [
        { url: `${people}/people/me/connections?personFields=names,emailAddresses`, key: 'connections' },
        { url: `${people}/otherContacts?readMask=names,emailAddresses`, key: 'otherContacts' },
        {
          url: `${people}/people:listDirectoryPeople?readMask=names,emailAddresses&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_CONTACT`,
          key: 'people',
        },
      ] as const
      const outcomes = await settle([...lists], async ({ url, key }) =>
        collectPages(async (cursor) => {
          const page = await getJson<PeoplePage>(
            `${url}&pageSize=1000${cursor === undefined ? '' : `&pageToken=${encodeURIComponent(cursor)}`}`,
            accessToken,
          )
          return { items: page[key] ?? [], next: page.nextPageToken }
        }),
      )
      // An account outside an organization has no directory, and a user may allow only part: one list
      // that answers is enough. With none, the first refusal says why, such as the API not being enabled.
      const failed = outcomes.find((outcome) => !outcome.ok)
      if (failed && outcomes.every((outcome) => !outcome.ok)) throw failed.error
      const byEmail = new Map<string, Contact>()
      for (const person of outcomes.flatMap((outcome) => (outcome.ok ? outcome.value : []))) {
        const name = person.names?.[0]?.displayName
        for (const { value } of person.emailAddresses ?? []) {
          const email = value?.toLowerCase()
          // The first list a person is in wins: own contacts carry the name the user gave them.
          if (hasText(email) && !byEmail.has(email)) byEmail.set(email, { email, ...(hasText(name) ? { name } : {}) })
        }
      }
      return [...byEmail.values()]
    },

    async listCalendars(accessToken) {
      const entries = await collectPages(async (cursor) => {
        const url = new URL(`${api}/users/me/calendarList`)
        if (cursor !== undefined) url.searchParams.set('pageToken', cursor)
        const page = await getJson<GoogleCalendarListPage>(url.toString(), accessToken)
        return { items: page.items, next: page.nextPageToken }
      })
      return sortGoogleCalendars(entries).map((entry) => normalizeGoogleCalendar(entry))
    },

    async createEvent(accessToken, calendar, sourceId, fields, id) {
      const created = await postJson<GoogleEvent>(eventUrl(api, calendar.id) + sendUpdates(fields), accessToken, {
        ...(id === undefined ? {} : { id }),
        ...googleEventBody(fields),
        ...(guestsChanged(fields) ? { attendees: attendeesAfter([], fields) } : {}),
      }).catch(async (error: unknown) => {
        // Taken: a try before this one made it, and its answer was lost.
        if (id === undefined || !(error instanceof ApiError && error.status === 409)) throw error
        return getJson<GoogleEvent>(eventUrl(api, calendar.id, id), accessToken)
      })
      const event = normalizeGoogleEvent(created, sourceId, calendar.writable)
      if (event === null) throw new Error('Google returned the new event as cancelled')
      return event
    },

    async importEvent(accessToken, calendarId, event, keepUid) {
      // A series keeps its hour across a clock change only with the zone it was made in.
      const zone = event.timeZone ?? localTimeZone()
      const time = (value: string): GoogleTime => (event.allDay ? { date: value } : { dateTime: value, timeZone: zone })
      const body = {
        summary: event.title,
        location: event.location ?? '',
        description: event.description ?? '',
        transparency: event.busy ? 'opaque' : 'transparent',
        start: time(event.start),
        end: time(event.end),
        ...(event.series
          ? { recurrence: [...event.series.lines, ...event.series.skipped.map((start) => exdateFor(time(start)))] }
          : {}),
      }
      // Google's import is made for this: a private copy that keeps the UID. A second copy of an event
      // the calendar has cannot keep it, so that one is a plain new event.
      await (keepUid
        ? postJson(eventUrl(api, calendarId, 'import'), accessToken, { ...body, iCalUID: event.uid })
        : postJson(eventUrl(api, calendarId), accessToken, body))
    },

    async updateEvent(accessToken, calendarId, { id, previous, fields, scope }, series) {
      const query = sendUpdates(fields, previous)
      const attendees = (event: GoogleEvent): { attendees?: Attendees } =>
        guestsChanged(fields, previous) ? { attendees: attendeesAfter(event.attendees ?? [], fields, previous) } : {}
      if (scope === 'this') {
        const url = eventUrl(api, calendarId, id)
        // The list goes back whole, so it is read first to keep the other guests' answers.
        const guests = guestsChanged(fields, previous) ? attendees(await getJson<GoogleEvent>(url, accessToken)) : {}
        await sendJson('PATCH', url + query, accessToken, { ...googleEventBody(fields, previous), ...guests })
        return
      }
      const masterId = series?.kept?.masterId ?? (await seriesId(api, accessToken, calendarId, id))
      const master = await getJson<GoogleEvent>(eventUrl(api, calendarId, masterId), accessToken)
      // The shift is worked out once, from the series as it was, and kept before it is sent. A second try
      // sends the same place, also when the first one moved the series and its answer was lost.
      let move = series?.kept
      if (move === undefined) {
        const shift = wallClockShift(previous, fields)
        move = {
          masterId,
          start: { ...shiftGoogleTime(master.start, shift.start) },
          end: { ...shiftGoogleTime(master.end, shift.end) },
        }
        series?.keep(move)
      }
      const { start: _start, end: _end, recurrence: _recurrence, ...rest } = googleEventBody(fields, previous)
      await sendJson('PATCH', eventUrl(api, calendarId, masterId) + query, accessToken, {
        ...rest,
        ...seriesRecurrence(master, fields),
        ...attendees(master),
        start: move.start,
        end: move.end,
      })
    },

    async fetchRepeat(accessToken, calendarId, eventId) {
      const event = await getJson<GoogleEvent>(eventUrl(api, calendarId, eventId), accessToken)
      const master =
        event.recurringEventId === undefined
          ? event
          : await getJson<GoogleEvent>(eventUrl(api, calendarId, event.recurringEventId), accessToken)
      if (master.recurrence === undefined || master.recurrence.length === 0) return null
      const start = master.start.dateTime ?? `${master.start.date}T00:00:00`
      return fromRRule(master.recurrence, new Date(start))
    },

    async setCalendarColor(accessToken, calendarId, color) {
      // colorRgbFormat lets the calendar list take any hex color instead of a palette index.
      const url = `${api}/users/me/calendarList/${encodeURIComponent(calendarId)}?colorRgbFormat=true`
      await sendJson('PATCH', url, accessToken, { backgroundColor: color, foregroundColor: '#ffffff' })
    },

    /**
     * Google rejects any change to one occurrence of a repeating working location series
     * ("malformedWorkingLocationEvent"), but accepts changes to the series and new one-day entries. So one
     * day changes the way Google Calendar does it: a separate entry for the day, and the day left out of
     * the series. The entry comes first, so a failure in between leaves two labels for the day, never none.
     */
    async setWorkingLocation(accessToken, calendarId, eventId, change) {
      const event = await getJson<GoogleEvent>(eventUrl(api, calendarId, eventId), accessToken)
      if (event.recurringEventId === undefined) {
        if (change === null) await sendJson('DELETE', eventUrl(api, calendarId, eventId), accessToken)
        else await sendJson('PATCH', eventUrl(api, calendarId, eventId), accessToken, workingLocationBody(change))
        return
      }
      if (change !== null) {
        await postJson<GoogleEvent>(eventUrl(api, calendarId), accessToken, {
          ...workingLocationBody(change, { forNewEntry: true }),
          eventType: 'workingLocation',
          start: event.start,
          end: event.end,
          visibility: 'public',
          transparency: 'transparent',
        })
      }
      const seriesUrl = eventUrl(api, calendarId, event.recurringEventId)
      const series = await getJson<GoogleEvent>(seriesUrl, accessToken)
      await sendJson('PATCH', seriesUrl, accessToken, {
        recurrence: [...(series.recurrence ?? []), exdateFor(event.originalStartTime ?? event.start)],
      })
    },

    /**
     * Answers an invitation. Google keeps the answer on the user's own entry in the guest list, and a
     * change to that list replaces it, so the whole list is sent back with only that entry changed.
     * `sendUpdates=all` tells the organizer, as answering in Google Calendar does.
     */
    async respond(accessToken, calendarId, eventId, reply, scope, note) {
      const target = scope === 'all' ? await seriesId(api, accessToken, calendarId, eventId) : eventId
      const url = eventUrl(api, calendarId, target)
      const event = await getJson<GoogleEvent>(url, accessToken)
      if (event.attendees?.some((a) => a.self === true) !== true) {
        throw new Error('You are not on the guest list of this event.')
      }
      const attendees = event.attendees.map((attendee) =>
        attendee.self === true
          ? { ...attendee, responseStatus: REPLY_STATUS[reply], ...(note === undefined ? {} : { comment: note }) }
          : attendee,
      )
      await sendJson('PATCH', `${url}?sendUpdates=all`, accessToken, { attendees })
    },

    async moveEvent(accessToken, calendarId, eventId, targetCalendarId) {
      const url = `${eventUrl(api, calendarId, eventId)}/move?destination=${encodeURIComponent(targetCalendarId)}`
      await sendJson('POST', url, accessToken)
    },

    async deleteEvent(accessToken, calendarId, eventId, scope, notifyGuests) {
      const target = scope === 'all' ? await seriesId(api, accessToken, calendarId, eventId) : eventId
      const query = notifyGuests === true ? '?sendUpdates=all' : ''
      await sendJson('DELETE', eventUrl(api, calendarId, target) + query, accessToken)
    },

    async fetchEvents(accessToken, calendar, sourceId, range) {
      const span = { timeMin: range.start.toISOString(), timeMax: range.end.toISOString() }
      const listed = await listEvents(api, accessToken, calendar.id, span).catch((error: unknown) => {
        // Another person's calendar that is not shared with the user: Google still says when they are busy.
        const hidden = error instanceof ApiError && (error.status === 403 || error.status === 404)
        if (calendar.person && hidden) return 'not shared' as const
        throw error
      })
      if (listed === 'not shared') return { events: await busyTimes(api, accessToken, calendar.id, sourceId, span) }
      if (listed === null) throw new Error('Google refused to list the events')
      return {
        events: listed.items.flatMap((item) => {
          const event = normalizeGoogleEvent(item, sourceId, calendar.writable, calendar.defaultReminders)
          // A calendar shared as "free and busy only" gives its events without their titles.
          return event ? [calendar.person && !hasText(item.summary) ? { ...event, title: 'Busy' } : event] : []
        }),
        ...(listed.syncToken === undefined ? {} : { syncToken: listed.syncToken }),
      }
    },

    async fetchChanges(accessToken, calendar, sourceId, syncToken) {
      // Google keeps the time span of the list the token came from; it refuses one given again.
      const listed = await listEvents(api, accessToken, calendar.id, { syncToken })
      if (listed?.syncToken === undefined) return null
      return {
        changed: listed.items.flatMap(
          (item) => normalizeGoogleEvent(item, sourceId, calendar.writable, calendar.defaultReminders) ?? [],
        ),
        removed: listed.items.filter((item) => item.status === 'cancelled').map((item) => item.id),
        syncToken: listed.syncToken,
      }
    },
  }
}
