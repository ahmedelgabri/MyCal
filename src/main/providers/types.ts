import { Effect, Option, Schema } from 'effect'

import {
  ApiError,
  BadAnswer,
  Offline,
  type KeychainFailed,
  type MissingClient,
  type NotAGuest,
  type NotFound,
  type NotSupported,
  type StoreFailed,
} from '../../shared/errors'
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
  RoomRef,
  WorkingLocationChange,
} from '../../shared/types'
import type { BlockWrite, Written } from '../engine/io'
import type { BlockFacts, OriginalFacts } from '../engine/reads'
import type { BlockTag } from '../engine/tag'
import type { OAuthClient } from '../oauth/oauth'
import { errorMessage } from '../settle'

export interface TimeRange {
  start: Date
  end: Date
}

/** A calendar as the provider names it, before it gets a source ID. */
export const RemoteCalendarSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  color: Schema.optional(Schema.String),
  writable: Schema.Boolean,
  canInvite: Schema.optional(Schema.Boolean),
  canMove: Schema.optional(Schema.Boolean),
  syncCollection: Schema.optional(Schema.Boolean),
  primary: Schema.optional(Schema.Boolean),
  /** The calendar's own alert times, in minutes before the start, for events that use the default. */
  defaultReminders: Schema.optional(Schema.mutable(Schema.Array(Schema.Number))),
  /**
   * Another person's calendar that the user looked up by its address; it is not in the account's own
   * list. `saved` is false for one that is shown until MyCal quits.
   */
  person: Schema.optional(Schema.Struct({ saved: Schema.Boolean })),
})
export type RemoteCalendar = typeof RemoteCalendarSchema.Type

/** A request to a provider, as an effect. */
type Request<A> = Effect.Effect<A, RequestError>

export interface ProviderAdapter {
  oauthClient(): Effect.Effect<OAuthClient, MissingClient | StoreFailed | KeychainFailed>
  emailFromClaims(claims: Record<string, unknown>): string
  listCalendars(accessToken: string): Request<RemoteCalendar[]>
  fetchEvents(accessToken: string, calendar: RemoteCalendar, sourceId: string, range: TimeRange): Request<FetchedEvents>
  /**
   * What changed on a calendar since a sync token was given. Null when the provider no longer accepts
   * the token; the events must then be fetched in full again.
   */
  fetchChanges(
    accessToken: string,
    calendar: RemoteCalendar,
    sourceId: string,
    syncToken: string,
  ): Request<EventChanges | null>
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
  ): Request<CalendarEvent>
  /**
   * Adds an event from a file. With `keepUid` the copy keeps the file's UID, so a calendar never gets the
   * same event twice; without it the copy is a new event.
   */
  importEvent(accessToken: string, calendarId: string, event: ImportedEvent, keepUid: boolean): Request<void>
  /**
   * Changes an event. For a whole series `series` keeps where the series moves to the first time, and
   * gives it back on a second try, so a try after a lost answer does not move the series again.
   */
  updateEvent(
    accessToken: string,
    calendarId: string,
    change: EventChange,
    series?: { kept?: SeriesMove; keep: (move: SeriesMove) => Effect.Effect<void> },
  ): Request<void>
  /**
   * Whether a sign-in that returned these scopes may read and change calendars. A user can leave that box
   * unticked on the provider's page, and an organization can take the scope away.
   */
  canUseCalendars(grantedScopes: string): boolean
  /** The extra scopes that let MyCal read the account's contacts. Asked for only when the user wants guest suggestions. */
  contactScopes: string[]
  /** Whether a sign-in that returned these scopes may read contacts. */
  canReadContacts(grantedScopes: string): boolean
  /** The extra scopes that let MyCal read a Workspace's list of rooms. Asked for only when the user wants it. */
  roomScopes: string[]
  /** The rooms of the account's Workspace, or null when Google does not give the list to this user. */
  listRooms(accessToken: string): Request<RoomRef[] | null>
  /** The people the account knows by mail address: its contacts, the people it wrote to, and its organization. */
  fetchContacts(accessToken: string): Request<Contact[]>
  /** How the event repeats, read from its series. */
  fetchRepeat(accessToken: string, calendarId: string, eventId: string): Request<CurrentRepeat>
  /**
   * Whether each calendar, such as a room's, is free for the whole span. A calendar the provider says
   * nothing about, or cannot read, is left out.
   */
  freeAt(
    accessToken: string,
    calendarIds: string[],
    span: { start: string; end: string },
  ): Request<Map<string, boolean>>
  /**
   * `notifyGuests` has the provider email the guests that the event is cancelled. With `uid`, the event
   * (for a series, its first event) is read first: it must still be the one with that UID, and the delete
   * goes only if it has not changed since that read. True when the delete was held to that UID.
   */
  deleteEvent(
    accessToken: string,
    calendarId: string,
    eventId: string,
    scope: EditScope,
    notifyGuests?: boolean,
    uid?: string,
  ): Request<boolean>
  setCalendarColor(accessToken: string, calendarId: string, color: string): Request<void>
  setWorkingLocation(
    accessToken: string,
    calendarId: string,
    eventId: string,
    change: WorkingLocationChange | null,
  ): Request<void>
  respond(
    accessToken: string,
    calendarId: string,
    eventId: string,
    reply: InviteReply,
    scope: EditScope,
    note?: string,
  ): Request<void>
  /** Moves an event to another calendar of the same account; it keeps its ID. */
  moveEvent(accessToken: string, calendarId: string, eventId: string, targetCalendarId: string): Request<void>
  /**
   * One event as a block, for the block engine (`engine/reads.ts`). Only this read's own 410 says the
   * event was deleted. An answer MyCal cannot read fails, for this event only.
   */
  blockFacts(accessToken: string, calendar: RemoteCalendar, sourceId: string, eventId: string): Request<BlockFacts>
  /** One event as an original, judged as `blockFacts` judges. */
  originalFacts(
    accessToken: string,
    calendar: RemoteCalendar,
    sourceId: string,
    eventId: string,
  ): Request<OriginalFacts>
  /** Changes, untags or deletes a block only if it is still at `etag`; Google answers 412 otherwise. */
  writeBlock(
    accessToken: string,
    calendar: RemoteCalendar,
    sourceId: string,
    eventId: string,
    write: BlockWrite,
    etag: string,
  ): Request<Written>
  /** Makes a block under the ID that `uid` gives (`googleIdOf`); Google answers 409 when the ID is taken. */
  createBlock(
    accessToken: string,
    calendar: RemoteCalendar,
    sourceId: string,
    uid: string,
    fields: EventFields,
    tag: BlockTag,
  ): Request<Written>
}

