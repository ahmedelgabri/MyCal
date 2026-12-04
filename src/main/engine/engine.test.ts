import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it, vi } from '@effect/vitest'
import { Clock, Effect, type Scope } from 'effect'
import { TestClock } from 'effect/testing'

import type { AskedBlocks } from '../../shared/api'
import type { StoreFailed } from '../../shared/errors'
import type { BlockMode, CalendarEvent, EventFields, EventKey } from '../../shared/types'
import { createLinkStore, type LinkStore } from '../blocks'
import { openEventStore, type EventStore } from '../store/event-store'
import { makeBlockEngine, type BlockEngine } from './engine'
import type { BlockIO, WriteAnswer } from './io'
import type { Unknown } from './reads'
import { keyText } from './record'
import { hashOf, readTag, storedTag, tagOf, type StoredTag } from './tag'

/** An event in the in-memory calendars. `etag` goes up with each change. */
interface Ev {
  fields: EventFields
  etag: number
  tag?: StoredTag
  uid?: string
  slot?: string
  series?: string
  cancelled?: boolean
  declined?: boolean
  guests?: boolean
}

const HOUR = 60 * 60 * 1000
const at = (hour: number): string => new Date(Date.UTC(2026, 11, 1, hour)).toISOString()
const meeting = (title: string, hour = 10): EventFields => ({
  title,
  start: at(hour),
  end: at(hour + 1),
  allDay: false,
  busy: true,
  location: 'Room 4',
})
const busyAt = (hour: number): EventFields => ({
  title: 'Busy',
  start: at(hour),
  end: at(hour + 1),
  allDay: false,
  busy: true,
})

const WORK = 'google:me@example.com/work'
const HOME = 'icloud:p1/home'
const SHARED = 'google:me@example.com/shared'

/**
 * Calendars in memory, with what was written to them. `offline`: the account cannot be asked now.
 * `lost`: the account lost the calendar (an answer that proves nothing). `loseAnswers`: writes carried
 * out whose answer is lost.
 */
class World {
  public cals = new Map<string, Map<string, Ev>>([
    [WORK, new Map()],
    [HOME, new Map()],
    [SHARED, new Map()],
  ])
  public offline = new Set<string>()
  public lost = new Set<string>()
  public writes: string[] = []
  public reads = 0
  public loseAnswers = 0
  /** Blocks whose writes the calendar refuses for now. */
  public refusing = new Set<string>()
  /** A block that someone gives a guest right when MyCal tries to write it. */
  public guestAfterWrite = ''
  /** Answer an absent original as iCloud does now: unknown, not deleted. */
  public absentUnknown = false
  public queued = new Set<string>()

  public add(sourceId: string, id: string, event: Omit<Ev, 'etag'>): void {
    this.cals.get(sourceId)?.set(id, { uid: `${id}@example.com`, slot: '', series: '', ...event, etag: 1 })
  }

  public event(key: EventKey): Ev | undefined {
    return this.cals.get(key.sourceId)?.get(key.id)
  }

  public change(key: EventKey, change: Partial<Ev>): void {
    const found = this.event(key)
    if (found) this.cals.get(key.sourceId)?.set(key.id, { ...found, ...change, etag: found.etag + 1 })
  }

  public remove(key: EventKey): void {
    this.cals.get(key.sourceId)?.delete(key.id)
  }

  public blocksOn(sourceId: string): [string, Ev][] {
    return [...(this.cals.get(sourceId) ?? [])].filter(([, event]) => event.tag !== undefined)
  }
}

const unreachable = (world: World, sourceId: string): Unknown | null =>
  world.offline.has(sourceId)
    ? { kind: 'unknown', reason: 'offline', transient: true }
    : world.lost.has(sourceId)
      ? { kind: 'unknown', reason: 'not found' }
      : null

