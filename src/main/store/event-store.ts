import { SqliteClient, SqliteMigrator } from '@effect/sql-sqlite-node'
import { Effect, Option, Schema, type Scope } from 'effect'
import * as Reactivity from 'effect/reactivity/Reactivity'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SqlError } from 'effect/sql/SqlError'

import { StoreFailed } from '../../shared/errors'
import { timeMs } from '../../shared/event-time'
import { CalendarEventSchema, type CalendarEvent, type Contact } from '../../shared/types'
import { blockStoreOn, blockTables, type BlockStore } from '../engine/store'
import { PendingWriteSchema, type PendingWrite, type QueuedWrite } from '../pending-writes'
import { RemoteCalendarSchema, type RemoteCalendar, type TimeRange } from '../providers/types'
import { errorMessage } from '../settle'

type StoreEffect<A> = Effect.Effect<A, StoreFailed>

/**
 * Events kept on this Mac, so the calendar can draw at once and without a connection. For each calendar
 * the store also knows which time ranges it holds in full and when each was fetched; a range it does not
 * hold in full is never answered from here, since missing events would look like free time.
 */
export interface EventStore {
  /** The calendar's events that touch the range and when they were fetched, or null if the range is not held in full. */
  cachedEvent: (sourceId: string, id: string) => StoreEffect<CalendarEvent | null>
  /** When the oldest part of the range was fetched, or null if the range is not held in full. */
  fetchedAt: (sourceId: string, range: TimeRange) => StoreEffect<number | null>
  read: (sourceId: string, range: TimeRange) => StoreEffect<{ events: CalendarEvent[]; fetchedAt: number } | null>
  /**
   * Whatever is stored for the range, also when it is not held in full, with the oldest fetch among it.
   * Only for when the calendar cannot be reached: some events are better than none then.
   */
  readAny: (sourceId: string, range: TimeRange) => StoreEffect<{ events: CalendarEvent[]; fetchedAt: number | null }>
  /** Whatever is stored for any of the given calendars in the range, in one query. */
  readAnyMany: (sourceIds: readonly string[], range: TimeRange | 'all') => StoreEffect<CalendarEvent[]>
  /** Replaces what is held for the range with a fresh fetch. Returns true if that changed any event. */
  write: (
    sourceId: string,
    range: TimeRange,
    events: CalendarEvent[],
    fetchedAt: number,
    token?: string | null,
    unreadable?: string[],
  ) => StoreEffect<boolean>
  /** Replaces every occurrence of the named resources and advances the cursor in the same transaction. */
  applyICloudDelta: (
    sourceId: string,
    range: TimeRange,
    delta: { token: string; names: string[]; events: CalendarEvent[] },
    fetchedAt: number,
  ) => StoreEffect<boolean>
  /**
   * Stores what a sync reported: events that changed and IDs of events that are gone. Events outside the
   * synced range are left out. `unknown` is true when a removed ID matches nothing stored, which
   * happens when a whole series goes: its occurrences are stored under their own IDs.
   */
  applyChanges: (
    sourceId: string,
    changed: CalendarEvent[],
    removed: string[],
  ) => StoreEffect<{ changed: boolean; unknown: boolean }>
  syncToken: (sourceId: string) => StoreEffect<{ token: string; range: TimeRange } | null>
  /** Keeps the token of a full fetch of `range`; null forgets it. */
  saveSyncToken: (sourceId: string, range: TimeRange, token: string | null) => StoreEffect<void>
  /** Forgets which ranges are held, so the next read fetches again. Used after a change made in MyCal. */
  invalidate: (sourceId: string, retain?: boolean) => StoreEffect<void>
  /** An account's calendar list as last fetched, so a start without a connection still knows its calendars. */
  calendars: (accountId: string) => StoreEffect<RemoteCalendar[] | null>
  saveCalendars: (accountId: string, calendars: RemoteCalendar[]) => StoreEffect<void>
  /** The user's changes that the account has not confirmed yet, oldest first. */
  pendingWrites: () => StoreEffect<QueuedWrite[]>
  addPendingWrite: (write: PendingWrite) => StoreEffect<void>
  removePendingWrite: (key: number) => StoreEffect<void>
  replacePendingWrite: (key: number, write: PendingWrite) => StoreEffect<void>
  /**
   * Replaces the contacts read from an account. Saving, even an empty list, also records that MyCal may
   * read that account's contacts and when it last did.
   */
  saveContacts: (accountId: string, contacts: Contact[], fetchedAt: number) => StoreEffect<void>
  /** When the account's contacts were last read, or null if MyCal may not read them. */
  contactsFetchedAt: (accountId: string) => StoreEffect<number | null>
  /** Contacts of any account whose name or address has the text, those that start with it first. */
  searchContacts: (text: string, limit: number) => StoreEffect<Contact[]>
  /** Distinct addresses for fuzzy search, before filtering by calendar access. */
  people: () => StoreEffect<Contact[]>
  /** Forget an account's contacts and permission when it signs in without access. */
  clearContacts: (accountId: string) => StoreEffect<void>
  /** Locations of the user's events that have the text, those that start with it and are used most first. */
  searchLocations: (text: string, limit: number) => StoreEffect<string[]>
  /** The calendars read from links. The link itself is kept encrypted. */
  feeds: () => StoreEffect<FeedRow[]>
  /** A feed's text as last fetched; empty until the first fetch, or when the feed is gone. */
  feedText: (sourceId: string) => StoreEffect<string>
  saveFeed: (feed: StoredFeed) => StoreEffect<void>
  /** Changes only the given fields of a feed that is still there. False when it is gone. */
  updateFeed: (sourceId: string, change: FeedChange) => StoreEffect<boolean>
  removeFeed: (sourceId: string) => StoreEffect<void>
  /** A choice the main process must know without a window, by name; null when never made. */
  setting: (name: string) => StoreEffect<string | null>
  /** A setting kept as JSON, as `schema` reads it. Null when never made, or when MyCal cannot read it: that goes to problems.log. */
  jsonSetting: <A>(name: string, schema: Schema.Codec<A, unknown>) => StoreEffect<A | null>
  saveSetting: (name: string, value: string) => StoreEffect<void>
  forgetCalendar: (sourceId: string) => StoreEffect<void>
  /** Removes everything for the calendars of an account, blocks on them included. */
  forget: (accountId: string) => StoreEffect<void>
  /** What the block engine keeps; see `engine/store.ts`. */
  blocks: BlockStore
}

