import { hasText } from '../../shared/text'
import type {
  CalendarEvent,
  Contact,
  CurrentRepeat,
  EditScope,
  EventChange,
  EventFields,
  ImportedEvent,
  InviteReply,
  WorkingLocationChange,
} from '../../shared/types'
import type { OAuthClient } from '../oauth/oauth'

export interface TimeRange {
  start: Date
  end: Date
}

/** A calendar as the provider names it, before it gets a source ID. */
export interface RemoteCalendar {
  id: string
  title: string
  color?: string
  writable: boolean
  primary?: boolean
  /** The calendar's own alert times, in minutes before the start, for events that use the default. */
  defaultReminders?: number[]
  /**
   * Another person's calendar that the user looked up by its address; it is not in the account's own
   * list. `saved` is false for one that is shown until MyCal quits.
   */
  person?: { saved: boolean }
}

export interface ProviderAdapter {
  oauthClient(): Promise<OAuthClient>
  emailFromClaims(claims: Record<string, unknown>): string
  listCalendars(accessToken: string): Promise<RemoteCalendar[]>
  fetchEvents(accessToken: string, calendar: RemoteCalendar, sourceId: string, range: TimeRange): Promise<FetchedEvents>
  /**
   * What changed on a calendar since a sync token was given. Null when the provider no longer accepts
   * the token; the events must then be fetched in full again.
   */
  fetchChanges(
    accessToken: string,
    calendar: RemoteCalendar,
    sourceId: string,
    syncToken: string,
  ): Promise<EventChanges | null>
  /**
   * Makes an event. With `id`, the event gets that ID, and an event that already has it counts as made:
   * so a second try after a lost answer does not make a second event.
   */
  createEvent(
    accessToken: string,
    calendar: RemoteCalendar,
    sourceId: string,
    fields: EventFields,
    id?: string,
  ): Promise<CalendarEvent>
  /**
   * Adds an event from a file. With `keepUid` the copy keeps the file's UID, so a calendar never gets the
   * same event twice; without it the copy is a new event.
   */
  importEvent(accessToken: string, calendarId: string, event: ImportedEvent, keepUid: boolean): Promise<void>
  /**
   * Changes an event. For a whole series `series` keeps where the series moves to the first time, and
   * gives it back on a second try, so a try after a lost answer does not move the series again.
   */
  updateEvent(
    accessToken: string,
    calendarId: string,
    change: EventChange,
    series?: { kept?: SeriesMove; keep: (move: SeriesMove) => void },
  ): Promise<void>
  /**
   * Whether a sign-in that returned these scopes may read and change calendars. A user can leave that box
   * unticked on the provider's page, and an organization can take the scope away.
   */
  canUseCalendars(grantedScopes: string): boolean
  /** The extra scopes that let MyCal read the account's contacts. Asked for only when the user wants guest suggestions. */
  contactScopes: string[]
  /** Whether a sign-in that returned these scopes may read contacts. */
  canReadContacts(grantedScopes: string): boolean
  /** The people the account knows by mail address: its contacts, the people it wrote to, and its organization. */
  fetchContacts(accessToken: string): Promise<Contact[]>
  /** How the event repeats, read from its series. */
  fetchRepeat(accessToken: string, calendarId: string, eventId: string): Promise<CurrentRepeat>
  /** `notifyGuests` has the provider email the guests that the event is cancelled. */
  deleteEvent(
    accessToken: string,
    calendarId: string,
    eventId: string,
    scope: EditScope,
    notifyGuests?: boolean,
  ): Promise<void>
  setCalendarColor(accessToken: string, calendarId: string, color: string): Promise<void>
  setWorkingLocation(
    accessToken: string,
    calendarId: string,
    eventId: string,
    change: WorkingLocationChange | null,
  ): Promise<void>
  respond(
    accessToken: string,
    calendarId: string,
    eventId: string,
    reply: InviteReply,
    scope: EditScope,
    note?: string,
  ): Promise<void>
  /** Moves an event to another calendar of the same account; it keeps its ID. */
  moveEvent(accessToken: string, calendarId: string, eventId: string, targetCalendarId: string): Promise<void>
}

/**
 * What the user sees when Google refuses a request: its own explanation, such as "Attempt made to modify a
 * working location event in a way that is not valid for this event type.", not the raw JSON.
 */
export function apiErrorMessage(status: number, body: string): string {
  let message = body.trim()
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } | string; error_description?: string }
    message = (typeof parsed.error === 'object' ? parsed.error.message : parsed.error_description) ?? message
  } catch {
    // Not JSON: keep the text as it is.
  }
  return `Google Calendar: ${message || 'no details'} (error ${status})`
}

/** A provider's refusal, with its HTTP status, so a caller can tell "sign in again" (401) from the rest. */
/** Where a whole series moves to: its first event, and that event's new start and end as the provider writes them. */
export interface SeriesMove {
  masterId: string
  start: Record<string, string>
  end: Record<string, string>
}

export class ApiError extends Error {
  public readonly status: number

  public constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Sends a JSON request; returns the parsed body, or undefined for 204 No Content. */
export async function sendJson<T>(
  method: 'POST' | 'PATCH' | 'DELETE',
  url: string,
  accessToken: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T | undefined> {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    throw new ApiError(res.status, apiErrorMessage(res.status, await res.text()))
  }
  return res.status === 204 ? undefined : ((await res.json()) as T)
}

/** Like sendJson for requests that must answer with a body, such as creating an event. */
export async function postJson<T>(
  url: string,
  accessToken: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const result = await sendJson<T>('POST', url, accessToken, body, headers)
  if (result === undefined) throw new Error(`POST ${new URL(url).pathname} returned no content`)
  return result
}

export interface FetchedEvents {
  events: CalendarEvent[]
  /** Given to `fetchChanges` later, it returns only what changed since this fetch. */
  syncToken?: string
}

export interface EventChanges {
  changed: CalendarEvent[]
  /** IDs of events that were deleted or cancelled. */
  removed: string[]
  syncToken: string
}

export interface Page<T> {
  items: T[]
  /** Cursor for the next page; absent or empty on the last one. */
  next?: string
}

/** Follows page cursors to the end. Pages are sequential: each needs the previous one's cursor. */
export async function collectPages<T>(load: (cursor?: string) => Promise<Page<T>>, cursor?: string): Promise<T[]> {
  const page = await load(cursor)
  if (!hasText(page.next)) return page.items
  return [...page.items, ...(await collectPages(load, page.next))]
}

export async function getJson<T>(url: string, accessToken: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}`, ...headers } })
  if (!res.ok) {
    throw new ApiError(res.status, apiErrorMessage(res.status, await res.text()))
  }
  return (await res.json()) as T
}
