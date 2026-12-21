import { randomUUID } from 'node:crypto'

import { Effect, Result, Schema } from 'effect'

import {
  ApiError,
  BadAnswer,
  MissingClient,
  NotAGuest,
  NotFound,
  type KeychainFailed,
  type StoreFailed,
} from '../../shared/errors'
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
  Room,
  SpecialEvent,
  WorkingLocation,
  WorkingLocationChange,
} from '../../shared/types'
import type { Written } from '../engine/io'
import { firstReason, shownFields, type BlockFacts, type OriginalFacts } from '../engine/reads'
import { fromGoogle, googleUntag, toGoogle, type BlockTag } from '../engine/tag'
import { errorMessage } from '../settle'
import { fromRRule, localTimeZone, shiftNaive, timingChanged, toRRule, wallClockShift } from './edits'
import {
  answerOf,
  collectPages,
  eachDecoded,
  fetchAnswer,
  getJson,
  jsonOf,
  postJson,
  refusal,
  sendJson,
  type Page,
  type ProviderAdapter,
  type RemoteCalendar,
  type RequestError,
} from './types'

/** Where MyCal talks to Google. End-to-end tests point these at a local stand-in. */
export interface GoogleEndpoints {
  api: string
  /** The People API, for guest suggestions. */
  people: string
  /** The Admin SDK's directory, for a Workspace's list of rooms. */
  admin: string
  authorize: string
  token: string
}

export const GOOGLE_ENDPOINTS: GoogleEndpoints = {
  api: 'https://www.googleapis.com/calendar/v3',
  people: 'https://people.googleapis.com/v1',
  admin: 'https://admin.googleapis.com/admin/directory/v1',
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
}

const eventUrl = (api: string, calendarId: string, eventId?: string): string =>
  `${api}/calendars/${encodeURIComponent(calendarId)}/events${eventId === undefined ? '' : `/${encodeURIComponent(eventId)}`}`

/*
 * Google's answers as MyCal reads them: only the fields MyCal uses, and a kind Google may add to later,
 * such as an event's type or status, as any string, so that a new one does not fail the read.
 */
const text = Schema.optionalKey(Schema.String)
const flag = Schema.optionalKey(Schema.Boolean)

const GoogleTimeSchema = Schema.Struct({ dateTime: text, date: text, timeZone: text })
type GoogleTime = typeof GoogleTimeSchema.Type
/** A cancelled occurrence in a list of changes has no times. */
const eventTime = GoogleTimeSchema.pipe(Schema.withDecodingDefaultKey(Effect.succeed({})))

const GoogleReminderSchema = Schema.Struct({
  /** `popup` is an alert on screen; `email` is not MyCal's to send. */
  method: text,
  minutes: Schema.optionalKey(Schema.Number),
})
type GoogleReminder = typeof GoogleReminderSchema.Type

/**
 * A guest or a room. A change to the guest list sends the list back whole, so the fields MyCal does not
 * read, such as whether a guest is optional, are kept.
 */