const FeedRowSchema = Schema.Struct({
  sourceId: Schema.String,
  title: Schema.String,
  color: Schema.NullOr(Schema.String),
  /** The feed's link, encrypted. */
  secretUrl: Schema.String,
  fetchedAt: Schema.Number,
})
export type FeedRow = typeof FeedRowSchema.Type

export interface StoredFeed extends FeedRow {
  /** The feed as last fetched; empty until the first fetch. */
  text: string
}

type FeedChange = Partial<Omit<StoredFeed, 'sourceId'>>

const HeldSchema = Schema.Struct({ start: Schema.Number, end: Schema.Number, fetchedAt: Schema.Number })
type Held = typeof HeldSchema.Type

/** What stays of the held ranges once `range` is taken out of them. */
export function withoutRange(held: Held[], range: { start: number; end: number }): Held[] {
  return held.flatMap((piece) => {
    if (piece.end <= range.start || piece.start >= range.end) return [piece]
    return [
      { ...piece, end: range.start },
      { ...piece, start: range.end },
    ].filter((part) => part.start < part.end)
  })
}

/** When the oldest part of `range` was fetched, or null if the held ranges leave a gap in it. */
export function oldestFetch(held: Held[], range: { start: number; end: number }): number | null {
  const inside = held.filter((piece) => piece.start < range.end && piece.end > range.start)
  if (inside.length === 0) return null
  let reached = range.start
  for (const piece of inside.toSorted((a, b) => a.start - b.start)) {
    if (piece.start > reached) return null
    reached = Math.max(reached, piece.end)
  }
  return reached >= range.end ? Math.min(...inside.map((piece) => piece.fetchedAt)) : null
}

type Span = { start: number; end: number }

const span = (range: TimeRange): Span => ({
  start: range.start.getTime(),
  end: range.end.getTime(),
})

/**
 * The tables MyCal had before it had migrations. A store made then has them already, with what it holds,
 * so each is made only when it is not there.
 */