function worldIO(world: World): BlockIO {
  return {
    readBlock: (key) =>
      Effect.sync(() => {
        world.reads += 1
        const away = unreachable(world, key.sourceId)
        if (away) return away
        const event = world.event(key)
        if (!event || event.cancelled === true) return { kind: 'missing' }
        return {
          kind: 'found',
          etag: `"${event.etag}"`,
          ...(event.tag ? { stored: event.tag } : {}),
          ordinary: event.guests !== true,
          ...(event.guests === true ? { why: 'has guests' } : {}),
          fields: event.fields,
        }
      }),
    readOriginal: (key) =>
      Effect.sync(() => {
        const away = unreachable(world, key.sourceId)
        if (away) return away
        const event = world.event(key)
        if (!event) return world.absentUnknown ? { kind: 'unknown', reason: '404' } : { kind: 'missing', whole: true }
        const identity = {
          ...(event.uid === undefined ? {} : { uid: event.uid }),
          slot: event.slot ?? '',
          series: event.series ?? '',
        }
        if (event.cancelled === true) return { kind: 'cancelled', ...identity }
        return {
          kind: 'found',
          ...identity,
          tagged: event.tag !== undefined,
          ...(event.declined === true ? { selfAnswer: 'declined' as const } : {}),
          fields: event.fields,
          version: `"${event.etag}"`,
        }
      }),
    write: (key, write, etag) =>
      Effect.sync((): WriteAnswer => {
        if (world.guestAfterWrite === key.id) world.change(key, { guests: true })
        if (world.offline.has(key.sourceId) || world.refusing.has(key.id)) return { kind: 'later', reason: 'offline' }
        const event = world.event(key)
        if (!event) return { kind: 'missing' }
        if (`"${event.etag}"` !== etag) return { kind: 'conflict' }
        world.writes.push(`${write.kind} ${key.id}`)
        if (write.kind === 'delete') world.remove(key)
        if (write.kind === 'untag') world.change(key, { tag: undefined })
        if (write.kind === 'update') world.change(key, { fields: write.fields, tag: storedTag(write.tag) })
        if (world.loseAnswers > 0) {
          world.loseAnswers -= 1
          return { kind: 'unclear', reason: 'no answer' }
        }
        const after = world.event(key)
        return { kind: 'done', ...(after ? { etag: `"${after.etag}"` } : {}) }
      }),
    create: (sourceId, uid, fields, tag) =>
      Effect.sync((): WriteAnswer => {
        if (world.offline.has(sourceId)) return { kind: 'later', reason: 'offline' }
        if (world.event({ sourceId, id: uid })) return { kind: 'conflict' }
        world.writes.push(`create ${uid}`)
        world.add(sourceId, uid, { fields, tag: storedTag(tag) })
        if (world.loseAnswers > 0) {
          world.loseAnswers -= 1
          return { kind: 'unclear', reason: 'no answer' }
        }
        return { kind: 'done', etag: '"1"' }
      }),
    blockId: (_sourceId, uid) => uid,
    sourceIds: () => Effect.sync(() => [...world.cals.keys()]),
  }
}

const asStored = (sourceId: string, id: string, { fields, ...event }: Ev): CalendarEvent => ({
  id,
  sourceId,
  title: fields.title,
  start: fields.start,
  end: fields.end,
  allDay: fields.allDay,
  busy: fields.busy,
  ...(fields.location === undefined ? {} : { location: fields.location }),
  recurring: event.slot !== '' && event.slot !== undefined,
  editable: true,
  revision: `"${event.etag}"`,
  ...(event.tag ? { tag: event.tag } : {}),
  ...(event.declined === true ? { response: 'declined' as const } : {}),
})

interface Harness {
  world: World
  links: LinkStore
  engine: BlockEngine
  store: EventStore
  held: AskedBlocks[]
  /** What a sync of every calendar would store. */
  sync: Effect.Effect<void, StoreFailed>
  /** A sync, then passes until the engine has nothing left to read. */
  settle: Effect.Effect<void, StoreFailed>
  /** A new engine on the same store and calendars, as after a restart. */
  restart: () => BlockEngine
}

const harness = (world = new World()): Effect.Effect<Harness, StoreFailed, Scope.Scope> =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.UTC(2026, 10, 30))
    const dir = yield* Effect.promise(async () => mkdtemp(path.join(tmpdir(), 'mycal-engine-')))
    const store = yield* openEventStore(path.join(dir, 'events.db'))
    const held: AskedBlocks[] = []
    const links = createLinkStore(path.join(dir, 'blocks.json'))
    const io = worldIO(world)
    // As the account service does: the stored events get a written block at once, and lose a deleted one.
    const write: BlockIO['write'] = (key, change, etag) =>
      io.write(key, change, etag).pipe(
        Effect.tap((answer) => {
          if (answer.kind !== 'done') return Effect.void
          const now = world.event(key)
          return Effect.orDie(
            store.applyChanges(key.sourceId, now ? [asStored(key.sourceId, key.id, now)] : [], now ? [] : [key.id]),
          )
        }),
      )
    const make = (): BlockEngine =>
      makeBlockEngine({
        io: { ...io, write },
        store: store.blocks,
        links,
        events: store,
        queued: () => Effect.sync(() => world.queued),
        onHeld: (asked) => {
          held.push(asked)
        },
        onFailing: vi.fn<(count: number) => void>(),
        onStopped: vi.fn<() => void>(),
      })
    const harnessed: Harness = {
      world,
      links,
      engine: make(),
      store,
      held,
      sync: Clock.currentTimeMillis.pipe(
        Effect.flatMap((now) =>
          Effect.forEach(
            [...world.cals],
            ([sourceId, events]) =>
              store.write(
                sourceId,
                { start: new Date(Date.UTC(2026, 10, 1)), end: new Date(Date.UTC(2027, 1, 1)) },
                [...events].map(([id, event]) => asStored(sourceId, id, event)),
                now,
              ),
            { discard: true },
          ),
        ),
      ),
      settle: Effect.suspend(() =>
        harnessed.sync.pipe(
          Effect.andThen(Effect.repeat(harnessed.engine.pass, { times: 3 })),
          Effect.andThen(harnessed.sync),
        ),
      ),
      restart: () => {
        harnessed.engine = make()
        return harnessed.engine
      },
    }
    return harnessed
  })

const run =
  <A>(test: (h: Harness) => Effect.Effect<A, unknown>, world?: World) =>
  () =>
    Effect.scoped(harness(world).pipe(Effect.flatMap(test)))

/** Two meetings on WORK: `a` at 10:00 and `b` at 12:00. */
const addAB = (world: World): void => {
  world.add(WORK, 'a', { fields: meeting('A') })
  world.add(WORK, 'b', { fields: meeting('B', 12) })
}