const AttendeeSchema = Schema.StructWithRest(
  Schema.Struct({
    email: text,
    displayName: text,
    self: flag,
    organizer: flag,
    /** A room or a piece of equipment, not a person. */
    resource: flag,
    responseStatus: text,
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
)

const GoogleEventSchema = Schema.Struct({
  id: Schema.String,
  /** Changes whenever the event changes; sent as `If-Match` so a write cannot undo a change it did not see. */
  etag: text,
  status: text,
  summary: text,
  start: eventTime,
  end: eventTime,
  transparency: text,
  attendees: Schema.optionalKey(Schema.Array(AttendeeSchema)),
  organizer: Schema.optionalKey(Schema.Struct({ self: flag })),
  guestsCanModify: flag,
  recurringEventId: text,
  iCalUID: text,
  reminders: Schema.optionalKey(
    Schema.Struct({ useDefault: flag, overrides: Schema.optionalKey(Schema.Array(GoogleReminderSchema)) }),
  ),
  /** On an occurrence: when the series put it, before any move. */
  originalStartTime: Schema.optionalKey(GoogleTimeSchema),
  /** On a series: its RRULE and EXDATE lines. */
  recurrence: Schema.optionalKey(Schema.Array(Schema.String)),
  location: text,
  description: text,
  htmlLink: text,
  hangoutLink: text,
  conferenceData: Schema.optionalKey(
    Schema.Struct({
      entryPoints: Schema.optionalKey(Schema.Array(Schema.Struct({ entryPointType: text, uri: text }))),
    }),
  ),
  eventType: text,
  colorId: text,
  workingLocationProperties: Schema.optionalKey(Schema.Struct({ type: text })),
  /**
   * Holds MyCal's tag on a block; see `engine/tag.ts`. "Private" means kept on this calendar's copy only:
   * anyone who can read the calendar through the API can read them.
   */
  extendedProperties: Schema.optionalKey(
    Schema.Struct({ private: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)) }),
  ),
})
export type GoogleEvent = typeof GoogleEventSchema.Type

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
function workingLocationBody(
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

const popupMinutes = (reminders: readonly GoogleReminder[] | undefined): number[] =>
  (reminders ?? []).flatMap((r) => (r.method === 'popup' && r.minutes !== undefined ? [r.minutes] : []))

const GoogleCalendarListEntrySchema = Schema.Struct({
  id: Schema.String,
  summary: Schema.String,
  /** The name the user gave a calendar shared with them. */
  summaryOverride: text,
  backgroundColor: text,
  primary: flag,
  conferenceProperties: Schema.optionalKey(
    Schema.Struct({ allowedConferenceSolutionTypes: Schema.optionalKey(Schema.Array(Schema.String)) }),
  ),
  /** owner, writer, reader or freeBusyReader. */
  accessRole: text,
  defaultReminders: Schema.optionalKey(Schema.Array(GoogleReminderSchema)),
})
export type GoogleCalendarListEntry = typeof GoogleCalendarListEntrySchema.Type

const listItems = Schema.optionalKey(Schema.Array(Schema.Unknown))
/**
 * A page of a list. Its items are read one by one, so that one MyCal cannot read leaves only itself out.
 * The People API puts them under the name of its list.
 */
const PageSchema = Schema.Struct({
  items: listItems,
  connections: listItems,
  otherContacts: listItems,
  people: listItems,
  nextPageToken: text,
  /** On the last page of an events list that has no `orderBy`. */
  nextSyncToken: text,
  defaultReminders: Schema.optionalKey(Schema.Array(GoogleReminderSchema)),
})

/** One page of a list, with the items `schema` reads under `key`. */
const pageOf = <A>(
  url: string,
  accessToken: string,
  key: 'items' | 'connections' | 'otherContacts' | 'people',
  what: string,
  schema: Schema.Decoder<A>,
): Effect.Effect<Page<A>, RequestError> =>
  getJson(url, accessToken, PageSchema).pipe(
    Effect.flatMap((page) =>
      eachDecoded(what, schema, page[key] ?? []).pipe(
        Effect.map((kept) => ({ items: kept, next: page.nextPageToken })),
      ),
    ),
  )

interface GoogleEventList {
  items: GoogleEvent[]
  syncToken?: string
  defaultReminders?: number[]
}

/** Google can change reminder defaults even when no event changed. */
const EVENT_LIST_FIELDS =
  'nextPageToken,nextSyncToken,defaultReminders,items(id,etag,status,summary,start,end,transparency,attendees,organizer/self,guestsCanModify,recurringEventId,iCalUID,reminders,originalStartTime,recurrence,location,description,htmlLink,hangoutLink,conferenceData/entryPoints(entryPointType,uri),eventType,colorId,workingLocationProperties/type,extendedProperties/private)'

/**
 * Every page of an events list, as single occurrences, with the sync token of the last page. Null when
 * Google answers 410 Gone: the sync token in `query` is too old.
 */
const listEvents = Effect.fn('google.listEvents')(function* (
  api: string,
  accessToken: string,
  calendarId: string,
  query: Record<string, string>,
): Effect.fn.Return<GoogleEventList | null, RequestError> {
  const all: GoogleEvent[] = []
  let pageToken: string | undefined
  for (;;) {
    const url = new URL(eventUrl(api, calendarId))
    url.search = new URLSearchParams({
      ...query,
      singleEvents: 'true',
      maxResults: '2500',
      fields: EVENT_LIST_FIELDS,
      ...(pageToken === undefined ? {} : { pageToken }),
    }).toString()
    const res = yield* fetchAnswer(url, { headers: { Authorization: `Bearer ${accessToken}` } })
    if (res.status === 410) return null
    if (!res.ok) return yield* refusal(res)
    const page = yield* jsonOf(res, PageSchema)
    all.push(...(yield* eachDecoded('Google events', GoogleEventSchema, page.items ?? [])))
    if (!hasText(page.nextPageToken)) {
      return {
        items: all,
        ...(page.nextSyncToken === undefined ? {} : { syncToken: page.nextSyncToken }),
        ...(page.defaultReminders === undefined ? {} : { defaultReminders: popupMinutes(page.defaultReminders) }),
      }
    }
    pageToken = page.nextPageToken
  }
})

/** An ID Google takes for a new event, from a UUID: 32 hex digits, which are in Google's ID alphabet (0-9, a-v). */
export const googleIdOf = (uuid: string): string => uuid.replaceAll('-', '')

/** Reads Google's answer with a pure helper that throws when the answer lacks what it needs, such as a start. */
const readAnswer = <A>(read: () => A): Effect.Effect<A, BadAnswer> =>
  Effect.try({ try: read, catch: (error) => new BadAnswer({ message: errorMessage(error) }) })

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

function roomsOf(event: GoogleEvent): Room[] {
  return (event.attendees ?? [])
    .filter((attendee) => attendee.resource === true)
    .map((room) => ({
      email: room.email ?? '',
      name: room.displayName ?? room.email ?? '',
      response: RESPONSES[room.responseStatus ?? ''] ?? 'pending',
    }))
}

/** The fields only some events have: a special type, guests, rooms and the user's answer, and an own color. */
function optionalParts(
  event: GoogleEvent,
): Pick<CalendarEvent, 'kind' | 'response' | 'color' | 'guests' | 'rooms' | 'revision' | 'tag'> {
  const guests = guestsOf(event)
  const tag = fromGoogle(event.extendedProperties?.private)
  const rooms = roomsOf(event)
  const color = EVENT_COLORS[event.colorId ?? '']
  const response = RESPONSES[event.attendees?.find((a) => a.self === true)?.responseStatus ?? '']
  return {
    ...(event.eventType === 'outOfOffice' || event.eventType === 'focusTime' ? { kind: event.eventType } : {}),
    ...(response === undefined ? {} : { response }),
    ...(guests.length === 0 ? {} : { guests }),
    ...(rooms.length === 0 ? {} : { rooms }),
    ...(color === undefined ? {} : { color }),
    ...(hasText(event.etag) ? { revision: event.etag } : {}),
    ...(tag === undefined ? {} : { tag }),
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

/** A Google event as a block, for the engine (`engine/reads.ts`). A cancelled event is a deleted one. */
function googleBlockFacts(event: GoogleEvent, calendar: RemoteCalendar, sourceId: string): BlockFacts {
  if (event.status === 'cancelled') return { kind: 'missing' }
  const shown = normalizeGoogleEvent(event, sourceId, calendar.writable)
  if (shown === null || !hasText(event.etag)) return { kind: 'unknown', reason: 'Google gave no version' }
  const why = firstReason([
    [event.recurringEventId !== undefined || (event.recurrence?.length ?? 0) > 0, 'repeats'],
    [(event.attendees?.length ?? 0) > 0, 'has guests'],
    [event.organizer !== undefined && event.organizer.self !== true, 'someone else organizes it'],
    [event.eventType !== undefined && event.eventType !== 'default', 'a special event'],
    [!calendar.writable, 'on a read-only calendar'],
  ])
  return {
    kind: 'found',
    etag: event.etag,
    ...(shown.tag === undefined ? {} : { stored: shown.tag }),
    ordinary: why === undefined,
    ...(why === undefined ? {} : { why }),
    fields: shownFields(shown),
  }
}

/** A Google event as an original, for the engine. A cancelled occurrence keeps its ID and its original start. */
function googleOriginalFacts(event: GoogleEvent, sourceId: string): OriginalFacts {
  const slot = event.originalStartTime === undefined ? '' : timeText(event.originalStartTime)
  const identity = {
    ...(hasText(event.iCalUID) ? { uid: event.iCalUID } : {}),
    slot,
    series: event.recurringEventId ?? '',
  }
  const shown = event.status === 'cancelled' ? null : normalizeGoogleEvent(event, sourceId, false)
  if (shown === null) return { kind: 'cancelled', ...identity }
  if (!hasText(event.etag)) return { kind: 'unknown', reason: 'Google gave no version' }
  return {
    kind: 'found',
    ...identity,
    tagged: shown.tag !== undefined,
    ...(shown.response === undefined ? {} : { selfAnswer: shown.response }),
    fields: shownFields(shown),
    version: event.etag,
  }
}

// An omitted reminders field lets the destination calendar alert for the copy.
const QUIET_BLOCK = { reminders: { useDefault: false, overrides: [] } }

/** A block's body: what it shows and its tag. It never has guests, so no one is told about it. */
const googleBlockBody = (fields: EventFields, tag: BlockTag): Record<string, unknown> => ({
  ...googleEventBody(fields),
  ...QUIET_BLOCK,
  extendedProperties: { private: toGoogle(tag) },
})

/**
 * A block Google answered with, as written and as the stored events keep it. An answer MyCal cannot read
 * is unclear: the engine reads the block back, and sends nothing again.
 */
const written = (event: GoogleEvent, calendar: RemoteCalendar, sourceId: string): Effect.Effect<Written, BadAnswer> =>
  readAnswer((): Written => {
    const fresh = normalizeGoogleEvent(event, sourceId, calendar.writable, calendar.defaultReminders)
    return {
      answer: { kind: 'done', ...(event.etag === undefined ? {} : { etag: event.etag }) },
      ...(fresh === null ? {} : { fresh }),
    }
  })

const AUTO_DECLINE_MODES: Record<AutoDecline, string> = {
  none: 'declineNone',
  new: 'declineOnlyNewConflictingInvitations',
  all: 'declineAllConflictingInvitations',
}

/** The extra fields that make a new event out of office, focus time or a working location. */
function specialEventBody(special: SpecialEvent): Record<string, unknown> {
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
 * When sending times, clear the unused date field so a switch between all-day and timed works.
 * Send the description only when it changed: it is HTML in Google and the editor uses plain text.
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
    // A title or guest edit must not replace the meeting's own time zone with the Mac's.
    ...(previous === undefined || timingChanged(previous, fields)
      ? { start: time(fields.start), end: time(fields.end) }
      : {}),
    ...(previous === undefined || fields.description !== previous.description
      ? { description: fields.description ?? '' }
      : {}),
    ...(fields.repeat ? { recurrence: [`RRULE:${toRRule(fields.repeat, fields.allDay)}`] } : {}),
    // A single event that stops repeating has nothing to stop; a series is handled where it is changed.
    ...special,
  }
}

type Attendees = NonNullable<GoogleEvent['attendees']>

const sameList = (now: readonly string[] | undefined, before: readonly string[] | undefined): boolean =>
  now === undefined || [...now].toSorted().join('\n') === [...(before ?? [])].toSorted().join('\n')

/** Whether the guests or the rooms differ from before; either one changes Google's attendee list. */
const attendeesChanged = (fields: EventFields, previous?: EventFields): boolean =>
  !sameList(fields.guests, previous?.guests) ||
  !sameList(
    fields.rooms?.map((room) => room.email),
    previous?.rooms?.map((room) => room.email),
  )

const lower = (email: string): string => email.toLowerCase()

/**
 * The attendee list after the form's change. Entries that stay are kept as Google has them, with their
 * answers; the user's own entry is not in the form and so always stays. A room is an attendee marked as a
 * resource; without rooms in the change, the rooms stay as they are.
 */
function attendeesAfter(current: Attendees, fields: EventFields, previous?: EventFields): Attendees {
  const before = new Set((previous?.guests ?? []).map(lower))
  const after = new Set((fields.guests ?? []).map(lower))
  const rooms = fields.rooms && new Set(fields.rooms.map((room) => lower(room.email)))
  const stays = (attendee: Attendees[number]): boolean => {
    const email = lower(attendee.email ?? '')
    if (attendee.resource === true) return rooms === undefined || rooms.has(email)
    return !before.has(email) || after.has(email)
  }
  const kept = current.filter((attendee) => stays(attendee))
  const has = (email: string): boolean => kept.some((attendee) => lower(attendee.email ?? '') === lower(email))
  return [
    ...kept,
    ...(fields.guests ?? []).filter((email) => !has(email)).map((email) => ({ email })),
    ...(fields.rooms ?? [])
      .filter(({ email }) => !has(email))
      .map(({ email, name }) => ({ email, displayName: name, resource: true })),
  ]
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

/** Google's answer to when calendars are busy: an error for a calendar it cannot tell about. */
const FreeBusySchema = Schema.Struct({
  calendars: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        busy: Schema.optionalKey(Schema.Array(Schema.Struct({ start: Schema.String, end: Schema.String }))),
        errors: Schema.optionalKey(Schema.Array(Schema.Unknown)),
      }),
    ),
  ),
})