const tables = (sql: SqlClient.SqlClient): Effect.Effect<void, SqlError> =>
  Effect.all(
    [
      sql`CREATE TABLE IF NOT EXISTS events (
        source_id TEXT NOT NULL,
        id TEXT NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (source_id, id)
      ) STRICT`,
      sql`CREATE INDEX IF NOT EXISTS events_by_time ON events (source_id, start_ms, end_ms)`,
      sql`CREATE TABLE IF NOT EXISTS calendars (
        account_id TEXT PRIMARY KEY,
        data TEXT NOT NULL
      ) STRICT`,
      sql`CREATE TABLE IF NOT EXISTS pending_writes (
        key INTEGER PRIMARY KEY AUTOINCREMENT,
        data TEXT NOT NULL
      ) STRICT`,
      sql`CREATE TABLE IF NOT EXISTS sync_tokens (
        source_id TEXT PRIMARY KEY,
        token TEXT NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL
      ) STRICT`,
      sql`CREATE TABLE IF NOT EXISTS feeds (
        source_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        color TEXT,
        secret_url TEXT NOT NULL,
        text TEXT NOT NULL,
        fetched_at INTEGER NOT NULL
      ) STRICT`,
      sql`CREATE TABLE IF NOT EXISTS settings (
        name TEXT PRIMARY KEY,
        value TEXT NOT NULL
      ) STRICT`,
      sql`CREATE TABLE IF NOT EXISTS contacts (
        account_id TEXT NOT NULL,
        email TEXT NOT NULL,
        name TEXT NOT NULL,
        PRIMARY KEY (account_id, email)
      ) STRICT`,
      sql`CREATE TABLE IF NOT EXISTS contact_access (
        account_id TEXT PRIMARY KEY,
        fetched_at INTEGER NOT NULL
      ) STRICT`,
      sql`CREATE TABLE IF NOT EXISTS held (
        source_id TEXT NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL,
        fetched_at INTEGER NOT NULL
      ) STRICT`,
    ],
    { discard: true },
  )

/** Indexes that avoid full table scans on `held` lookups and tagged-block inventory queries. */
const indexes = (sql: SqlClient.SqlClient): Effect.Effect<void, SqlError> =>
  Effect.all(
    [
      sql`CREATE INDEX IF NOT EXISTS held_by_source ON held (source_id)`,
      sql`CREATE INDEX IF NOT EXISTS events_tagged ON events (source_id, id) WHERE json_extract(data, '$.tag') IS NOT NULL`,
    ],
    { discard: true },
  )

/** Partial covering index for `searchLocations`, so autocomplete scans only events with a location. */
const locationIndex = (sql: SqlClient.SqlClient): Effect.Effect<void, SqlError> =>
  sql`CREATE INDEX IF NOT EXISTS events_location ON events (TRIM(json_extract(data, '$.location'))) WHERE json_extract(data, '$.location') IS NOT NULL`.pipe(
    Effect.asVoid,
  )

/** SQLite's own words for what went wrong; the client and the migrator wrap them in errors of their own. */
const sqliteText = (error: unknown): string =>
  error instanceof Error && error.cause !== undefined ? sqliteText(error.cause) : errorMessage(error)

/**
 * Opens the store in `file` for the scope, and brings its tables up to date. A stored row MyCal cannot
 * read is left out of what the store gives, and a warning is logged about it.
 */
export const openEventStore = (file: string): Effect.Effect<EventStore, StoreFailed, Scope.Scope> => {
  const failed = (error: unknown): StoreFailed => new StoreFailed({ file, message: sqliteText(error) })
  return Effect.gen(function* () {
    const sql = yield* SqliteClient.make({ filename: file })
    // WAL is already enabled by SqliteClient; NORMAL avoids an extra fsync per commit and keeps a bounded 16 MB cache.
    yield* Effect.all(
      [sql`PRAGMA synchronous = NORMAL`, sql`PRAGMA temp_store = MEMORY`, sql`PRAGMA cache_size = -16000`],
      { discard: true },
    )
    yield* SqliteMigrator.run({
      loader: SqliteMigrator.fromRecord({
        '1_tables': tables(sql),
        '2_blocks': blockTables(sql),
        '3_indexes': indexes(sql),
        '4_location_index': locationIndex(sql),
      }),
    }).pipe(Effect.provideService(SqlClient.SqlClient, sql))
    return storeOn(sql, failed)
  }).pipe(Effect.provide(Reactivity.layer), Effect.mapError(failed), Effect.withSpan('eventstore.open'))
}

/** The tables that hold copies of what an account or macOS has, fetched again when they are gone. */
type CachedTable = 'events' | 'held' | 'sync_tokens' | 'calendars' | 'contact_access'

