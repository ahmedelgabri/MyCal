import { DatabaseSync } from 'node:sqlite'

import { Effect, Exit } from 'effect'

import { StoreFailed } from '../../shared/errors'
import type { CalendarEvent, Contact } from '../../shared/types'
import type { PendingWrite, QueuedWrite } from '../pending-writes'
import type { RemoteCalendar, TimeRange } from '../providers/types'
import { errorMessage } from '../settle'

type StoreEffect<A> = Effect.Effect<A, StoreFailed>

/**
 * Events kept on this Mac, so the calendar can draw at once and without a connection. For each calendar
 * the store also knows which time ranges it holds in full and when each was fetched; a range it does not
 * hold in full is never answered from here, since missing events would look like free time.
 */
export interface EventStore {
  /** The calendar's events that touch the range and when they were fetched, or null if the range is not held in full. */
  read: (sourceId: string, range: TimeRange) => StoreEffect<{ events: CalendarEvent[]; fetchedAt: number } | null>
  /**
   * Whatever is stored for the range, also when it is not held in full, with the oldest fetch among it.
   * Only for when the calendar cannot be reached: some events are better than none then.
   */
  readAny: (sourceId: string, range: TimeRange) => StoreEffect<{ events: CalendarEvent[]; fetchedAt: number | null }>
  /** Replaces what is held for the range with a fresh fetch. Returns true if that changed any event. */
  write: (sourceId: string, range: TimeRange, events: CalendarEvent[], fetchedAt: number) => StoreEffect<boolean>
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
  invalidate: (sourceId: string) => StoreEffect<void>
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
  /** Forgets every contact and that MyCal may read any. */
  clearContacts: () => StoreEffect<void>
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
  saveSetting: (name: string, value: string) => StoreEffect<void>
  forgetCalendar: (sourceId: string) => StoreEffect<void>
  /** Removes everything for the calendars of an account. */
  forget: (accountId: string) => StoreEffect<void>
  close: () => StoreEffect<void>
}

export interface FeedRow {
  sourceId: string
  title: string
  color: string | null
  /** The feed's link, encrypted. */
  secretUrl: string
  fetchedAt: number
}

export interface StoredFeed extends FeedRow {
  /** The feed as last fetched; empty until the first fetch. */
  text: string
}

export type FeedChange = Partial<Omit<StoredFeed, 'sourceId'>>

interface Held {
  start: number
  end: number
  fetchedAt: number
}

/** An all-day event's dates are days in this Mac's time zone; a timed event's are instants. */
function toMs(time: string): number {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(time)
  return day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime() : Date.parse(time)
}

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
  let reached = range.start
  for (const piece of inside.toSorted((a, b) => a.start - b.start)) {
    if (piece.start > reached) return null
    reached = Math.max(reached, piece.end)
  }
  return reached >= range.end ? Math.min(...inside.map((piece) => piece.fetchedAt)) : null
}

const span = (range: TimeRange): { start: number; end: number } => ({
  start: range.start.getTime(),
  end: range.end.getTime(),
})

const TABLES = `
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS events (
    source_id TEXT NOT NULL,
    id TEXT NOT NULL,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (source_id, id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS events_by_time ON events (source_id, start_ms, end_ms);
  CREATE TABLE IF NOT EXISTS calendars (
    account_id TEXT PRIMARY KEY,
    data TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS pending_writes (
    key INTEGER PRIMARY KEY AUTOINCREMENT,
    data TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS sync_tokens (
    source_id TEXT PRIMARY KEY,
    token TEXT NOT NULL,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS feeds (
    source_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    color TEXT,
    secret_url TEXT NOT NULL,
    text TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS settings (
    name TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS contacts (
    account_id TEXT NOT NULL,
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (account_id, email)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS contact_access (
    account_id TEXT PRIMARY KEY,
    fetched_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS held (
    source_id TEXT NOT NULL,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL,
    fetched_at INTEGER NOT NULL
  ) STRICT;
`

/** Runs synchronous SQLite work as an effect; whatever it throws is StoreFailed. */
type Run = <A>(work: () => A) => StoreEffect<A>