/** When a person is busy, as events without any detail. For a calendar the user cannot read. */
const busyTimes = Effect.fn('google.busyTimes')(function* (
  api: string,
  accessToken: string,
  calendarId: string,
  sourceId: string,
  span: { timeMin: string; timeMax: string },
): Effect.fn.Return<CalendarEvent[], RequestError> {
  const answer = yield* postJson(`${api}/freeBusy`, accessToken, FreeBusySchema, {
    ...span,
    items: [{ id: calendarId }],
  })
  const found = answer.calendars?.[calendarId]
  if (!found || (found.errors?.length ?? 0) > 0) {
    return yield* new NotFound({ message: `There is no calendar for ${calendarId}.` })
  }
  return yield* readAnswer(() =>
    (found.busy ?? []).map(({ start, end }) => ({
      id: `busy-${start}`,
      sourceId,
      title: 'Busy',
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      allDay: false,
      busy: true,
      recurring: false,
      editable: false,
    })),
  )
})

const normalizeCalendarItems = (
  listed: GoogleEventList,
  calendar: Pick<RemoteCalendar, 'writable' | 'defaultReminders' | 'person'>,
  sourceId: string,
): CalendarEvent[] =>
  listed.items.flatMap((item) => {
    const event = normalizeGoogleEvent(
      item,
      sourceId,
      calendar.writable,
      listed.defaultReminders ?? calendar.defaultReminders,
    )
    // A calendar shared as "free and busy only" gives its events without their titles.
    return event ? [calendar.person && !hasText(item.summary) ? { ...event, title: 'Busy' } : event] : []
  })