const EventRow = Schema.Struct({ event: Schema.fromJsonString(CalendarEventSchema) })
const DataRow = Schema.Struct({ data: Schema.String })
const QueuedRow = Schema.Struct({ key: Schema.Number, write: Schema.fromJsonString(PendingWriteSchema) })
const CalendarsRow = Schema.Struct({
  calendars: Schema.fromJsonString(Schema.mutable(Schema.Array(RemoteCalendarSchema))),
})
const SyncTokenRow = Schema.Struct({ token: Schema.String, start: Schema.Number, end: Schema.Number })
const ContactRow = Schema.Struct({ email: Schema.String, name: Schema.String })
const LocationRow = Schema.Struct({ location: Schema.String })
const FetchedAtRow = Schema.Struct({ fetchedAt: Schema.Number })
const TextRow = Schema.Struct({ text: Schema.String })
const ValueRow = Schema.Struct({ value: Schema.String })

function storeOn(sql: SqlClient.SqlClient, failed: (error: unknown) => StoreFailed): EventStore {
  const stored = <A>(effect: Effect.Effect<A, SqlError>): StoreEffect<A> => Effect.mapError(effect, failed)

  /**
   * The rows that `schema` reads. Each other row is left out, so one bad row does not hide the rest. In a
   * table of `cached` copies of what an account or macOS has, such a row is deleted too, since the next
   * fetch brings it back; those rows are selected with their `rowid`. Any other row is the user's own,
   * such as a change waiting to be sent, and stays for a fix.
   */
  const readEach = <A>(what: string, schema: Schema.Decoder<A>, cached?: CachedTable) => {
    const decode = Schema.decodeUnknownOption(schema)
    return (rows: ReadonlyArray<unknown>): Effect.Effect<A[], SqlError> => {
      const kept: A[] = []
      const unread: unknown[] = []
      for (const row of rows) {
        const value = decode(row)
        if (Option.isSome(value)) kept.push(value.value)
        else unread.push(row)
      }
      if (unread.length === 0) return Effect.succeed(kept)
      if (cached === undefined) return Effect.as(Effect.logWarning(`Store: kept ${what} that MyCal cannot read`), kept)
      const rowids = unread.map((row) => Number((row as { rowid?: unknown }).rowid))
      return Effect.logWarning(`Store: deleted ${what} that MyCal cannot read; the next fetch brings it back`).pipe(
        Effect.andThen(sql`DELETE FROM ${sql(cached)} WHERE rowid IN ${sql.in(rowids)}`),
        Effect.as(kept),
      )
    }
  }
  const readOne = <A>(what: string, schema: Schema.Decoder<A>, cached?: CachedTable) => {
    const many = readEach(what, schema, cached)
    return (rows: ReadonlyArray<unknown>): Effect.Effect<A | null, SqlError> =>
      many(rows).pipe(Effect.map((read) => read[0] ?? null))
  }
  const heldRows = readEach('a held range', HeldSchema, 'held')
  const eventRows = readEach('an event', EventRow, 'events')
  const eventText = readOne('an event', DataRow, 'events')
  const eventTexts = readEach('an event', DataRow, 'events')
  const syncTokenRow = readOne('a sync token', SyncTokenRow, 'sync_tokens')
  const settingRow = readOne('a setting', ValueRow)
  const calendarsRow = readOne('a calendar list', CalendarsRow, 'calendars')
  const queuedRows = readEach('a change waiting to be sent', QueuedRow)
  const fetchedAtRow = readOne('when contacts were read', FetchedAtRow, 'contact_access')
  // Grouped by address, so a row has no one rowid: an unreadable contact is only left out.
  const contactRows = readEach('a contact', ContactRow)
  const contactsOf = (rows: readonly unknown[]): Effect.Effect<Contact[], SqlError> =>
    contactRows(rows).pipe(
      Effect.map((read) => read.map(({ email, name }): Contact => (name === '' ? { email } : { email, name }))),
    )
  const locationRows = readEach('a location', LocationRow)
  const feedRows = readEach('a calendar from a link', FeedRowSchema)
  const textRow = readOne('the text of a calendar from a link', TextRow)
  const setting = (name: string): StoreEffect<string | null> =>
    stored(
      sql`SELECT value FROM settings WHERE name = ${name}`.pipe(
        Effect.flatMap(settingRow),
        Effect.map((row) => row?.value ?? null),
      ),
    )

  const heldFor = (sourceId: string): Effect.Effect<Held[], SqlError> =>
    sql`SELECT rowid, start_ms AS start, end_ms AS end, fetched_at AS fetchedAt FROM held WHERE source_id = ${sourceId}`.pipe(
      Effect.flatMap(heldRows),
    )
  const eventsIn = (sourceId: string, { start, end }: Span): Effect.Effect<CalendarEvent[], SqlError> =>
    sql`SELECT rowid, data AS event FROM events WHERE source_id = ${sourceId} AND start_ms < ${end} AND end_ms > ${start}
        ORDER BY start_ms, id`.pipe(
      Effect.flatMap(eventRows),
      Effect.map((rows) => rows.map((row) => row.event)),
    )
  /** The events as stored, to tell whether a fetch changed any. */
  const storedText = (sourceId: string, { start, end }: Span): Effect.Effect<string[], SqlError> =>
    sql`SELECT rowid, data FROM events WHERE source_id = ${sourceId} AND start_ms < ${end} AND end_ms > ${start}
        ORDER BY start_ms, id`.pipe(
      Effect.flatMap(eventTexts),
      Effect.map((rows) => rows.map((row) => row.data)),
    )
  const syncTokenOf = (sourceId: string): Effect.Effect<{ token: string; range: TimeRange } | null, SqlError> =>
    sql`SELECT rowid, token, start_ms AS start, end_ms AS end FROM sync_tokens WHERE source_id = ${sourceId}`.pipe(
      Effect.flatMap(syncTokenRow),
      Effect.map((row) =>
        row === null ? null : { token: row.token, range: { start: new Date(row.start), end: new Date(row.end) } },
      ),
    )
  const insertEvent = (sourceId: string, event: CalendarEvent, data: string): Effect.Effect<unknown, SqlError> =>
    sql`INSERT OR REPLACE INTO events VALUES (${sourceId}, ${event.id}, ${timeMs(event.start)}, ${timeMs(event.end)}, ${data})`
  /** True when there was such an event. */
  const deleteEvent = (sourceId: string, id: string): Effect.Effect<boolean, SqlError> =>
    sql`DELETE FROM events WHERE source_id = ${sourceId} AND id = ${id} RETURNING id`.pipe(
      Effect.map((rows) => rows.length > 0),
    )
  const deleteContacts = (accountId: string): Effect.Effect<void, SqlError> =>
    Effect.all(
      [
        sql`DELETE FROM contacts WHERE account_id = ${accountId}`,
        sql`DELETE FROM contact_access WHERE account_id = ${accountId}`,
      ],
      { discard: true },
    )
  const deleteHeld = (sourceId: string): Effect.Effect<unknown, SqlError> =>
    sql`DELETE FROM held WHERE source_id = ${sourceId}`

  const recordToken = (sourceId: string, range: TimeRange, token: string | null): Effect.Effect<unknown, SqlError> =>
    token === null
      ? sql`DELETE FROM sync_tokens WHERE source_id = ${sourceId}`
      : sql`INSERT OR REPLACE INTO sync_tokens VALUES (${sourceId}, ${token}, ${range.start.getTime()}, ${range.end.getTime()})`
  const holdRange = Effect.fn('eventstore.holdRange')(function* (
    sourceId: string,
    within: Span,
    fetchedAt: number,
  ): Effect.fn.Return<void, SqlError> {
    const held = [...withoutRange(yield* heldFor(sourceId), within), { ...within, fetchedAt }]
    yield* deleteHeld(sourceId)
    yield* Effect.forEach(
      held,
      (piece) => sql`INSERT INTO held VALUES (${sourceId}, ${piece.start}, ${piece.end}, ${piece.fetchedAt})`,
      { discard: true },
    )
  })

  const blocks = blockStoreOn(sql, stored)

  return {
    blocks,
    cachedEvent: (sourceId, id) =>
      stored(
        sql`SELECT rowid, data AS event FROM events WHERE source_id = ${sourceId} AND id = ${id}`.pipe(
          Effect.flatMap(eventRows),
          Effect.map((rows) => rows[0]?.event ?? null),
        ),
      ),

    fetchedAt: (sourceId, range) =>
      stored(heldFor(sourceId).pipe(Effect.map((held) => oldestFetch(held, span(range))))).pipe(
        Effect.withSpan('eventstore.fetchedAt'),
      ),

    read: (sourceId, range) =>
      stored(
        Effect.gen(function* () {
          const within = span(range)
          const fetchedAt = oldestFetch(yield* heldFor(sourceId), within)
          if (fetchedAt === null) return null
          return { events: yield* eventsIn(sourceId, within), fetchedAt }
        }),
      ).pipe(Effect.withSpan('eventstore.read')),

    readAny: (sourceId, range) =>
      stored(
        Effect.gen(function* () {
          const within = span(range)
          const touching = (yield* heldFor(sourceId)).filter(
            (piece) => piece.start < within.end && piece.end > within.start,
          )
          return {
            events: yield* eventsIn(sourceId, within),
            fetchedAt: touching.length === 0 ? null : Math.min(...touching.map((piece) => piece.fetchedAt)),
          }
        }),
      ).pipe(Effect.withSpan('eventstore.readAny')),

    readAnyMany: (sourceIds, range) => {
      if (sourceIds.length === 0) return Effect.succeed([])
      const during =
        range === 'all' ? sql`` : sql`AND start_ms < ${range.end.getTime()} AND end_ms > ${range.start.getTime()}`
      return stored(
        sql`SELECT rowid, data AS event FROM events WHERE source_id IN ${sql.in(sourceIds)} ${during}
            ORDER BY start_ms, id`.pipe(
          Effect.flatMap(eventRows),
          Effect.map((rows) => rows.map((row) => row.event)),
        ),
      ).pipe(Effect.withSpan('eventstore.readAnyMany'))
    },

    calendars: (accountId) =>
      stored(
        sql`SELECT rowid, data AS calendars FROM calendars WHERE account_id = ${accountId}`.pipe(
          Effect.flatMap(calendarsRow),
          Effect.map((row) => row?.calendars ?? null),
        ),
      ),

    saveCalendars: (accountId, calendars) =>
      stored(sql`INSERT OR REPLACE INTO calendars VALUES (${accountId}, ${JSON.stringify(calendars)})`),

    write: (sourceId, range, events, fetchedAt, token, unreadable = []) =>
      stored(
        sql.withTransaction(
          Effect.gen(function* () {
            const within = span(range)
            const before = yield* storedText(sourceId, within)
            const skipped = new Set(unreadable)
            const kept =
              skipped.size === 0
                ? []
                : (yield* eventsIn(sourceId, within))
                    .filter(({ id }) => skipped.has(id.split('/')[0] ?? ''))
                    .map((event) => ({
                      ...event,
                      editable: false,
                      deletable: false,
                      replyable: false,
                      movable: false,
                      revision: undefined,
                    }))
            const rows = [...events, ...kept]
              .map((event) => ({ event, start: timeMs(event.start), data: JSON.stringify(event) }))
              // Match SQLite's binary `ORDER BY start_ms, id` so unchanged events never trigger false diffs.
              .toSorted((a, b) => a.start - b.start || (a.event.id < b.event.id ? -1 : a.event.id > b.event.id ? 1 : 0))
            const changed = before.length !== rows.length || rows.some((row, i) => row.data !== before[i])
            if (changed) {
              yield* sql`DELETE FROM events WHERE source_id = ${sourceId} AND start_ms < ${within.end} AND end_ms > ${within.start}`
              yield* Effect.forEach(rows, (row) => insertEvent(sourceId, row.event, row.data), { discard: true })
            }
            yield* holdRange(sourceId, within, fetchedAt)
            if (token !== undefined) yield* recordToken(sourceId, range, token)
            return changed
          }),
        ),
      ).pipe(Effect.withSpan('eventstore.write')),

    applyICloudDelta: (sourceId, range, delta, fetchedAt) =>
      stored(
        sql.withTransaction(
          Effect.gen(function* () {
            if (delta.names.length > 0) {
              yield* Effect.forEach(
                delta.names,
                // Range comparison uses the (source_id, id) primary key B-tree ('/' is 0x2f, '0' is 0x30).
                (name) => sql`
            DELETE FROM events
            WHERE source_id = ${sourceId} AND (id = ${name} OR (id >= ${`${name}/`} AND id < ${`${name}0`}))
          `,
                { discard: true },
              )
              yield* Effect.forEach(delta.events, (event) => insertEvent(sourceId, event, JSON.stringify(event)), {
                discard: true,
              })
              // Only the synced window was expanded, so the other ranges are no longer complete.
              yield* deleteHeld(sourceId)
            }
            yield* holdRange(sourceId, span(range), fetchedAt)
            yield* recordToken(sourceId, range, delta.token)
            return delta.names.length > 0
          }),
        ),
      ).pipe(Effect.withSpan('eventstore.applyICloudDelta')),

    pendingWrites: () =>
      stored(sql`SELECT key, data AS write FROM pending_writes ORDER BY key`.pipe(Effect.flatMap(queuedRows))),

    addPendingWrite: (write) => stored(sql`INSERT INTO pending_writes (data) VALUES (${JSON.stringify(write)})`),

    replacePendingWrite: (key, write) =>
      stored(sql`UPDATE pending_writes SET data = ${JSON.stringify(write)} WHERE key = ${key}`),

    removePendingWrite: (key) => stored(sql`DELETE FROM pending_writes WHERE key = ${key}`),

    invalidate: (sourceId, retain) =>
      stored(
        retain === true ? sql`UPDATE held SET fetched_at = 0 WHERE source_id = ${sourceId}` : deleteHeld(sourceId),
      ),

    syncToken: (sourceId) => stored(syncTokenOf(sourceId)),

    saveSyncToken: (sourceId, range, token) => stored(recordToken(sourceId, range, token)),

    applyChanges: (sourceId, changed, removed) =>
      stored(
        sql.withTransaction(
          Effect.gen(function* () {
            const synced = (yield* syncTokenOf(sourceId))?.range
            const within = synced ? span(synced) : null
            const found = yield* Effect.forEach(removed, (id) => deleteEvent(sourceId, id))
            const updated = yield* Effect.forEach(changed, (event) => {
              const start = timeMs(event.start)
              const end = timeMs(event.end)
              // It moved out of the range MyCal keeps.
              if (within && (start >= within.end || end <= within.start)) return deleteEvent(sourceId, event.id)
              const data = JSON.stringify(event)
              return sql`SELECT rowid, data FROM events WHERE source_id = ${sourceId} AND id = ${event.id}`.pipe(
                Effect.flatMap(eventText),
                Effect.flatMap((row) =>
                  row?.data === data ? Effect.succeed(false) : insertEvent(sourceId, event, data).pipe(Effect.as(true)),
                ),
              )
            })
            return { changed: [...found, ...updated].includes(true), unknown: found.includes(false) }
          }),
        ),
      ).pipe(Effect.withSpan('eventstore.applyChanges')),

    saveContacts: (accountId, contacts, fetchedAt) =>
      stored(
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`DELETE FROM contacts WHERE account_id = ${accountId}`
            yield* Effect.forEach(
              contacts,
              (contact) =>
                sql`INSERT OR REPLACE INTO contacts VALUES (${accountId}, ${contact.email}, ${contact.name ?? ''})`,
              { discard: true },
            )
            yield* sql`INSERT OR REPLACE INTO contact_access VALUES (${accountId}, ${fetchedAt})`
          }),
        ),
      ).pipe(Effect.withSpan('eventstore.saveContacts')),

    contactsFetchedAt: (accountId) =>
      stored(
        sql`SELECT rowid, fetched_at AS fetchedAt FROM contact_access WHERE account_id = ${accountId}`.pipe(
          Effect.flatMap(fetchedAtRow),
          Effect.map((row) => row?.fetchedAt ?? null),
        ),
      ),

    searchContacts: (text, limit) => {
      const has = `%${likeText(text)}%`
      const starts = `${likeText(text)}%`
      // One person can be in several accounts; the list shows each address once.
      return stored(
        sql`SELECT email, MAX(name) AS name FROM contacts
            WHERE email LIKE ${has} ESCAPE '\\' OR name LIKE ${has} ESCAPE '\\'
            GROUP BY email
            ORDER BY (MAX(name) LIKE ${starts} ESCAPE '\\' OR email LIKE ${starts} ESCAPE '\\') DESC,
              MAX(name) = '', MAX(name), email
            LIMIT ${limit}`.pipe(Effect.flatMap(contactsOf)),
      )
    },

    people: () =>
      stored(
        sql`SELECT email, MAX(name) AS name FROM contacts GROUP BY email ORDER BY MAX(name), email`.pipe(
          Effect.flatMap(contactsOf),
        ),
      ),

    searchLocations: (text, limit) => {
      const has = `%${likeText(text)}%`
      const starts = `${likeText(text)}%`
      // A meeting link in the location is no place to go to.
      return stored(
        sql`SELECT location FROM (
              SELECT TRIM(json_extract(data, '$.location')) AS location FROM events
              WHERE json_extract(data, '$.location') IS NOT NULL
                AND TRIM(json_extract(data, '$.location')) LIKE ${has} ESCAPE '\\'
            )
            WHERE location != '' AND location NOT LIKE 'http%'
            GROUP BY location
            ORDER BY location LIKE ${starts} ESCAPE '\\' DESC, COUNT(*) DESC, location
            LIMIT ${limit}`.pipe(
          // Grouped by place, so a row has no one rowid: an unreadable one is only left out.
          Effect.flatMap(locationRows),
          Effect.map((rows) => rows.map(({ location }) => location)),
        ),
      )
    },

    clearContacts: (accountId) => stored(sql.withTransaction(deleteContacts(accountId))),

    // Without the texts: a calendar's text can be megabytes, and the list is read for every view.
    feeds: () =>
      stored(
        sql`SELECT source_id AS sourceId, title, color, secret_url AS secretUrl, fetched_at AS fetchedAt
            FROM feeds ORDER BY rowid`.pipe(Effect.flatMap(feedRows)),
      ),

    feedText: (sourceId) =>
      stored(
        sql`SELECT text FROM feeds WHERE source_id = ${sourceId}`.pipe(
          Effect.flatMap(textRow),
          Effect.map((row) => row?.text ?? ''),
        ),
      ),

    saveFeed: (feed) =>
      // An update keeps the feed's place in the list.
      stored(
        sql`INSERT INTO feeds
            VALUES (${feed.sourceId}, ${feed.title}, ${feed.color}, ${feed.secretUrl}, ${feed.text}, ${feed.fetchedAt})
            ON CONFLICT (source_id) DO UPDATE SET title = excluded.title, color = excluded.color,
              secret_url = excluded.secret_url, text = excluded.text, fetched_at = excluded.fetched_at`,
      ),

    updateFeed: (sourceId, { title, color, secretUrl, text, fetchedAt }) =>
      stored(
        sql`UPDATE feeds SET title = coalesce(${title ?? null}, title),
              color = CASE WHEN ${color === undefined ? 0 : 1} = 1 THEN ${color ?? null} ELSE color END,
              secret_url = coalesce(${secretUrl ?? null}, secret_url), text = coalesce(${text ?? null}, text),
              fetched_at = coalesce(${fetchedAt ?? null}, fetched_at)
            WHERE source_id = ${sourceId} RETURNING source_id`.pipe(Effect.map((rows) => rows.length > 0)),
      ),

    removeFeed: (sourceId) => stored(sql`DELETE FROM feeds WHERE source_id = ${sourceId}`),

    setting,

    jsonSetting: (name, schema) =>
      setting(name).pipe(
        Effect.flatMap((text) => {
          if (text === null) return Effect.succeed(null)
          const value = Schema.decodeUnknownOption(Schema.fromJsonString(schema))(text)
          return Option.isSome(value)
            ? Effect.succeed(value.value)
            : Effect.as(
                Effect.logWarning(`Store: the setting ${name} that MyCal cannot read; it is the default now`),
                null,
              )
        }),
      ),

    saveSetting: (name, value) => stored(sql`INSERT OR REPLACE INTO settings VALUES (${name}, ${value})`),

    forgetCalendar: (sourceId) =>
      stored(
        sql.withTransaction(
          Effect.all(
            [
              sql`DELETE FROM events WHERE source_id = ${sourceId}`,
              sql`DELETE FROM sync_tokens WHERE source_id = ${sourceId}`,
              deleteHeld(sourceId),
            ],
            { discard: true },
          ),
        ),
      ),

    forget: (accountId) =>
      stored(
        sql.withTransaction(
          Effect.all(
            [
              deleteContacts(accountId),
              sql`DELETE FROM events WHERE source_id LIKE ${ofAccount(accountId)} ESCAPE '\\'`,
              sql`DELETE FROM held WHERE source_id LIKE ${ofAccount(accountId)} ESCAPE '\\'`,
              sql`DELETE FROM sync_tokens WHERE source_id LIKE ${ofAccount(accountId)} ESCAPE '\\'`,
              sql`DELETE FROM calendars WHERE account_id = ${accountId}`,
              sql`DELETE FROM settings WHERE name LIKE ${`icloud-snapshot:${ofAccount(accountId)}`} ESCAPE '\\'`,
              ...['block_seen', 'block_deletes'].map(
                (table) => sql`DELETE FROM ${sql(table)} WHERE source_id LIKE ${ofAccount(accountId)} ESCAPE '\\'`,
              ),
            ],
            { discard: true },
          ),
        ),
      ).pipe(Effect.tap(() => blocks.invalidateCache)),
  }
}

const likeText = (text: string): string => text.replaceAll(/[\\%_]/gu, String.raw`\$&`)

// An account's calendars have source IDs that start with the account's ID and a slash.
const ofAccount = (accountId: string): string => `${likeText(accountId)}/%`