export const openEventStore = (file: string): StoreEffect<EventStore> => {
  const run: Run = (work) =>
    Effect.try({ try: work, catch: (error) => new StoreFailed({ file, message: errorMessage(error) }) })
  return run(() => {
    const db = new DatabaseSync(file)
    db.exec(TABLES)
    return storeIn(db, run)
  })
}

function storeIn(db: DatabaseSync, run: Run): EventStore {
  const selectEvents = db.prepare(
    'SELECT data FROM events WHERE source_id = ? AND start_ms < ? AND end_ms > ? ORDER BY start_ms, id',
  )
  const deleteEvents = db.prepare('DELETE FROM events WHERE source_id = ? AND start_ms < ? AND end_ms > ?')
  const insertEvent = db.prepare('INSERT OR REPLACE INTO events VALUES (?, ?, ?, ?, ?)')
  const selectHeld = db.prepare('SELECT start_ms, end_ms, fetched_at FROM held WHERE source_id = ?')
  const deleteHeld = db.prepare('DELETE FROM held WHERE source_id = ?')
  const insertHeld = db.prepare('INSERT INTO held VALUES (?, ?, ?, ?)')

  const heldFor = (sourceId: string): Held[] =>
    selectHeld.all(sourceId).map((row) => ({
      start: Number(row['start_ms']),
      end: Number(row['end_ms']),
      fetchedAt: Number(row['fetched_at']),
    }))
  const stored = (sourceId: string, { start, end }: { start: number; end: number }): string[] =>
    selectEvents.all(sourceId, end, start).map((row) => String(row['data']))
  const syncTokenOf = (sourceId: string): { token: string; range: TimeRange } | null => {
    const row = db.prepare('SELECT token, start_ms, end_ms FROM sync_tokens WHERE source_id = ?').get(sourceId)
    if (!row) return null
    return {
      token: String(row['token']),
      range: { start: new Date(Number(row['start_ms'])), end: new Date(Number(row['end_ms'])) },
    }
  }

  const exec = (sql: string): StoreEffect<void> =>
    run(() => {
      db.exec(sql)
    })
  /** Keeps all that `work` changes, or, when it fails or is interrupted, none of it. */
  const transaction = <A>(work: () => A): StoreEffect<A> =>
    Effect.acquireUseRelease(
      exec('BEGIN'),
      () => run(work).pipe(Effect.tap(() => exec('COMMIT'))),
      (_, exit) => (Exit.isSuccess(exit) ? Effect.void : exec('ROLLBACK')),
    )

  return {
    read: (sourceId, range) =>
      run(() => {
        const fetchedAt = oldestFetch(heldFor(sourceId), span(range))
        if (fetchedAt === null) return null
        return { events: stored(sourceId, span(range)).map((data) => JSON.parse(data) as CalendarEvent), fetchedAt }
      }),

    readAny: (sourceId, range) =>
      run(() => {
        const within = span(range)
        const touching = heldFor(sourceId).filter((piece) => piece.start < within.end && piece.end > within.start)
        return {
          events: stored(sourceId, within).map((data) => JSON.parse(data) as CalendarEvent),
          fetchedAt: touching.length === 0 ? null : Math.min(...touching.map((piece) => piece.fetchedAt)),
        }
      }),

    calendars: (accountId) =>
      run(() => {
        const row = db.prepare('SELECT data FROM calendars WHERE account_id = ?').get(accountId)
        return row ? (JSON.parse(String(row['data'])) as RemoteCalendar[]) : null
      }),

    saveCalendars: (accountId, calendars) =>
      run(() => {
        db.prepare('INSERT OR REPLACE INTO calendars VALUES (?, ?)').run(accountId, JSON.stringify(calendars))
      }),

    write: (sourceId, range, events, fetchedAt) =>
      Effect.gen(function* () {
        const within = span(range)
        const { before, rows, held } = yield* run(() => ({
          before: stored(sourceId, within),
          rows: events
            .map((event) => ({ event, start: toMs(event.start), end: toMs(event.end), data: JSON.stringify(event) }))
            .toSorted((a, b) => a.start - b.start || a.event.id.localeCompare(b.event.id)),
          held: [...withoutRange(heldFor(sourceId), within), { ...within, fetchedAt }],
        }))
        yield* transaction(() => {
          deleteEvents.run(sourceId, within.end, within.start)
          for (const row of rows) insertEvent.run(sourceId, row.event.id, row.start, row.end, row.data)
          deleteHeld.run(sourceId)
          for (const piece of held) insertHeld.run(sourceId, piece.start, piece.end, piece.fetchedAt)
        })
        return before.length !== rows.length || rows.some((row, i) => row.data !== before[i])
      }),

    pendingWrites: () =>
      run(() =>
        db
          .prepare('SELECT key, data FROM pending_writes ORDER BY key')
          .all()
          .map((row) => ({ key: Number(row['key']), write: JSON.parse(String(row['data'])) as PendingWrite })),
      ),

    addPendingWrite: (write) =>
      run(() => {
        db.prepare('INSERT INTO pending_writes (data) VALUES (?)').run(JSON.stringify(write))
      }),

    replacePendingWrite: (key, write) =>
      run(() => {
        db.prepare('UPDATE pending_writes SET data = ? WHERE key = ?').run(JSON.stringify(write), key)
      }),
    removePendingWrite: (key) =>
      run(() => {
        db.prepare('DELETE FROM pending_writes WHERE key = ?').run(key)
      }),

    invalidate: (sourceId) =>
      run(() => {
        deleteHeld.run(sourceId)
      }),

    syncToken: (sourceId) => run(() => syncTokenOf(sourceId)),

    saveSyncToken: (sourceId, range, token) =>
      run(() => {
        if (token === null) db.prepare('DELETE FROM sync_tokens WHERE source_id = ?').run(sourceId)
        else {
          db.prepare('INSERT OR REPLACE INTO sync_tokens VALUES (?, ?, ?, ?)').run(
            sourceId,
            token,
            range.start.getTime(),
            range.end.getTime(),
          )
        }
      }),

    applyChanges: (sourceId, changed, removed) =>
      Effect.gen(function* () {
        const synced = yield* run(() => syncTokenOf(sourceId)?.range)
        const within = synced ? span(synced) : null
        return yield* transaction(() => {
          const result = { changed: false, unknown: false }
          const selectOne = db.prepare('SELECT data FROM events WHERE source_id = ? AND id = ?')
          const deleteOne = db.prepare('DELETE FROM events WHERE source_id = ? AND id = ?')
          for (const id of removed) {
            if (deleteOne.run(sourceId, id).changes === 0) result.unknown = true
            else result.changed = true
          }
          for (const event of changed) {
            const start = toMs(event.start)
            const end = toMs(event.end)
            const data = JSON.stringify(event)
            if (within && (start >= within.end || end <= within.start)) {
              // It moved out of the range MyCal keeps.
              if (deleteOne.run(sourceId, event.id).changes > 0) result.changed = true
            } else if (selectOne.get(sourceId, event.id)?.['data'] !== data) {
              insertEvent.run(sourceId, event.id, start, end, data)
              result.changed = true
            }
          }
          return result
        })
      }),

    saveContacts: (accountId, contacts, fetchedAt) =>
      transaction(() => {
        const insert = db.prepare('INSERT OR REPLACE INTO contacts VALUES (?, ?, ?)')
        db.prepare('DELETE FROM contacts WHERE account_id = ?').run(accountId)
        for (const contact of contacts) insert.run(accountId, contact.email, contact.name ?? '')
        db.prepare('INSERT OR REPLACE INTO contact_access VALUES (?, ?)').run(accountId, fetchedAt)
      }),

    contactsFetchedAt: (accountId) =>
      run(() => {
        const row = db.prepare('SELECT fetched_at FROM contact_access WHERE account_id = ?').get(accountId)
        return row ? Number(row['fetched_at']) : null
      }),

    searchContacts: (text, limit) =>
      run(() => {
        const has = `%${likeText(text)}%`
        const starts = `${likeText(text)}%`
        // One person can be in several accounts; the list shows each address once.
        return db
          .prepare(
            `SELECT email, MAX(name) AS name FROM contacts
             WHERE email LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\'
             GROUP BY email
             ORDER BY (MAX(name) LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\') DESC, MAX(name) = '', MAX(name), email
             LIMIT ?`,
          )
          .all(has, has, starts, starts, limit)
          .map((row) => {
            const name = String(row['name'])
            return { email: String(row['email']), ...(name === '' ? {} : { name }) }
          })
      }),

    clearContacts: () => exec('DELETE FROM contacts; DELETE FROM contact_access;'),

    // Without the texts: a calendar's text can be megabytes, and the list is read for every view.
    feeds: () =>
      run(() =>
        db
          .prepare('SELECT source_id, title, color, secret_url, fetched_at FROM feeds ORDER BY rowid')
          .all()
          .map((row) => ({
            sourceId: String(row['source_id']),
            title: String(row['title']),
            color: row['color'] === null ? null : String(row['color']),
            secretUrl: String(row['secret_url']),
            fetchedAt: Number(row['fetched_at']),
          })),
      ),

    feedText: (sourceId) =>
      run(() => {
        const row = db.prepare('SELECT text FROM feeds WHERE source_id = ?').get(sourceId)
        return row ? String(row['text']) : ''
      }),

    saveFeed: (feed) =>
      run(() => {
        // An update keeps the feed's place in the list.
        db.prepare(
          `INSERT INTO feeds VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (source_id) DO UPDATE SET title = excluded.title, color = excluded.color,
             secret_url = excluded.secret_url, text = excluded.text, fetched_at = excluded.fetched_at`,
        ).run(feed.sourceId, feed.title, feed.color, feed.secretUrl, feed.text, feed.fetchedAt)
      }),

    updateFeed: (sourceId, { title, color, secretUrl, text, fetchedAt }) =>
      run(() => {
        const { changes } = db
          .prepare(
            `UPDATE feeds SET title = coalesce(?, title), color = coalesce(?, color),
               secret_url = coalesce(?, secret_url), text = coalesce(?, text), fetched_at = coalesce(?, fetched_at)
             WHERE source_id = ?`,
          )
          .run(title ?? null, color ?? null, secretUrl ?? null, text ?? null, fetchedAt ?? null, sourceId)
        return changes > 0
      }),

    removeFeed: (sourceId) =>
      run(() => {
        db.prepare('DELETE FROM feeds WHERE source_id = ?').run(sourceId)
      }),

    setting: (name) =>
      run(() => {
        const row = db.prepare('SELECT value FROM settings WHERE name = ?').get(name)
        return row ? String(row['value']) : null
      }),

    saveSetting: (name, value) =>
      run(() => {
        db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(name, value)
      }),

    forgetCalendar: (sourceId) =>
      run(() => {
        db.prepare('DELETE FROM events WHERE source_id = ?').run(sourceId)
        db.prepare('DELETE FROM sync_tokens WHERE source_id = ?').run(sourceId)
        deleteHeld.run(sourceId)
      }),

    forget: (accountId) =>
      run(() => {
        db.prepare('DELETE FROM contacts WHERE account_id = ?').run(accountId)
        db.prepare('DELETE FROM contact_access WHERE account_id = ?').run(accountId)
        // An account's calendars have source IDs that start with the account's ID and a slash.
        db.prepare('DELETE FROM events WHERE source_id LIKE ? ESCAPE ?').run(`${likeText(accountId)}/%`, '\\')
        db.prepare('DELETE FROM held WHERE source_id LIKE ? ESCAPE ?').run(`${likeText(accountId)}/%`, '\\')
        db.prepare('DELETE FROM sync_tokens WHERE source_id LIKE ? ESCAPE ?').run(`${likeText(accountId)}/%`, '\\')
        db.prepare('DELETE FROM calendars WHERE account_id = ?').run(accountId)
      }),

    close: () =>
      run(() => {
        db.close()
      }),
  }
}

const likeText = (text: string): string => text.replaceAll(/[\\%_]/gu, String.raw`\$&`)