/**
 * What the user sees when Google refuses a request: its own explanation, such as "Attempt made to modify a
 * working location event in a way that is not valid for this event type.", not the raw JSON.
 */
export function apiErrorMessage(status: number, body: string): string {
  // Text that is not this JSON is kept as it is.
  const message = decodeErrorBody(body).pipe(
    Option.flatMap((parsed) =>
      Option.fromNullishOr(typeof parsed.error === 'object' ? parsed.error.message : parsed.error_description),
    ),
    Option.getOrElse(() => body.trim()),
  )
  return `Google Calendar: ${message || 'no details'} (error ${status})`
}

/** Google's error answers: a JSON API error, or an OAuth error with its description. */
const decodeErrorBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      error: Schema.optional(Schema.Union([Schema.Struct({ message: Schema.optional(Schema.String) }), Schema.String])),
      error_description: Schema.optional(Schema.String),
    }),
  ),
)

/** Where a whole series moves to: its first event, and that event's new start and end as the provider writes them. */
export const SeriesMoveSchema = Schema.Struct({
  masterId: Schema.String,
  start: Schema.Record(Schema.String, Schema.String),
  end: Schema.Record(Schema.String, Schema.String),
})
export type SeriesMove = typeof SeriesMoveSchema.Type

/** What a request to a provider can fail with. */
export type RequestError = ApiError | Offline | BadAnswer | NotFound | NotAGuest | NotSupported

const offline = (error: unknown): Offline => new Offline({ message: errorMessage(error) })

/** Sends a request. `fetch` rejects only when no answer came. */
export const fetchAnswer = (url: string | URL, init: RequestInit): Effect.Effect<Response, Offline> =>
  Effect.tryPromise({ try: async (signal) => fetch(url, { ...init, signal }), catch: offline })

/** The body of an answer as text. Reading it fails only when the connection drops on the way. */
export const textOf = (res: Response): Effect.Effect<string, Offline> =>
  Effect.tryPromise({ try: async () => res.text(), catch: offline })

/** A refused request as an error, with the provider's own explanation. */
export const refusal = (res: Response): Effect.Effect<never, ApiError | Offline> =>
  textOf(res).pipe(
    Effect.flatMap((body) =>
      Effect.fail(new ApiError({ status: res.status, message: apiErrorMessage(res.status, body) })),
    ),
  )

/** The JSON body of an answer. */
export const jsonOf = <T>(res: Response): Effect.Effect<T, BadAnswer | Offline> =>
  Effect.tryPromise({
    try: async () => (await res.json()) as T,
    catch: (error) => (error instanceof SyntaxError ? new BadAnswer({ message: error.message }) : offline(error)),
  })

/** Sends a JSON request; returns the parsed body, or undefined for 204 No Content. */
export const sendJson = Effect.fn('types.sendJson')(function* <T>(
  method: 'POST' | 'PATCH' | 'DELETE',
  url: string,
  accessToken: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Effect.fn.Return<T | undefined, RequestError> {
  const res = yield* fetchAnswer(url, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) return yield* refusal(res)
  return res.status === 204 ? undefined : yield* jsonOf<T>(res)
})

/** Like sendJson for requests that must answer with a body, such as creating an event. */
export const postJson = <T>(
  url: string,
  accessToken: string,
  body: unknown,
  headers: Record<string, string> = {},
): Effect.Effect<T, RequestError> =>
  sendJson<T>('POST', url, accessToken, body, headers).pipe(
    Effect.flatMap((result) =>
      result === undefined
        ? Effect.fail(new BadAnswer({ message: `POST ${new URL(url).pathname} returned no content` }))
        : Effect.succeed(result),
    ),
  )

export interface FetchedEvents {
  events: CalendarEvent[]
  unreadable?: string[]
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
export const collectPages = <T, E>(
  load: (cursor?: string) => Effect.Effect<Page<T>, E>,
  cursor?: string,
): Effect.Effect<T[], E> =>
  load(cursor).pipe(
    Effect.flatMap((page) =>
      hasText(page.next)
        ? collectPages(load, page.next).pipe(Effect.map((rest) => [...page.items, ...rest]))
        : Effect.succeed(page.items),
    ),
  )

export const getJson = Effect.fn('types.getJson')(function* <T>(
  url: string,
  accessToken: string,
  headers: Record<string, string> = {},
): Effect.fn.Return<T, RequestError> {
  const res = yield* fetchAnswer(url, { headers: { Authorization: `Bearer ${accessToken}`, ...headers } })
  if (!res.ok) return yield* refusal(res)
  return yield* jsonOf<T>(res)
})
