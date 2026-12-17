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
  canAddMeet: Schema.optional(Schema.Boolean),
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
function apiErrorMessage(status: number, body: string): string {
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
export const decodeErrorBody = Schema.decodeUnknownOption(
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

/**
 * Streams a response body as UTF-8 text up to `maxBytes`. Cancels the stream immediately if the limit is
 * exceeded or the effect is interrupted, preventing unbounded memory use from oversized responses.
 */
export const readCappedText = (
  response: Response,
  options: { maxBytes: number; tooLarge: () => BadAnswer; interrupted: (error: unknown) => Offline; fatal?: boolean },
): Effect.Effect<string, Offline | BadAnswer> => {
  const { body } = response
  if (!body) return Effect.succeed('')
  return Effect.acquireUseRelease(
    Effect.sync(() => body.getReader()),
    (reader) =>
      Effect.gen(function* () {
        const decoder = new TextDecoder('utf-8', { fatal: options.fatal ?? false })
        const parts: string[] = []
        let bytes = 0
        for (;;) {
          const next = yield* Effect.tryPromise({
            try: async () => reader.read(),
            catch: options.interrupted,
          })
          if (next.done) break
          bytes += next.value.byteLength
          if (bytes > options.maxBytes) return yield* options.tooLarge()
          parts.push(
            yield* Effect.try({ try: () => decoder.decode(next.value, { stream: true }), catch: options.tooLarge }),
          )
        }
        parts.push(yield* Effect.try({ try: () => decoder.decode(), catch: options.tooLarge }))
        return parts.join('')
      }),
    // oxlint-disable-next-line mycal/logged-ignore -- MyCal is done with the body: a failure to cancel it changes nothing.
    (reader) => Effect.ignore(Effect.tryPromise(async () => reader.cancel())),
  ).pipe(Effect.withSpan('providers.readCappedText'))
}

/** A refused request as an error, with the provider's own explanation. */
export const refusal = (res: Response): Effect.Effect<never, ApiError | Offline> =>
  textOf(res).pipe(
    Effect.flatMap((body) =>
      Effect.fail(new ApiError({ status: res.status, message: apiErrorMessage(res.status, body) })),
    ),
  )

const jsonDecoders = new WeakMap<
  Schema.Decoder<unknown>,
  (input: unknown) => Effect.Effect<unknown, Schema.SchemaError>
>()
const optionDecoders = new WeakMap<Schema.Decoder<unknown>, (input: unknown) => Option.Option<unknown>>()

const jsonDecoderFor = <A>(schema: Schema.Decoder<A>): ((input: unknown) => Effect.Effect<A, Schema.SchemaError>) => {
  let decode = jsonDecoders.get(schema)
  if (decode === undefined) {
    decode = Schema.decodeUnknownEffect(Schema.fromJsonString(schema))
    jsonDecoders.set(schema, decode)
  }
  return decode as (input: unknown) => Effect.Effect<A, Schema.SchemaError>
}

const optionDecoderFor = <A>(schema: Schema.Decoder<A>): ((input: unknown) => Option.Option<A>) => {
  let decode = optionDecoders.get(schema)
  if (decode === undefined) {
    decode = Schema.decodeUnknownOption(schema)
    optionDecoders.set(schema, decode)
  }
  return decode as (input: unknown) => Option.Option<A>
}

/** A JSON text as `schema` reads it. Keys the schema does not name are left out. */
export const decoded = <A>(schema: Schema.Decoder<A>, text: string): Effect.Effect<A, BadAnswer> =>
  jsonDecoderFor(schema)(text).pipe(Effect.mapError((error) => new BadAnswer({ message: errorMessage(error) })))

/** The JSON body of an answer, as `schema` reads it. */
export const jsonOf = <A>(res: Response, schema: Schema.Decoder<A>): Effect.Effect<A, BadAnswer | Offline> =>
  textOf(res).pipe(Effect.flatMap((text) => decoded(schema, text)))

/**
 * The items of a list that `schema` reads. One it cannot read is left out, and the list says how many in
 * problems.log, so that one odd item does not fail the rest.
 */
export const eachDecoded = <A>(
  what: string,
  schema: Schema.Decoder<A>,
  items: readonly unknown[],
): Effect.Effect<A[]> => {
  const decode = optionDecoderFor(schema)
  const kept: A[] = []
  for (const item of items) {
    const value = decode(item)
    if (Option.isSome(value)) kept.push(value.value)
  }
  const left = items.length - kept.length
  return left === 0
    ? Effect.succeed(kept)
    : Effect.as(Effect.logWarning(`Left out ${left} ${what} that MyCal cannot read`), kept)
}

/**
 * Sends a JSON request; returns the body as text, or undefined for 204 No Content. The body is read also
 * when no one uses it, so the connection is free again.
 */
export const sendJson = Effect.fn('types.sendJson')(function* (
  method: 'POST' | 'PATCH' | 'DELETE',
  url: string,
  accessToken: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Effect.fn.Return<string | undefined, RequestError> {
  const res = yield* fetchAnswer(url, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) return yield* refusal(res)
  return res.status === 204 ? undefined : yield* textOf(res)
})

/** The answer to `sendJson`, as `schema` reads it: a request that must answer with a body, such as an update. */
export const answerOf =
  <A>(schema: Schema.Decoder<A>, request: string) =>
  (text: string | undefined): Effect.Effect<A, BadAnswer> =>
    text === undefined
      ? Effect.fail(new BadAnswer({ message: `${request} returned no content` }))
      : decoded(schema, text)

/** Like sendJson for requests that must answer with a body, such as creating an event. */
export const postJson = <A>(
  url: string,
  accessToken: string,
  schema: Schema.Decoder<A>,
  body: unknown,
): Effect.Effect<A, RequestError> =>
  sendJson('POST', url, accessToken, body).pipe(Effect.flatMap(answerOf(schema, `POST ${new URL(url).pathname}`)))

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

export const getJson = Effect.fn('types.getJson')(function* <A>(
  url: string,
  accessToken: string,
  schema: Schema.Decoder<A>,
): Effect.fn.Return<A, RequestError> {
  const res = yield* fetchAnswer(url, { headers: { Authorization: `Bearer ${accessToken}` } })
  if (!res.ok) return yield* refusal(res)
  return yield* jsonOf(res, schema)
})