/** Moves a series start or end by a wall-clock delta, in the series' own time zone. */
function shiftGoogleTime(time: GoogleTime, deltaMs: number): GoogleTime {
  if (time.date !== undefined) return { date: shiftNaive(time.date, deltaMs) }
  if (time.dateTime === undefined) throw new Error('Google returned a series without a start or end time')
  // A UTC timestamp without an explicit timeZone must stay UTC instead of shifting into the local zone.
  if (time.timeZone === undefined && time.dateTime.endsWith('Z')) {
    return { dateTime: `${shiftNaive(time.dateTime, deltaMs)}Z` }
  }
  return { dateTime: shiftNaive(time.dateTime, deltaMs), timeZone: time.timeZone ?? localTimeZone() }
}

const seriesId = (
  api: string,
  accessToken: string,
  calendarId: string,
  eventId: string,
): Effect.Effect<string, RequestError> =>
  getJson(eventUrl(api, calendarId, eventId), accessToken, GoogleEventSchema).pipe(
    Effect.map((instance) => instance.recurringEventId ?? eventId),
  )

export function normalizeGoogleCalendar(entry: GoogleCalendarListEntry): RemoteCalendar {
  const solutions = entry.conferenceProperties?.allowedConferenceSolutionTypes
  return {
    id: entry.id,
    title: entry.summaryOverride ?? entry.summary,
    color: entry.backgroundColor,
    writable: entry.accessRole === 'owner' || entry.accessRole === 'writer',
    ...(entry.primary === true ? { primary: true } : {}),
    ...(solutions === undefined ? {} : { canAddMeet: solutions.includes('hangoutsMeet') }),
    ...(popupMinutes(entry.defaultReminders).length === 0
      ? {}
      : { defaultReminders: popupMinutes(entry.defaultReminders) }),
  }
}