/** Meeting `a` on WORK at 10:00, blocked as Busy on HOME. */
const blockA = (h: Harness): Effect.Effect<EventKey, unknown> =>
  Effect.suspend(() => {
    h.world.add(WORK, 'a', { fields: meeting('A') })
    return blockOn(h, 'a', HOME)
  })

/** "Block on…" for an event on WORK, onto `target`. Returns the block's key. */
const blockOn = (h: Harness, id: string, target: string, mode: BlockMode = 'busy'): Effect.Effect<EventKey, unknown> =>
  Effect.gen(function* () {
    yield* h.engine.create({ sourceId: WORK, id }, target, mode)
    const made = h.world.blocksOn(target).find(([, event]) => readTag(event.tag).kind === 'tag' && event.tag?.id === id)
    if (!made) return yield* Effect.die(new Error(`No block of ${id} on ${target}`))
    h.world.writes.length = 0
    return { sourceId: target, id: made[0] }
  })

describe('blocks follow their originals', () => {
  it.effect(
    'moves a block with its original and puts back what someone changed on it',
    run((h) =>
      Effect.gen(function* () {
        h.world.add(WORK, 'lunch', { fields: meeting('Lunch') })
        const block = yield* blockOn(h, 'lunch', HOME)
        expect(h.world.event(block)?.fields).toEqual(busyAt(10))

        h.world.change({ sourceId: WORK, id: 'lunch' }, { fields: meeting('Lunch', 14) })
        yield* h.settle
        expect(h.world.event(block)?.fields).toEqual(busyAt(14))

        h.world.change(block, { fields: { ...busyAt(14), title: 'Mine now' } })
        yield* h.settle
        expect(h.world.event(block)?.fields.title).toBe('Busy')
        expect(h.world.writes).toEqual([`update ${block.id}`, `update ${block.id}`])
      }),
    ),
  )

  it.effect(
    'deletes the block when the organizer cancels or the user declines, and never makes it again',
    run((h) =>
      Effect.gen(function* () {
        h.world.add(WORK, 'review', { fields: meeting('Review') })
        h.world.add(WORK, 'sync', { fields: meeting('Sync', 12) })
        const cancelled = yield* blockOn(h, 'review', HOME)
        const declined = yield* blockOn(h, 'sync', HOME)
        h.world.change({ sourceId: WORK, id: 'review' }, { cancelled: true })
        h.world.change({ sourceId: WORK, id: 'sync' }, { declined: true })
        yield* h.settle
        expect(h.world.event(cancelled)).toBeUndefined()
        expect(h.world.event(declined)).toBeUndefined()

        // Accepting again does not bring the block back.
        h.world.change({ sourceId: WORK, id: 'sync' }, { declined: false })
        yield* h.settle
        expect(h.world.writes.filter((line) => line.startsWith('create'))).toEqual([])
        expect(h.held).toEqual([])
      }),
    ),
  )

  it.effect(
    'deletes nothing on a stored copy alone: the fresh read wins',
    run((h) =>
      Effect.gen(function* () {
        h.world.add(WORK, 'standup', { fields: meeting('Standup') })
        const block = yield* blockOn(h, 'standup', HOME)
        // The store says declined; the user accepted again before this Mac read it.
        h.world.change({ sourceId: WORK, id: 'standup' }, { declined: true })
        yield* h.sync
        h.world.change({ sourceId: WORK, id: 'standup' }, { declined: false })
        yield* h.engine.pass
        expect(h.world.event(block)).toBeDefined()
        expect(h.world.writes.filter((line) => line.startsWith('delete'))).toEqual([])
      }),
    ),
  )

  it.effect(
    'leaves a block alone while its original cannot be read, or reads as another event',
    run((h) =>
      Effect.gen(function* () {
        addAB(h.world)
        const lost = yield* blockOn(h, 'a', HOME)
        const reused = yield* blockOn(h, 'b', HOME)
        h.world.lost.add(WORK)
        yield* h.settle
        h.world.lost.delete(WORK)
        // The ID now holds another event: a new UID.
        h.world.change({ sourceId: WORK, id: 'b' }, { uid: 'someone-else@example.com', cancelled: true })
        yield* TestClock.adjust(7 * HOUR)
        yield* h.settle
        expect(h.world.event(lost)).toBeDefined()
        expect(h.world.event(reused)).toBeDefined()
        expect(h.world.writes).toEqual([])
      }),
    ),
  )

  it.effect(
    'checks a block that keeps failing at once when the user asks, not after its wait',
    run((h) =>
      Effect.gen(function* () {
        const block = yield* blockA(h)
        h.world.refusing.add(block.id)
        h.world.change({ sourceId: WORK, id: 'a' }, { fields: meeting('A', 15) })
        yield* h.settle
        h.world.refusing.clear()
        yield* h.engine.pass
        expect(h.world.writes).toEqual([])

        yield* h.engine.retry
        expect(h.world.writes).toEqual([`update ${block.id}`])
      }),
    ),
  )

  it.effect(
    'knows the blocks of an event, wherever they are, until they are removed',
    run((h) =>
      Effect.gen(function* () {
        const block = yield* blockA(h)
        expect((yield* h.engine.shown([])).links).toEqual([
          { source: { sourceId: WORK, id: 'a' }, target: block, mode: 'busy' },
        ])
        yield* h.engine.remove(block)
        expect((yield* h.engine.shown([])).links).toEqual([])
      }),
    ),
  )

  it.effect(
    'does not read again a block it has just written',
    run((h) =>
      Effect.gen(function* () {
        const block = yield* blockA(h)
        yield* h.settle
        h.world.change({ sourceId: WORK, id: 'a' }, { fields: meeting('A', 15) })
        yield* h.sync
        yield* h.engine.pass
        expect(h.world.writes).toEqual([`update ${block.id}`])
        const reads = h.world.reads
        // The write changed the block's stored copy, and a sync stores it once more.
        yield* h.engine.pass
        yield* h.sync
        yield* h.engine.pass
        expect(h.world.reads).toBe(reads)
      }),
    ),
  )

  it.effect(
    'leaves a removed block alone when the account lists its old copy once more',
    run((h) =>
      Effect.gen(function* () {
        const block = yield* blockA(h)
        yield* h.settle
        const old = yield* h.store.cachedEvent(block.sourceId, block.id)
        yield* h.engine.remove(block)
        yield* h.store.applyChanges(block.sourceId, old ? [old] : [], [])
        const reads = h.world.reads
        yield* Effect.repeat(h.engine.pass, { times: 2 })
        expect(h.world.reads).toBe(reads)
        expect([...(yield* h.engine.shown([])).stopped]).toEqual([])
      }),
    ),
  )

  it.effect(
    'does not write a block that has guests, and follows it again without them',
    run((h) =>
      Effect.gen(function* () {
        const block = yield* blockA(h)
        h.world.change(block, { guests: true })
        h.world.change({ sourceId: WORK, id: 'a' }, { fields: meeting('A', 15) })
        yield* h.settle
        expect(h.world.writes).toEqual([])
        // The window marks it meanwhile.
        expect([...(yield* h.engine.shown([])).stopped]).toEqual([[keyText(block), 'changed']])

        h.world.change(block, { guests: false })
        yield* TestClock.adjust(7 * HOUR)
        yield* h.settle
        expect(h.world.writes).toEqual([`update ${block.id}`])
        expect([...(yield* h.engine.shown([])).stopped]).toEqual([])
      }),
    ),
  )

  it.effect(
    'goes on following healthy blocks behind many that wait for a calendar that does not answer',
    run((h) =>
      Effect.gen(function* () {
        for (let i = 0; i < 25; i += 1) {
          h.world.add(WORK, `s${i}`, { fields: meeting(`S${i}`) })
          yield* blockOn(h, `s${i}`, SHARED)
        }
        const healthy = yield* blockA(h)
        h.world.offline.add(SHARED)
        for (let i = 0; i < 25; i += 1)
          h.world.change({ sourceId: WORK, id: `s${i}` }, { fields: meeting(`S${i}`, 15) })
        h.world.change({ sourceId: WORK, id: 'a' }, { fields: meeting('A', 16) })
        yield* h.settle
        expect(h.world.event(healthy)?.fields).toEqual(busyAt(16))
      }),
    ),
  )

  it.effect(
    'does not make again a block someone deleted, and reads back a write whose answer was lost',
    run((h) =>
      Effect.gen(function* () {
        addAB(h.world)
        const gone = yield* blockOn(h, 'a', HOME)
        const lost = yield* blockOn(h, 'b', HOME)
        h.world.remove(gone)
        h.world.change({ sourceId: WORK, id: 'a' }, { fields: meeting('A', 15) })
        h.world.change({ sourceId: WORK, id: 'b' }, { fields: meeting('B', 16) })
        h.world.loseAnswers = 1
        yield* h.settle
        expect(h.world.event(gone)).toBeUndefined()
        expect(h.world.event(lost)?.fields).toEqual(busyAt(16))
        expect(h.world.writes).toEqual([`update ${lost.id}`])
      }),
    ),
  )

  it.effect(
    'goes on following other blocks while one waits for a calendar that does not answer',
    run((h) =>
      Effect.gen(function* () {
        addAB(h.world)
        yield* blockOn(h, 'a', SHARED)
        const followed = yield* blockOn(h, 'b', HOME)
        h.world.change({ sourceId: WORK, id: 'a' }, { fields: meeting('A', 15) })
        h.world.offline.add(SHARED)
        yield* h.settle
        h.world.change({ sourceId: WORK, id: 'b' }, { fields: meeting('B', 16) })
        yield* h.settle
        expect(h.world.event(followed)?.fields).toEqual(busyAt(16))
      }),
    ),
  )

  it.effect(
    'reads a block that shows its original again only when one of them changes',
    run((h) =>
      Effect.gen(function* () {
        h.world.add(WORK, 'a', { fields: meeting('A') })
        yield* blockOn(h, 'a', HOME)
        yield* h.settle
        h.world.reads = 0
        yield* h.settle
        expect(h.world.reads).toBe(0)
      }),
    ),
  )

  it.effect(
    'does not remove an event that stopped being a block',
    run((h) =>
      Effect.gen(function* () {
        const block = yield* blockA(h)
        h.world.change(block, { guests: true })
        const failure = yield* Effect.flip(h.engine.remove(block))
        expect(failure.message).toContain('no longer a block')
        expect(h.world.event(block)).toBeDefined()
      }),
    ),
  )

  it.effect(
    'waits while the user’s own change to the original is in the queue',
    run((h) =>
      Effect.gen(function* () {
        const block = yield* blockA(h)
        h.world.change({ sourceId: WORK, id: 'a' }, { cancelled: true })
        h.world.queued.add(keyText({ sourceId: WORK, id: 'a' }))
        yield* h.settle
        expect(h.world.event(block)).toBeDefined()
        h.world.queued.clear()
        yield* h.settle
        expect(h.world.event(block)).toBeUndefined()
      }),
    ),
  )
})

