import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from '@effect/vitest'
import { Effect, type Layer, Logger, Schema } from 'effect'

import { StoreFailed } from '../../shared/errors'
import type { CalendarEvent } from '../../shared/types'
import { oldestFetch, openEventStore, withoutRange } from './event-store'

const at = (hour: number): Date => new Date(Date.UTC(2026, 10, 18, hour))
const event = (id: string, from: number, to: number, title = id): CalendarEvent => ({
  id,
  sourceId: 'acc/cal',
  title,
  start: at(from).toISOString(),
  end: at(to).toISOString(),
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
})
const day = { start: at(0), end: at(24) }

/** A logger that keeps what the store notes, for a test to compare. */
const noting = (): { problems: string[]; noted: Layer.Layer<never> } => {
  const problems: string[] = []
  const noted = Logger.layer([
    Logger.make(({ message }) => {
      problems.push(String(message))
    }),
  ])
  return { problems, noted }
}

/** The tables as MyCal made them before it had migrations, with what such a store holds. */
const EARLIER_TABLES = `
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
  INSERT INTO held VALUES ('acc/cal', ${at(0).getTime()}, ${at(24).getTime()}, 100);
  INSERT INTO settings VALUES ('feedMinutes', '30');
`

/** An events.db made the way MyCal made it before migrations, holding `events` as rows of their own. */
const earlierStore = (events: { id: string; data: string }[]): Effect.Effect<string> =>
  Effect.promise(async () => {
    const file = path.join(await mkdtemp(path.join(tmpdir(), 'mycal-store-')), 'events.db')
    const db = new DatabaseSync(file)
    db.exec(EARLIER_TABLES)
    const insert = db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?)')
    for (const { id, data } of events) insert.run('acc/cal', id, at(9).getTime(), at(10).getTime(), data)
    db.close()
    return file
  })