/** Google lists calendars in no fixed order; the primary one goes first, like in Google Calendar. */
function sortGoogleCalendars(entries: readonly GoogleCalendarListEntry[]): GoogleCalendarListEntry[] {
  return entries.toSorted((a, b) => Number(b.primary === true) - Number(a.primary === true))
}

/** Lets MyCal read a Workspace's list of rooms; Google gives the list only to an admin, or to whom an admin lets. */
const LIST_ROOMS = 'https://www.googleapis.com/auth/admin.directory.resource.calendar.readonly'

/** A Workspace's room or other thing to book, as the Admin SDK lists it. */
const ResourceSchema = Schema.Struct({ resourceEmail: text, resourceName: text, generatedResourceName: text })

const CALENDARS = 'https://www.googleapis.com/auth/calendar'
const READ_CONTACTS = 'https://www.googleapis.com/auth/contacts.readonly'
const CONTACT_SCOPES = [
  READ_CONTACTS,
  'https://www.googleapis.com/auth/contacts.other.readonly',
  'https://www.googleapis.com/auth/directory.readonly',
]

const PersonSchema = Schema.Struct({
  names: Schema.optionalKey(Schema.Array(Schema.Struct({ displayName: text }))),
  emailAddresses: Schema.optionalKey(Schema.Array(Schema.Struct({ value: text }))),
})
type Person = typeof PersonSchema.Type

function addContacts(byEmail: Map<string, Contact>, person: Person): void {
  const name = person.names?.[0]?.displayName
  for (const { value } of person.emailAddresses ?? []) {
    const email = value?.toLowerCase()
    // The first list a person is in wins: own contacts carry the name the user gave them.
    if (hasText(email) && !byEmail.has(email)) byEmail.set(email, { email, ...(hasText(name) ? { name } : {}) })
  }
}

/**
 * The condition that holds a write to the event MyCal means: the event at that ID must still have the
 * UID MyCal holds for it, and the write goes only if the event did not change since this read. An ID
 * that holds another event now is refused, as an event that changed is.
 */
const heldTo = (event: GoogleEvent, uid: string): Effect.Effect<Record<string, string>, ApiError> =>
  event.iCalUID === uid && hasText(event.etag)
    ? Effect.succeed({ 'If-Match': event.etag })
    : Effect.fail(new ApiError({ status: 412, message: 'The event changed at Google. Refresh and try again.' }))