/** Meetings `<prefix>0`, `<prefix>1`, … on WORK, each blocked on HOME, then all cancelled. */
const cancelMany = (h: Harness, count: number, prefix = 'm'): Effect.Effect<EventKey[], unknown> =>
  Effect.gen(function* () {
    const blocks: EventKey[] = []
    for (let i = 0; i < count; i += 1) {
      h.world.add(WORK, `${prefix}${i}`, { fields: meeting(`M${i}`) })
      blocks.push(yield* blockOn(h, `${prefix}${i}`, HOME))
    }
    for (let i = 0; i < count; i += 1) h.world.change({ sourceId: WORK, id: `${prefix}${i}` }, { cancelled: true })
    return blocks
  })

describe('the mass-delete guard', () => {
  it.effect(
    'holds 11 deletes found in one check, then does what the user answers, after a restart too',
    run((h) =>
      Effect.gen(function* () {
        // Enough blocks that 11 is under a quarter of them: only the limit of 10 holds.
        for (let i = 0; i < 40; i += 1) {
          h.world.add(WORK, `ok${i}`, { fields: meeting(`Ok${i}`) })
          yield* blockOn(h, `ok${i}`, HOME)
        }
        yield* h.settle
        const blocks = yield* cancelMany(h, 11)
        yield* h.settle
        expect(h.world.writes).toEqual([])
        expect(h.held.at(-1)?.count).toBe(11)

        const engine = h.restart()
        const asked = yield* engine.held
        expect(asked.count).toBe(11)
        // One original came back before the answer: its block stays, untouched.
        h.world.change({ sourceId: WORK, id: 'm0' }, { cancelled: false })
        yield* engine.answerHold('delete', asked.batch)
        expect(h.world.writes.filter((line) => line.startsWith('delete'))).toHaveLength(10)
        expect(h.world.event(blocks[0] ?? { sourceId: '', id: '' })).toBeDefined()
        expect((yield* engine.held).count).toBe(0)
      }),
    ),
  )

  it.effect(
    'applies an answer only to the deletes its question named',
    run((h) =>
      Effect.gen(function* () {
        yield* cancelMany(h, 12)
        yield* h.settle
        const asked = yield* h.engine.held
        yield* cancelMany(h, 11, 'n')
        yield* h.settle
        expect((yield* h.engine.held).count).toBe(23)
        yield* h.engine.answerHold('delete', asked.batch)
        expect(h.world.writes).toEqual([])
        expect(h.held.at(-1)?.count).toBe(23)
      }),
    ),
  )

  it.effect(
    'keeps held blocks as plain events when the user says so',
    run((h) =>
      Effect.gen(function* () {
        const blocks = yield* cancelMany(h, 12)
        yield* h.settle
        const asked = yield* h.engine.held
        expect(asked.count).toBe(12)
        yield* h.engine.answerHold('keep', asked.batch)
        expect(h.world.writes.filter((line) => line.startsWith('untag'))).toHaveLength(12)
        expect(blocks.map((block) => h.world.event(block)?.tag)).toEqual(Array.from({ length: 12 }))
        expect((yield* h.engine.held).count).toBe(0)
      }),
    ),
  )

  it.effect(
    'leaves the blocks held, and does not ask again, when it cannot check them for the answer',
    run((h) =>
      Effect.gen(function* () {
        yield* cancelMany(h, 12)
        yield* h.settle
        const asked = yield* h.engine.held
        const questions = h.held.length
        h.world.offline.add(HOME)
        expect(yield* h.engine.answerHold('delete', asked.batch)).toBe(12)
        expect(h.held).toHaveLength(questions)
        expect(h.world.writes).toEqual([])

        h.world.offline.clear()
        expect(yield* h.engine.answerHold('delete', asked.batch)).toBe(0)
        expect(h.world.blocksOn(HOME)).toEqual([])
      }),
    ),
  )

  it.effect(
    'does not hold deletes the user made in MyCal',
    run((h) =>
      Effect.gen(function* () {
        yield* cancelMany(h, 12)
        for (let i = 0; i < 12; i += 1)
          yield* h.engine.originalChanged({ sourceId: WORK, id: `m${i}` }, 'deleted', { uid: `m${i}@example.com` })
        yield* h.settle
        expect(h.world.writes.filter((line) => line.startsWith('delete'))).toHaveLength(12)
        expect(h.held).toEqual([])
      }),
    ),
  )
})