describe('event store', () => {
  it.effect('answers only for ranges it holds in full', () =>
    Effect.gen(function* () {
      const store = yield* openEventStore(':memory:')
      expect(yield* store.read('acc/cal', day)).toBeNull()

      yield* store.write('acc/cal', { start: at(0), end: at(12) }, [event('a', 9, 10)], 100)
      expect((yield* store.read('acc/cal', { start: at(8), end: at(11) }))?.events.map((e) => e.id)).toEqual(['a'])
      expect(yield* store.read('acc/cal', day)).toBeNull()
      expect(yield* store.read('acc/other', { start: at(8), end: at(11) })).toBeNull()

      yield* store.write('acc/cal', { start: at(12), end: at(24) }, [event('b', 14, 15)], 200)
      expect(yield* store.read('acc/cal', day)).toMatchObject({ fetchedAt: 100 })
      expect((yield* store.read('acc/cal', day))?.events.map((e) => e.id)).toEqual(['a', 'b'])
    }),
  )

  it.effect('replaces the events of a range, and says whether anything changed', () =>
    Effect.gen(function* () {
      const store = yield* openEventStore(':memory:')
      expect(yield* store.write('acc/cal', day, [event('a', 9, 10), event('b', 14, 15)], 100)).toBe(true)
      expect(yield* store.write('acc/cal', day, [event('b', 14, 15), event('a', 9, 10)], 200)).toBe(false)
      expect(yield* store.read('acc/cal', day)).toMatchObject({ fetchedAt: 200 })

      // Deleted elsewhere: a fresh fetch no longer has it.
      expect(yield* store.write('acc/cal', day, [event('b', 14, 15, 'Renamed')], 300)).toBe(true)
      expect((yield* store.read('acc/cal', day))?.events.map((e) => e.title)).toEqual(['Renamed'])
    }),
  )

  it.effect('preserves unreadable members and replaces healthy members, including all occurrences in a delta', () =>
    Effect.gen(function* () {
      const store = yield* openEventStore(':memory:')
      const source = 'acc/cal'
      yield* store.write(source, day, [event('bad.ics', 1, 2), event('gone.ics', 3, 4)], 1, 'one')
      const first = event('series.ics/first', 5, 6)
      const second = event('series.ics/second', 7, 8)
      yield* store.write(source, day, [first, second], 2, 'two', ['bad.ics'])
      expect((yield* store.read(source, day))?.events).toMatchObject([
        { id: 'bad.ics', editable: false, replyable: false },
        { id: first.id },
        { id: second.id },
      ])
      yield* store.applyICloudDelta(source, day, { token: 'three', names: ['series.ics'], events: [second] }, 3)
      expect((yield* store.read(source, day))?.events.map(({ id }) => id)).toEqual(['bad.ics', second.id])
      expect(yield* store.syncToken(source)).toEqual({ token: 'three', range: day })
    }),
  )

  it.effect('keeps what it held when a write fails part way', () =>
    Effect.gen(function* () {
      const store = yield* openEventStore(':memory:')
      yield* store.write('acc/cal', day, [event('a', 9, 10)], 100)
      // The old events are deleted before the new ones go in, and this one cannot go in.
      const broken = { ...event('broken', 11, 12), start: 'not a time' }
      const failed = yield* Effect.flip(store.write('acc/cal', day, [event('b', 14, 15), broken], 200))
      expect(failed).toBeInstanceOf(StoreFailed)
      expect(yield* store.read('acc/cal', day)).toEqual({ events: [event('a', 9, 10)], fetchedAt: 100 })
      expect(yield* store.write('acc/cal', day, [event('b', 14, 15)], 300)).toBe(true)
    }),
  )

  it.effect('keeps an event that reaches into a range when the range next to it is replaced', () =>
    Effect.gen(function* () {
      const store = yield* openEventStore(':memory:')
      yield* store.write('acc/cal', day, [event('long', 10, 14)], 100)
      yield* store.write('acc/cal', { start: at(12), end: at(24) }, [event('long', 10, 14)], 200)
      expect((yield* store.read('acc/cal', { start: at(0), end: at(12) }))?.events.map((e) => e.id)).toEqual(['long'])
    }),
  )

  it.effect('fetches again after a change made in MyCal, and forgets a removed account', () =>
    Effect.gen(function* () {
      const store = yield* openEventStore(':memory:')
      yield* store.write('acc/cal', day, [event('a', 9, 10)], 100)
      yield* store.write('acc2/cal', day, [event('a', 9, 10)], 100)
      yield* store.invalidate('acc/cal')
      expect(yield* store.read('acc/cal', day)).toBeNull()

      yield* store.write('acc/cal', day, [event('a', 9, 10)], 200)
      yield* store.forget('acc')
      expect(yield* store.read('acc/cal', day)).toBeNull()
      expect(yield* store.read('acc2/cal', day)).not.toBeNull()
    }),
  )

  it.effect('opens a store made before migrations with what it held, and records the migration', () =>
    Effect.gen(function* () {
      const file = yield* earlierStore([{ id: 'a', data: JSON.stringify(event('a', 9, 10)) }])
      const store = yield* openEventStore(file)
      expect(yield* store.read('acc/cal', day)).toEqual({ events: [event('a', 9, 10)], fetchedAt: 100 })
      expect(yield* store.setting('feedMinutes')).toBe('30')

      const db = new DatabaseSync(file, { readOnly: true })
      expect(db.prepare('SELECT migration_id, name FROM effect_sql_migrations').all()).toEqual([
        { migration_id: 1, name: 'tables' },
        { migration_id: 2, name: 'blocks' },
        { migration_id: 3, name: 'indexes' },
        { migration_id: 4, name: 'location_index' },
      ])
      db.close()
    }),
  )

  it.effect('reports unchanged when same-start events have mixed-case IDs', () =>
    Effect.gen(function* () {
      const store = yield* openEventStore(':memory:')
      const sameStart = [event('a', 9, 10), event('B', 9, 10)]
      expect(yield* store.write('acc/cal', day, sameStart, 100)).toBe(true)
      expect(yield* store.write('acc/cal', day, sameStart, 200)).toBe(false)
    }),
  )

  it.effect('reads a JSON setting with its schema, and notes one it cannot read', () => {
    const { problems, noted } = noting()
    return Effect.gen(function* () {
      const store = yield* openEventStore(':memory:')
      const colors = Schema.Record(Schema.String, Schema.String)
      yield* store.saveSetting('good', '{"work":"#ff0000"}')
      yield* store.saveSetting('bad', '{"work":7}')

      expect(yield* store.jsonSetting('good', colors)).toEqual({ work: '#ff0000' })
      expect(yield* store.jsonSetting('never', colors)).toBeNull()
      expect(yield* store.jsonSetting('bad', colors)).toBeNull()
      expect(problems).toEqual(['Store: the setting bad that MyCal cannot read; it is the default now'])
    }).pipe(Effect.provide(noted))
  })

  it.effect('deletes a cached row it cannot read, and keeps a change waiting to be sent that it cannot read', () => {
    const { problems, noted } = noting()
    return Effect.gen(function* () {
      const file = yield* earlierStore([
        { id: 'a', data: JSON.stringify(event('a', 9, 10)) },
        { id: 'b', data: JSON.stringify({ ...event('b', 9, 10), title: 7 }) },
      ])
      yield* Effect.sync(() => {
        const db = new DatabaseSync(file)
        db.prepare('INSERT INTO pending_writes (data) VALUES (?)').run('{"kind":7}')
        db.close()
      })
      const store = yield* openEventStore(file)
      expect(yield* store.read('acc/cal', day)).toEqual({ events: [event('a', 9, 10)], fetchedAt: 100 })
      expect(yield* store.pendingWrites()).toEqual([])
      const left = yield* Effect.sync(() => {
        const db = new DatabaseSync(file)
        const rows = {
          events: db
            .prepare('SELECT id FROM events')
            .all()
            .map((row) => row['id']),
          writes: db.prepare('SELECT count(*) AS n FROM pending_writes').get()?.['n'],
        }
        db.close()
        return rows
      })
      expect(left).toEqual({ events: ['a'], writes: 1 })
      expect(problems).toEqual([
        'Store: deleted an event that MyCal cannot read; the next fetch brings it back',
        'Store: kept a change waiting to be sent that MyCal cannot read',
      ])
    }).pipe(Effect.provide(noted))
  })
})

describe('held ranges', () => {
  const held = [
    { start: 0, end: 10, fetchedAt: 1 },
    { start: 10, end: 20, fetchedAt: 2 },
  ]

  it('finds a gap', () => {
    expect(oldestFetch(held, { start: 5, end: 15 })).toBe(1)
    expect(oldestFetch(held, { start: 12, end: 18 })).toBe(2)
    expect(oldestFetch(held, { start: 15, end: 25 })).toBeNull()
    expect(
      oldestFetch(
        [
          { start: 0, end: 10, fetchedAt: 1 },
          { start: 12, end: 20, fetchedAt: 2 },
        ],
        { start: 5, end: 15 },
      ),
    ).toBeNull()
  })

  it('cuts a range out of the middle of a held one', () => {
    expect(withoutRange([{ start: 0, end: 10, fetchedAt: 1 }], { start: 4, end: 6 })).toEqual([
      { start: 0, end: 4, fetchedAt: 1 },
      { start: 6, end: 10, fetchedAt: 1 },
    ])
  })
})