export function createGoogle(
  endpoints: GoogleEndpoints,
  /** The OAuth client to sign in with; null until the user has entered one or the build carries one. */
  client: () => Effect.Effect<GoogleClient | null, StoreFailed | KeychainFailed>,
): ProviderAdapter {
  const { api } = endpoints
  /**
   * One event read for the block engine, cancelled ones included. Only this read's own 410 says the event
   * was deleted, not one from finding the calendar or signing in.
   */
  const readForEngine = <A extends BlockFacts | OriginalFacts>(
    accessToken: string,
    calendarId: string,
    eventId: string,
    judge: (event: GoogleEvent) => A,
  ): Effect.Effect<A | { kind: 'missing' }, RequestError> =>
    getJson(eventUrl(api, calendarId, eventId), accessToken, GoogleEventSchema).pipe(
      Effect.flatMap((event) => readAnswer(() => judge(event))),
      Effect.catchIf(
        (error) => error instanceof ApiError && error.status === 410,
        () => Effect.succeed({ kind: 'missing' as const }),
      ),
    )

  return {
    oauthClient: Effect.fn('google.oauthClient')(function* () {
      const own = yield* client()
      if (!own) {
        return yield* new MissingClient({
          message: 'MyCal needs a Google client ID and secret first. Add them in Settings.',
        })
      }
      return {
        authorizeUrl: endpoints.authorize,
        tokenUrl: endpoints.token,
        clientId: own.id,
        clientSecret: own.secret,
        scopes: ['openid', 'email', CALENDARS, ...CONTACT_SCOPES, LIST_ROOMS],
        // `consent` makes Google return a refresh token again when an account signs in a second time.
        extraAuthorizeParams: { access_type: 'offline', prompt: 'select_account consent' },
      }
    }),

    emailFromClaims: (claims) => String(claims['email']),

    canUseCalendars: (granted) => granted.split(' ').includes(CALENDARS),
    canReadContacts: (granted) => granted.split(' ').includes(READ_CONTACTS),

    listRooms: (accessToken) =>
      collectPages((cursor) => {
        const url = new URL(`${endpoints.admin}/customer/my_customer/resources/calendars`)
        url.searchParams.set('maxResults', '500')
        if (cursor !== undefined) url.searchParams.set('pageToken', cursor)
        return pageOf(url.toString(), accessToken, 'items', 'Google rooms', ResourceSchema)
      }).pipe(
        Effect.map((items) =>
          items.flatMap(({ resourceEmail, resourceName, generatedResourceName }) =>
            hasText(resourceEmail)
              ? [{ email: resourceEmail, name: generatedResourceName ?? resourceName ?? resourceEmail }]
              : [],
          ),
        ),
        // Not an admin, no permission, or no Workspace: Google refuses the list, and MyCal offers what it has.
        Effect.catchTag('ApiError', (error) =>
          error.status === 400 || error.status === 403 || error.status === 404
            ? Effect.succeed(null)
            : Effect.fail(error),
        ),
      ),

    fetchContacts: Effect.fn('google.fetchContacts')(function* (accessToken) {
      const { people } = endpoints
      const lists = [
        { url: `${people}/people/me/connections?personFields=names,emailAddresses`, key: 'connections' },
        { url: `${people}/otherContacts?readMask=names,emailAddresses`, key: 'otherContacts' },
        {
          url: `${people}/people:listDirectoryPeople?readMask=names,emailAddresses&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_CONTACT`,
          key: 'people',
        },
      ] as const
      const outcomes = yield* Effect.forEach(
        lists,
        ({ url, key }) =>
          Effect.result(
            collectPages((cursor) =>
              pageOf(
                `${url}&pageSize=1000${cursor === undefined ? '' : `&pageToken=${encodeURIComponent(cursor)}`}`,
                accessToken,
                key,
                'Google contacts',
                PersonSchema,
              ),
            ),
          ),
        { concurrency: 'unbounded' },
      )
      // An account outside an organization has no directory, and a user may allow only part: one list
      // that answers is enough. With none, the first refusal says why, such as the API not being enabled.
      const failed = outcomes.find((outcome) => Result.isFailure(outcome))
      if (failed && outcomes.every((outcome) => Result.isFailure(outcome))) return yield* Effect.fail(failed.failure)
      const byEmail = new Map<string, Contact>()
      for (const person of outcomes.flatMap((outcome) => (Result.isSuccess(outcome) ? outcome.success : []))) {
        addContacts(byEmail, person)
      }
      return [...byEmail.values()]
    }),

    freeAt: (accessToken, calendarIds, { start, end }) =>
      postJson(`${api}/freeBusy`, accessToken, FreeBusySchema, {
        timeMin: start,
        timeMax: end,
        items: calendarIds.map((id) => ({ id })),
      }).pipe(
        Effect.map(
          (answer) =>
            new Map(
              calendarIds.flatMap((id) => {
                const found = answer.calendars?.[id]
                return !found || (found.errors?.length ?? 0) > 0 ? [] : [[id, (found.busy?.length ?? 0) === 0] as const]
              }),
            ),
        ),
      ),

    listCalendars: (accessToken) =>
      collectPages((cursor) => {
        const url = new URL(`${api}/users/me/calendarList`)
        if (cursor !== undefined) url.searchParams.set('pageToken', cursor)
        return pageOf(url.toString(), accessToken, 'items', 'Google calendars', GoogleCalendarListEntrySchema)
      }).pipe(Effect.map((entries) => sortGoogleCalendars(entries).map(normalizeGoogleCalendar))),

    createEvent: Effect.fn('google.createEvent')(function* (accessToken, calendar, sourceId, fields, id, block) {
      const url = new URL(eventUrl(api, calendar.id) + sendUpdates(fields))
      const meet = fields.createGoogleMeet === true && !fields.special && calendar.canAddMeet !== false
      if (meet) url.searchParams.set('conferenceDataVersion', '1')
      // The queue reuses the event ID on retry. Google must see the same conference request then too.
      const conferenceData = meet
        ? { createRequest: { requestId: id ?? randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } }
        : undefined
      const created = yield* postJson(url.toString(), accessToken, GoogleEventSchema, {
        ...(id === undefined ? {} : { id }),
        ...googleEventBody(fields),
        ...(block === true ? QUIET_BLOCK : {}),
        ...(attendeesChanged(fields) ? { attendees: attendeesAfter([], fields) } : {}),
        conferenceData,
      }).pipe(
        Effect.catchTag('ApiError', (error) =>
          // Taken: a try before this one made it, and its answer was lost.
          id !== undefined && error.status === 409
            ? getJson(eventUrl(api, calendar.id, id), accessToken, GoogleEventSchema)
            : Effect.fail(error),
        ),
      )
      const event = yield* readAnswer(() => normalizeGoogleEvent(created, sourceId, calendar.writable))
      if (event === null) return yield* new BadAnswer({ message: 'Google returned the new event as cancelled' })
      return event
    }),

    importEvent: Effect.fn('google.importEvent')(function* (accessToken, calendarId, event, keepUid) {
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
      yield* keepUid
        ? sendJson('POST', eventUrl(api, calendarId, 'import'), accessToken, { ...body, iCalUID: event.uid })
        : sendJson('POST', eventUrl(api, calendarId), accessToken, body)
    }),

    updateEvent: Effect.fn('google.updateEvent')(function* (
      accessToken,
      calendarId,
      { id, previous, fields, scope },
      series,
    ) {
      const query = sendUpdates(fields, previous)
      const attendees = (event: GoogleEvent): { attendees?: Attendees } =>
        attendeesChanged(fields, previous) ? { attendees: attendeesAfter(event.attendees ?? [], fields, previous) } : {}
      if (scope === 'this') {
        const url = eventUrl(api, calendarId, id)
        // The list goes back whole, so it is read first to keep the other guests' answers.
        const guests = attendeesChanged(fields, previous)
          ? attendees(yield* getJson(url, accessToken, GoogleEventSchema))
          : {}
        yield* sendJson('PATCH', url + query, accessToken, { ...googleEventBody(fields, previous), ...guests })
        return
      }
      const masterId = series?.kept?.masterId ?? (yield* seriesId(api, accessToken, calendarId, id))
      const master = yield* getJson(eventUrl(api, calendarId, masterId), accessToken, GoogleEventSchema)
      // The shift is worked out once, from the series as it was, and kept before it is sent. A second try
      // sends the same place, also when the first one moved the series and its answer was lost.
      let move = series?.kept
      if (move === undefined && timingChanged(previous, fields)) {
        const shift = yield* wallClockShift(previous, fields)
        move = yield* readAnswer(() => ({
          masterId,
          start: { ...shiftGoogleTime(master.start, shift.start) },
          end: { ...shiftGoogleTime(master.end, shift.end) },
        }))
        if (series !== undefined) yield* series.keep(move)
      }
      const { start: _start, end: _end, recurrence: _recurrence, ...rest } = googleEventBody(fields, previous)
      yield* sendJson('PATCH', eventUrl(api, calendarId, masterId) + query, accessToken, {
        ...rest,
        ...seriesRecurrence(master, fields),
        ...attendees(master),
        ...(move === undefined ? {} : { start: move.start, end: move.end }),
      })
    }),

    fetchRepeat: Effect.fn('google.fetchRepeat')(function* (accessToken, calendarId, eventId) {
      const event = yield* getJson(eventUrl(api, calendarId, eventId), accessToken, GoogleEventSchema)
      const master =
        event.recurringEventId === undefined
          ? event
          : yield* getJson(eventUrl(api, calendarId, event.recurringEventId), accessToken, GoogleEventSchema)
      if (master.recurrence === undefined || master.recurrence.length === 0) return null
      const start = master.start.dateTime ?? `${master.start.date}T00:00:00`
      const { recurrence } = master
      return yield* readAnswer(() => fromRRule(recurrence, new Date(start)))
    }),

    setCalendarColor: (accessToken, calendarId, color) => {
      // colorRgbFormat lets the calendar list take any hex color instead of a palette index.
      const url = `${api}/users/me/calendarList/${encodeURIComponent(calendarId)}?colorRgbFormat=true`
      return Effect.asVoid(sendJson('PATCH', url, accessToken, { backgroundColor: color, foregroundColor: '#ffffff' }))
    },

    /**
     * Google rejects any change to one occurrence of a repeating working location series
     * ("malformedWorkingLocationEvent"), but accepts changes to the series and new one-day entries. So one
     * day changes the way Google Calendar does it: a separate entry for the day, and the day left out of
     * the series. The entry comes first, so a failure in between leaves two labels for the day, never none.
     */
    setWorkingLocation: Effect.fn('google.setWorkingLocation')(function* (accessToken, calendarId, eventId, change) {
      const event = yield* getJson(eventUrl(api, calendarId, eventId), accessToken, GoogleEventSchema)
      if (event.recurringEventId === undefined) {
        if (change === null) yield* sendJson('DELETE', eventUrl(api, calendarId, eventId), accessToken)
        else yield* sendJson('PATCH', eventUrl(api, calendarId, eventId), accessToken, workingLocationBody(change))
        return
      }
      if (change !== null) {
        yield* sendJson('POST', eventUrl(api, calendarId), accessToken, {
          ...workingLocationBody(change, { forNewEntry: true }),
          eventType: 'workingLocation',
          start: event.start,
          end: event.end,
          visibility: 'public',
          transparency: 'transparent',
        })
      }
      const seriesUrl = eventUrl(api, calendarId, event.recurringEventId)
      const series = yield* getJson(seriesUrl, accessToken, GoogleEventSchema)
      const skipped = yield* readAnswer(() => exdateFor(event.originalStartTime ?? event.start))
      yield* sendJson('PATCH', seriesUrl, accessToken, { recurrence: [...(series.recurrence ?? []), skipped] })
    }),

    /**
     * Answers an invitation. Google keeps the answer on the user's own entry in the guest list, and a
     * change to that list replaces it, so the whole list is sent back with only that entry changed.
     * `sendUpdates=all` tells the organizer, as answering in Google Calendar does.
     */
    respond: Effect.fn('google.respond')(function* (accessToken, calendarId, eventId, reply, scope, note) {
      const target = scope === 'all' ? yield* seriesId(api, accessToken, calendarId, eventId) : eventId
      const url = eventUrl(api, calendarId, target)
      const event = yield* getJson(url, accessToken, GoogleEventSchema)
      const guests = event.attendees ?? []
      if (!guests.some((a) => a.self === true)) {
        return yield* new NotAGuest({ message: 'You are not on the guest list of this event.' })
      }
      const attendees = guests.map((attendee) =>
        attendee.self === true
          ? { ...attendee, responseStatus: REPLY_STATUS[reply], ...(note === undefined ? {} : { comment: note }) }
          : attendee,
      )
      yield* sendJson('PATCH', `${url}?sendUpdates=all`, accessToken, { attendees })
    }),

    moveEvent: (accessToken, calendarId, eventId, targetCalendarId) => {
      const url = `${eventUrl(api, calendarId, eventId)}/move?destination=${encodeURIComponent(targetCalendarId)}`
      return Effect.asVoid(sendJson('POST', url, accessToken))
    },

    blockFacts: (accessToken, calendar, sourceId, eventId) =>
      readForEngine(accessToken, calendar.id, eventId, (event) => googleBlockFacts(event, calendar, sourceId)),

    originalFacts: (accessToken, calendar, sourceId, eventId) =>
      readForEngine(accessToken, calendar.id, eventId, (event) => googleOriginalFacts(event, sourceId)).pipe(
        // A 410 on the exact requested Google event or occurrence URL confirms that event is gone.
        Effect.map((facts) => (facts.kind === 'missing' ? { kind: 'missing' as const, whole: true as const } : facts)),
      ),

    writeBlock: (accessToken, calendar, sourceId, eventId, write, etag) => {
      const url = eventUrl(api, calendar.id, eventId)
      const unchanged = { 'If-Match': etag }
      if (write.kind === 'delete') {
        return sendJson('DELETE', url, accessToken, undefined, unchanged).pipe(
          // Google answers a finished delete with 204 and no body; any other success leaves it unclear.
          Effect.flatMap((answer) =>
            answer === undefined
              ? Effect.succeed<Written>({ answer: { kind: 'done' } })
              : Effect.fail(new BadAnswer({ message: 'Google did not say the delete is finished' })),
          ),
        )
      }
      const body =
        write.kind === 'update'
          ? googleBlockBody(write.fields, write.tag)
          : { extendedProperties: { private: googleUntag() } }
      return sendJson('PATCH', url, accessToken, body, unchanged).pipe(
        Effect.flatMap(answerOf(GoogleEventSchema, 'PATCH of a block')),
        Effect.flatMap((event) => written(event, calendar, sourceId)),
      )
    },

    createBlock: (accessToken, calendar, sourceId, uid, fields, tag) =>
      postJson(eventUrl(api, calendar.id), accessToken, GoogleEventSchema, {
        id: googleIdOf(uid),
        ...googleBlockBody(fields, tag),
      }).pipe(Effect.flatMap((event) => written(event, calendar, sourceId))),

    deleteEvent: Effect.fn('google.deleteEvent')(
      function* (accessToken, calendarId, eventId, scope, notifyGuests, uid) {
        const target = scope === 'all' ? yield* seriesId(api, accessToken, calendarId, eventId) : eventId
        const query = notifyGuests === true ? '?sendUpdates=all' : ''
        const url = eventUrl(api, calendarId, target)
        const held = uid === undefined ? {} : yield* heldTo(yield* getJson(url, accessToken, GoogleEventSchema), uid)
        const answer = yield* sendJson('DELETE', url + query, accessToken, undefined, held)
        // Google answers a finished delete with 204 and no body; any other success is not taken as one.
        return uid !== undefined && answer === undefined
      },
    ),

    fetchEvents: Effect.fn('google.fetchEvents')(function* (accessToken, calendar, sourceId, range) {
      const span = { timeMin: range.start.toISOString(), timeMax: range.end.toISOString() }
      const listed = yield* listEvents(api, accessToken, calendar.id, span).pipe(
        Effect.catchTag('ApiError', (error) =>
          // Another person's calendar that is not shared with the user: Google still says when they are busy.
          calendar.person && (error.status === 403 || error.status === 404)
            ? Effect.succeed('not shared' as const)
            : Effect.fail(error),
        ),
      )
      if (listed === 'not shared') return { events: yield* busyTimes(api, accessToken, calendar.id, sourceId, span) }
      if (listed === null) return yield* new BadAnswer({ message: 'Google refused to list the events' })
      const events = yield* readAnswer(() => normalizeCalendarItems(listed, calendar, sourceId))
      return { events, ...(listed.syncToken === undefined ? {} : { syncToken: listed.syncToken }) }
    }),

    fetchChanges: Effect.fn('google.fetchChanges')(function* (accessToken, calendar, sourceId, syncToken) {
      // Google keeps the time span of the list the token came from; it refuses one given again.
      const listed = yield* listEvents(api, accessToken, calendar.id, { syncToken })
      if (listed?.syncToken === undefined) return null
      const changed = yield* readAnswer(() => normalizeCalendarItems(listed, calendar, sourceId))
      return {
        changed,
        defaultReminders: listed.defaultReminders,
        removed: listed.items.filter((item) => item.status === 'cancelled').map((item) => item.id),
        syncToken: listed.syncToken,
      }
    }),
  }
}