describe('making a block', () => {
  it.effect(
    'never sends a create twice, and says so when it cannot confirm one',
    run((h) =>
      Effect.gen(function* () {
        h.world.add(WORK, 'a', { fields: meeting('A') })
        h.world.offline.add(HOME)
        yield* Effect.flip(h.engine.create({ sourceId: WORK, id: 'a' }, HOME, 'busy'))
        h.world.offline.delete(HOME)
        expect(h.world.writes).toEqual([])

        // Made, but the answer is lost and the read-back gets none either.
        h.world.loseAnswers = 1
        h.world.lost.add(HOME)
        const failure = yield* Effect.flip(h.engine.create({ sourceId: WORK, id: 'a' }, HOME, 'busy'))
        expect(failure.message).toContain('could not confirm the block yet')
        expect(h.world.writes.filter((line) => line.startsWith('create'))).toHaveLength(1)
      }),
    ),
  )

  it.effect(
    'does not make a block of a block',
    run((h) =>
      Effect.gen(function* () {
        const block = yield* blockA(h)
        const failure = yield* Effect.flip(h.engine.create(block, SHARED, 'busy'))
        expect(failure.message).toContain('a block itself')
        expect(h.world.blocksOn(SHARED)).toEqual([])
      }),
    ),
  )
})

describe('fixes from the review', () => {
  it.effect(
    'deletes the block of an event the user deleted in MyCal, though the read says only "not there"',
    run((h) =>
      Effect.gen(function* () {
        const block = yield* blockA(h)
        h.world.absentUnknown = true
        h.world.remove({ sourceId: WORK, id: 'a' })
        yield* TestClock.adjust(7 * HOUR)
        yield* h.settle
        expect(h.world.event(block)).toBeDefined()
        yield* h.engine.originalChanged({ sourceId: WORK, id: 'a' }, 'deleted', { uid: 'a@example.com' })
        yield* h.settle
        expect(h.world.event(block)).toBeUndefined()
      }),
    ),
  )

  it.effect(
    'does not take the user’s delete of one event for the cancel of another at the same ID',
    run((h) =>
      Effect.gen(function* () {
        const block = yield* blockA(h)
        // The ID holds another event now; the user deletes that one in MyCal.
        h.world.absentUnknown = true
        h.world.change({ sourceId: WORK, id: 'a' }, { uid: 'someone-else@example.com' })
        yield* TestClock.adjust(7 * HOUR)
        yield* h.settle
        h.world.remove({ sourceId: WORK, id: 'a' })
        yield* h.engine.originalChanged({ sourceId: WORK, id: 'a' }, 'deleted', { uid: 'someone-else@example.com' })
        yield* h.settle
        expect(h.world.event(block)).toBeDefined()
        expect(h.world.writes).toEqual([])
      }),
    ),
  )

  it.effect(
    'deletes the blocks of every occurrence when the user deletes the whole series in MyCal',
    run((h) =>
      Effect.gen(function* () {
        h.world.absentUnknown = true
        h.world.add(WORK, 'weekly/1', {
          fields: meeting('Weekly'),
          uid: 'weekly@example.com',
          slot: at(10),
          series: 'weekly',
        })
        h.world.add(WORK, 'weekly/2', {
          fields: meeting('Weekly', 12),
          uid: 'weekly@example.com',
          slot: at(12),
          series: 'weekly',
        })
        yield* blockOn(h, 'weekly/1', HOME)
        yield* blockOn(h, 'weekly/2', HOME)
        h.world.remove({ sourceId: WORK, id: 'weekly/1' })
        h.world.remove({ sourceId: WORK, id: 'weekly/2' })
        yield* h.engine.originalChanged({ sourceId: WORK, id: 'weekly/1' }, 'deleted', {
          scope: 'all',
          uid: 'weekly@example.com',
        })
        yield* h.settle
        expect(h.world.blocksOn(HOME)).toEqual([])
      }),
    ),
  )

  it.effect(
    'follows again a block that was deleted and then restored with its tag',
    run((h) =>
      Effect.gen(function* () {
        const block = yield* blockA(h)
        const restored = h.world.event(block)
        yield* h.settle
        h.world.remove(block)
        yield* TestClock.adjust(7 * HOUR)
        yield* h.settle
        if (restored) h.world.cals.get(HOME)?.set(block.id, restored)
        h.world.change({ sourceId: WORK, id: 'a' }, { fields: meeting('A', 15) })
        yield* h.settle
        yield* h.settle
        expect(h.world.event(block)?.fields).toEqual(busyAt(15))
      }),
    ),
  )

  it.effect(
    'after a "no" to a whole series, deletes only the blocks of the occurrences that are declined',
    run((h) =>
      Effect.gen(function* () {
        const weekly = { uid: 'weekly@example.com', series: 'weekly' }
        h.world.add(WORK, 'weekly/1', { fields: meeting('Weekly'), ...weekly, slot: at(10) })
        h.world.add(WORK, 'weekly/2', { fields: meeting('Weekly', 12), ...weekly, slot: at(12) })
        const declined = yield* blockOn(h, 'weekly/1', HOME)
        const accepted = yield* blockOn(h, 'weekly/2', HOME)
        // The second occurrence has its own answer, which the series' "no" leaves alone.
        h.world.change({ sourceId: WORK, id: 'weekly/1' }, { declined: true })
        yield* h.engine.originalChanged({ sourceId: WORK, id: 'weekly/1' }, 'changed', { scope: 'all', ...weekly })
        yield* h.settle
        expect(h.world.event(declined)).toBeUndefined()
        expect(h.world.event(accepted)).toBeDefined()
      }),
    ),
  )

  it.effect(
    'never deletes a block the user chose to keep, though its tag could not be taken off',
    run((h) =>
      Effect.gen(function* () {
        // Three of three: held by the quarter rule, and one alone would not be.
        const [first] = yield* cancelMany(h, 3)
        yield* h.settle
        const asked = yield* h.engine.held
        expect(asked.count).toBe(3)
        // The untag of one does not land: someone gives it a guest at that moment.
        h.world.refusing.add(first?.id ?? '')
        h.world.guestAfterWrite = first?.id ?? ''
        yield* h.engine.answerHold('keep', asked.batch)
        expect((yield* h.engine.held).count).toBe(0)
        // Later the guest is gone: a tagged block of a cancelled event, alone, under every limit.
        h.world.refusing.clear()
        h.world.guestAfterWrite = ''
        h.world.change(first ?? { sourceId: '', id: '' }, { guests: false })
        yield* TestClock.adjust(7 * HOUR)
        yield* h.settle
        h.restart()
        yield* TestClock.adjust(7 * HOUR)
        yield* h.settle
        expect(h.world.event(first ?? { sourceId: '', id: '' })?.tag).toBeDefined()
        expect(h.world.writes.filter((line) => line.startsWith('delete'))).toEqual([])
        // Nor when the user later deletes that event in MyCal: keeping the block was their answer.
        yield* h.engine.originalChanged({ sourceId: WORK, id: 'm0' }, 'deleted', { uid: 'm0@example.com' })
        expect(h.world.event(first ?? { sourceId: '', id: '' })).toBeDefined()
      }),
    ),
  )

  it.effect(
    'drops the question about blocks that went with the user’s own delete',
    run((h) =>
      Effect.gen(function* () {
        yield* cancelMany(h, 3)
        yield* h.settle
        expect((yield* h.engine.held).count).toBe(3)
        for (const id of ['m0', 'm1', 'm2']) {
          yield* h.engine.originalChanged({ sourceId: WORK, id }, 'deleted', { uid: `${id}@example.com` })
        }
        expect(h.world.blocksOn(HOME)).toEqual([])
        expect((yield* h.engine.held).count).toBe(0)
        expect(h.held.at(-1)?.count).toBe(0)
      }),
    ),
  )

  it.effect(
    'does not apply an old answer to the same blocks held again for other originals',
    run((h) =>
      Effect.gen(function* () {
        const blocks = yield* cancelMany(h, 3)
        yield* h.settle
        const asked = yield* h.engine.held
        expect(asked.count).toBe(3)
        // The same three blocks, now bound to three other cancelled events.
        for (const [i, block] of blocks.entries()) {
          h.world.add(WORK, `g${i}`, { fields: meeting(`G${i}`), cancelled: true })
          const tag = tagOf(
            {
              sourceId: WORK,
              id: `g${i}`,
              uidh: hashOf('uid', `g${i}@example.com`),
              slot: '',
              series: '',
              mode: 'busy',
            },
            '"1"',
          )
          h.world.change(block, { tag: storedTag(tag) })
        }
        yield* h.settle
        expect((yield* h.engine.held).count).toBe(3)
        yield* h.engine.answerHold('delete', asked.batch)
        expect(h.world.writes.filter((line) => line.startsWith('delete'))).toEqual([])
      }),
    ),
  )

  it.effect(
    'does not remove a block that belongs to another event than the one the window showed',
    run((h) =>
      Effect.gen(function* () {
        const block = yield* blockA(h)
        const failure = yield* Effect.flip(h.engine.remove(block, { sourceId: WORK, id: 'b' }))
        expect(failure.message).toContain('another event')
        const sameIdOtherEvent = { sourceId: WORK, id: 'a', uidh: hashOf('uid', 'someone-else@example.com') }
        expect((yield* Effect.flip(h.engine.remove(block, sameIdOtherEvent))).message).toContain('another event')
        expect(h.world.event(block)).toBeDefined()
      }),
    ),
  )

  it.effect(
    'follows a block whose tag was broken when first seen, once it is valid',
    run((h) =>
      Effect.gen(function* () {
        const block = yield* blockA(h)
        const valid = h.world.event(block)?.tag
        h.world.change(block, { tag: { ...valid, v: '9' } })
        yield* h.restart().pass
        yield* h.store.blocks.seen.drop(block)
        yield* h.settle
        h.world.change(block, { tag: valid })
        h.world.change({ sourceId: WORK, id: 'a' }, { fields: meeting('A', 15) })
        yield* h.settle
        expect(h.world.event(block)?.fields).toEqual(busyAt(15))
      }),
    ),
  )

  it.effect(
    'checks healthy blocks behind many whose originals wait in the queue, and keeps the user’s delete exempt',
    run((h) =>
      Effect.gen(function* () {
        for (let i = 0; i < 25; i += 1) {
          h.world.add(WORK, `q${i}`, { fields: meeting(`Q${i}`) })
          yield* blockOn(h, `q${i}`, SHARED)
          h.world.queued.add(keyText({ sourceId: WORK, id: `q${i}` }))
          h.world.change({ sourceId: WORK, id: `q${i}` }, { fields: meeting(`Q${i}`, 15) })
        }
        const healthy = yield* blockA(h)
        h.world.change({ sourceId: WORK, id: 'a' }, { fields: meeting('A', 16) })
        yield* h.settle
        expect(h.world.event(healthy)?.fields).toEqual(busyAt(16))

        h.world.queued.clear()
        for (let i = 0; i < 25; i += 1) {
          h.world.change({ sourceId: WORK, id: `q${i}` }, { cancelled: true })
          yield* h.engine.originalChanged({ sourceId: WORK, id: `q${i}` }, 'deleted', { uid: `q${i}@example.com` })
        }
        yield* h.settle
        expect(h.world.blocksOn(SHARED)).toEqual([])
        expect(h.held).toEqual([])
      }),
    ),
  )
})

describe('a move made in MyCal', () => {
  it.effect(
    'moves the blocks with the event, only when the event at the new place is the same one',
    run((h) =>
      Effect.gen(function* () {
        const block = yield* blockA(h)
        const moved = h.world.event({ sourceId: WORK, id: 'a' })
        if (moved) h.world.cals.get(SHARED)?.set('a', { ...moved, uid: 'someone-else@example.com' })
        yield* h.engine.move({ sourceId: WORK, id: 'a' }, { sourceId: SHARED, id: 'a' }, Effect.void)
        expect(h.world.writes).toEqual([])

        yield* h.engine.move(
          { sourceId: WORK, id: 'a' },
          { sourceId: SHARED, id: 'a' },
          Effect.sync(() => {
            if (moved) h.world.cals.get(SHARED)?.set('a', moved)
            h.world.remove({ sourceId: WORK, id: 'a' })
          }),
        )
        expect(h.world.event(block)?.tag?.cal).toBe(hashOf('cal', SHARED))
        h.world.writes.length = 0
        yield* h.settle
        expect(h.world.writes).toEqual([])
      }),
    ),
  )
})

describe('the links of blocks.json', () => {
  it.effect(
    'tags each block once, and leaves links of this Mac, and those it cannot identify, as they are',
    run((h) =>
      Effect.gen(function* () {
        const { links } = h
        h.world.add(WORK, 'lunch', { fields: meeting('Lunch') })
        h.world.add(HOME, 'old-block', { fields: busyAt(10) })
        // A series occurrence whose UID the read does not give.
        h.world.add(WORK, 'weekly_1', { fields: meeting('Weekly', 12), uid: undefined, slot: at(12), series: 'weekly' })
        h.world.add(HOME, 'old-weekly', { fields: busyAt(12) })
        yield* links.add({
          source: { sourceId: WORK, id: 'lunch' },
          target: { sourceId: HOME, id: 'old-block' },
          mode: 'busy',
        })
        yield* links.add({
          source: { sourceId: WORK, id: 'weekly_1' },
          target: { sourceId: HOME, id: 'old-weekly' },
          mode: 'busy',
        })
        const onMac = {
          source: { sourceId: 'mac:cal', id: 'x' },
          target: { sourceId: HOME, id: 'y' },
          mode: 'busy' as const,
        }
        yield* links.add(onMac)

        // The first try's answer is lost and MyCal stops before it reads back: the next start finishes it.
        h.world.offline.add(WORK)
        yield* h.engine.pass
        expect(h.world.writes).toEqual([])
        h.world.offline.delete(WORK)
        yield* h.engine.pass
        yield* h.restart().pass
        expect((yield* links.list()).map(({ target }) => target.id)).toEqual(['old-weekly', 'y'])
        expect(h.world.event({ sourceId: HOME, id: 'old-weekly' })?.tag).toBeUndefined()

        h.world.writes.length = 0
        h.world.change({ sourceId: WORK, id: 'lunch' }, { fields: meeting('Lunch', 15) })
        h.world.change({ sourceId: WORK, id: 'weekly_1' }, { cancelled: true })
        yield* TestClock.adjust(7 * HOUR)
        yield* h.settle
        expect(h.world.writes).toEqual(['update old-block'])
      }),
    ),
  )
})

describe('removing an account', () => {
  it.effect(
    'deletes only the blocks made from its events',
    run((h) =>
      Effect.gen(function* () {
        h.world.add(WORK, 'a', { fields: meeting('A') })
        const fromIt = yield* blockOn(h, 'a', HOME)
        // A block on the account, made from an iCloud event: not the account's to delete.
        h.world.add(HOME, 'b', { fields: meeting('B', 12) })
        const tag = tagOf(
          { sourceId: HOME, id: 'b', uidh: hashOf('uid', 'b@example.com'), slot: '', series: '', mode: 'busy' },
          '"1"',
        )
        h.world.add(WORK, 'on-it', { fields: busyAt(12), tag: storedTag(tag) })
        yield* h.settle
        const asked = yield* h.engine.blocksFrom('google:me@example.com')
        expect(asked.count).toBe(1)
        expect(yield* h.engine.removeAccount('google:me@example.com', asked.batch, Effect.void)).toBe(0)
        expect(h.world.writes).toEqual([`delete ${fromIt.id}`])
      }),
    ),
  )
})
