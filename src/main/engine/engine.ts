import { Clock, Effect, Match, Semaphore } from 'effect'

import type { StoreFailed } from '../../shared/errors'
import type { BlockStop, CalendarEvent, EditScope, EventKey } from '../../shared/types'
import type { BlockLink, LinkStore } from '../blocks'
import type { ProblemLog } from '../debug-info'
import type { EventStore } from '../store/event-store'
import { askedOf, makeActions, type Asked, type BlockActions } from './actions'
import { decide, type Action } from './decide'
import { DAY_MS, holds } from './guard'
import type { BlockIO } from './io'
import { migrateLinks } from './migrate'
import { classifyOriginal, type BlockRead, type OriginalRead } from './reads'
import { bindingText, isFollowed, keyOf, keyText, makeRecord, originalKey, storedTagOf } from './record'
import type { BlockStore, DeleteState } from './store'
import { hashOf, sameTagBinding, type BlockTag } from './tag'

/** How many reads one pass may make: one that needs more goes on at the next pass, with the blocks it left. */
const BUDGET = 40
/** How old an original's read may be when its block is deleted. */
const FRESH_MS = 30_000
/** A block that failed this many times in a row shows in the sync line. */
const FAILING = 3

export interface EngineDeps {
  io: BlockIO
  store: BlockStore
  /** The links of `blocks.json`: each pass tags the blocks of those not tagged yet; see `migrate.ts`. */
  links: LinkStore
  events: Pick<EventStore, 'cachedEvent'>
  /** The originals with a change in the write queue: their blocks wait until it is sent. */
  queued: () => Effect.Effect<ReadonlySet<string>>
  problems: Pick<ProblemLog, 'add'>
  /** The deletes that wait for the user, whenever that changes. */
  onHeld: (held: Asked) => void
  /** How many blocks MyCal could not update for a while, after each pass. */
  onFailing: (count: number) => void
  /** The blocks MyCal shows as not updated changed: the window draws its events again. */
  onStopped: () => void
}

export interface BlockEngine extends BlockActions {
  /** Tags the blocks of links still in `blocks.json`, then checks the blocks that are due or changed. One at a time. */
  pass: Effect.Effect<void, StoreFailed>
  /** A pass the user asked for: the blocks that failed are checked now, not after their wait. */
  retry: Effect.Effect<void, StoreFailed>
  /**
   * The user changed or deleted an original in MyCal, and the account has it. A change, an answer to an
   * invitation among them: its blocks are checked first at the next pass, each from its own read. A
   * delete the account itself confirmed for the event with `uid`: its blocks are deleted now, each only
   * while its tag names that event; `scope` 'all' covers the whole series.
   */
  originalChanged: (
    key: EventKey,
    how: 'changed' | 'deleted',
    of?: { scope?: EditScope; uid?: string },
  ) => Effect.Effect<void, StoreFailed>
  held: Effect.Effect<Asked, StoreFailed>
  /**
   * The user's answer to "MyCal wants to delete N blocks", for the blocks that question named. Returns how
   * many it could not check, and so left waiting.
   */
  answerHold: (choice: 'delete' | 'keep', batch: string) => Effect.Effect<number, StoreFailed>
  /** The calendars this Mac knows, to tell which one a tag names. */
  sourceIds: Effect.Effect<ReadonlySet<string>>
  /** A tagged event as a link to its original, by the calendars this Mac knows; for showing it as a block. */
  linkOf: (event: CalendarEvent, sourceIds: ReadonlySet<string>) => BlockLink | undefined
  /** Every block the engine follows as a link to its original, also one outside the dates on screen. */
  known: Effect.Effect<BlockLink[], StoreFailed>
  /** Blocks MyCal does not update now, by `keyText`: see `BlockStop`. */
  stopped: Effect.Effect<ReadonlyMap<string, BlockStop>, StoreFailed>
}

export function makeBlockEngine({
  io,
  store,
  links,
  events,
  queued,
  problems,
  onHeld,
  onFailing,
  onStopped,
}: EngineDeps): BlockEngine {
  const lock = Semaphore.makeUnsafe(1)
  const locked = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> => Semaphore.withPermits(lock, 1, effect)
  /** Blocks of originals the user just changed in MyCal: checked first. */
  const triggered = new Set<string>()
  const settledLinks = new Set<string>()
  const record = makeRecord({ io, store, events, problems })
  const {
    readBlock,
    sources,
    began,
    printOf,
    updateFollowed,
    checked,
    keep,
    later,
    dueAgain,
    observe,
    settle,
    takeInventory,
    deleteIfStill,
  } = record
  const readOriginal = (sourceId: string, tag: BlockTag): Effect.Effect<OriginalRead> =>
    Effect.zipWith(io.readOriginal({ sourceId, id: tag.id }, tag.slot), Clock.currentTimeMillis, (facts, now) =>
      classifyOriginal(tag, facts, now),
    )

  /** Due at the next check, in its turn. */
  const dueNow = (key: EventKey): Effect.Effect<void, StoreFailed> =>
    Clock.currentTimeMillis.pipe(Effect.flatMap((due) => updateFollowed(key, (seen) => ({ ...seen, due }))))

  /**
   * The blocks to read, the least recently checked first: due ones, and those whose stored copies changed
   * since the last check. One that keeps failing goes to the back, so it holds back no other.
   */
  const plan = Effect.gen(function* () {
    const sourceIds = yield* sources
    const now = yield* Clock.currentTimeMillis
    const candidates: { text: string; at: number }[] = []
    for (const { key, value: seen } of yield* store.seen.all()) {
      if (!isFollowed(seen)) continue
      const original = originalKey(seen.tag, sourceIds)
      if (original === undefined) continue
      const due = seen.due <= now
      const changed = !due && (yield* printOf(key, original)) !== seen.prints
      if (due || changed) candidates.push({ text: keyText(key), at: seen.checkedAt ?? 0 })
    }
    return candidates.toSorted((a, b) => a.at - b.at).map(({ text }) => text)
  }).pipe(Effect.withSpan('engine.plan'))

  interface Delete {
    key: EventKey
    tag: BlockTag
    reason: 'cancelled' | 'declined'
    etag: string
    observedAt: number
  }

  /**
   * Whether a held delete stays held after a new read. The original came back, or the binding or the
   * reason changed: the hold no longer applies. A read that is unknown changes nothing.
   */
  const stillHeld = Effect.fn('engine.stillHeld')(function* (
    key: EventKey,
    action: Action,
  ): Effect.fn.Return<boolean, StoreFailed> {
    const hold = yield* store.deletes.get(key)
    if (hold?.state !== 'held') return false
    if (action.kind === 'defer' || (action.kind === 'delete' && action.reason === hold.reason)) return true
    yield* store.deletes.drop(key)
    return false
  })

  /** Reads a block and its original and acts on all but a delete, which it returns for the guard. */
  const verify = Effect.fn('engine.verify')(function* (
    key: EventKey,
    planned: BlockTag,
    sourceIds: ReadonlySet<string>,
  ): Effect.fn.Return<Delete | null, StoreFailed> {
    const block = yield* readBlock(key)
    if (block.kind === 'unknown' && block.transient === true) {
      yield* later(key, false)
      return null
    }
    const original = block.kind === 'managed' ? originalKey(block.tag, sourceIds) : undefined
    // The user's own change to the original is on its way: the blocks are checked once it is sent.
    if (block.kind === 'managed' && original !== undefined && (yield* queued()).has(keyText(original))) {
      // Noted with the binding just read, so the next check knows it waits, and it takes its turn.
      yield* dueAgain(key, block.tag)
      return null
    }
    const originalRead =
      block.kind === 'managed' && original !== undefined ? yield* readOriginal(original.sourceId, block.tag) : undefined
    if (originalRead?.kind === 'unknown' && originalRead.transient === true) {
      yield* later(key, false)
      return null
    }
    const action = decide({ tag: planned }, block, originalRead)
    const held = yield* stillHeld(key, action)
    return yield* act(key, action, sourceIds, originalRead?.observedAt ?? (yield* Clock.currentTimeMillis), held)
  })

  const act = (
    key: EventKey,
    action: Action,
    sourceIds: ReadonlySet<string>,
    observedAt: number,
    held: boolean,
  ): Effect.Effect<Delete | null, StoreFailed> =>
    Match.value(action).pipe(
      Match.discriminatorsExhaustive('kind')({
        none: () => Effect.as(checked(key, undefined, sourceIds), null),
        defer: () => Effect.as(later(key, true), null),
        observe: ({ status }) => Effect.as(observe(key, status), null),
        replan: ({ tag }) => Effect.as(dueAgain(key, tag), null),
        update: ({ fields, tag, etag }) =>
          io.write(key, { kind: 'update', fields, tag }, etag).pipe(
            Effect.flatMap((answer) => settle(key, answer, tag, sourceIds)),
            Effect.as(null),
          ),
        delete: Effect.fn('engine.delete')(function* ({ tag, reason, etag }) {
          const kept = (yield* store.seen.get(key))?.kept?.includes(bindingText(tag)) === true
          if (!held && !kept) return { key, tag, reason, etag, observedAt }
          // Held for the user, or kept by the user: not read again until something changes, never deleted.
          yield* checked(key, undefined, sourceIds)
          return null
        }),
      }),
    )

  /** Sends one delete. `maybe-sent` is kept until a read shows whether it went. */
  const sendDelete = Effect.fn('engine.sendDelete')(function* (
    found: Delete,
    exempt: boolean,
  ): Effect.fn.Return<void, StoreFailed> {
    const { key, tag, reason, etag } = found
    const row = { tag, reason, at: yield* Clock.currentTimeMillis, ...(exempt ? { exempt } : {}) }
    yield* store.deletes.put(key, { ...row, state: 'maybe-sent' })
    const answer = yield* io.write(key, { kind: 'delete' }, etag)
    const after = answer.kind === 'done' || answer.kind === 'conflict' ? null : yield* readBlock(key)
    if (answer.kind === 'done' || after?.kind === 'gone') {
      yield* store.deletes.put(key, { ...row, state: 'confirmed' })
      return yield* observe(key, 'removed')
    }
    // No answer and no read: it may have gone. It stays counted, and the next pass reads it back.
    if (after?.kind === 'unknown') return
    yield* store.deletes.drop(key)
    if (answer.kind === 'refused') problems.add(`Blocks: a block could not be deleted: ${answer.reason}`)
    yield* later(key, answer.kind !== 'conflict')
  })

  /** A delete whose original was read too long ago is read again, both ends, before it goes. */
  const freshDelete = Effect.fn('engine.freshDelete')(function* (
    found: Delete,
    sourceIds: ReadonlySet<string>,
  ): Effect.fn.Return<Delete | null, StoreFailed> {
    if ((yield* Clock.currentTimeMillis) - found.observedAt <= FRESH_MS) return found
    const again = yield* verify(found.key, found.tag, sourceIds)
    return again !== null && again.reason === found.reason && sameTagBinding(again.tag, found.tag) ? again : null
  })

  /** A delete that may have gone is read back, and a confirmed one older than a day is forgotten. */
  const recoverOne = Effect.fn('engine.recoverOne')(function* (
    key: EventKey,
    value: DeleteState,
  ): Effect.fn.Return<void, StoreFailed> {
    const now = yield* Clock.currentTimeMillis
    if (value.state === 'confirmed' && now - value.at > DAY_MS) return yield* store.deletes.drop(key)
    if (value.state !== 'maybe-sent') return
    yield* began(key)
    const block = yield* readBlock(key)
    if (block.kind === 'unknown') return
    if (block.kind !== 'gone') return yield* store.deletes.drop(key)
    yield* store.deletes.put(key, { ...value, state: 'confirmed' })
    yield* observe(key, 'removed')
  })

  const recover = store.deletes
    .all()
    .pipe(Effect.flatMap(Effect.forEach(({ key, value }) => recoverOne(key, value), { discard: true })))

  const heldRows = store.deletes.all().pipe(Effect.map((rows) => rows.filter(({ value }) => value.state === 'held')))
  const held = heldRows.pipe(
    Effect.map((rows) => askedOf(rows.map(({ key, value }) => ({ key, tag: value.tag, reason: value.reason })))),
  )

  /** Blocks whose checks or writes failed again and again: a refused change, or answers that never came. */
  const failing = store.seen
    .all()
    .pipe(Effect.map((rows) => rows.filter(({ value }) => isFollowed(value) && value.failures >= FAILING).length))

  const stopped = store.seen.all().pipe(
    Effect.map(
      (rows) =>
        new Map(
          rows.flatMap(({ key, value }): [string, BlockStop][] => {
            if (!isFollowed(value)) return []
            if (value.status === 'unmanaged-now') return [[keyText(key), 'changed']]
            return value.failures >= FAILING ? [[keyText(key), 'failing']] : []
          }),
        ),
    ),
  )
  let stoppedShown = ''

  /** The guard: too many deletes in one check, or in a day, wait for the user. */
  const guard = Effect.fn('engine.guard')(function* (
    deletes: Delete[],
    sourceIds: ReadonlySet<string>,
  ): Effect.fn.Return<void, StoreFailed> {
    if (deletes.length === 0) return
    const now = yield* Clock.currentTimeMillis
    // Deletes that wait for the user count too: while one waits, the next joins it.
    const recent = (yield* store.deletes.all()).filter(
      ({ value }) => value.exempt !== true && (value.state === 'held' || now - value.at < DAY_MS),
    )
    const followed = (yield* store.seen.all()).filter(
      ({ value }) => value.status === 'managed' && originalKey(value.tag, sourceIds) !== undefined,
    ).length
    const holding = holds({
      deletes: new Set(deletes.map(({ key }) => keyText(key))),
      recent: new Set(recent.map(({ key }) => keyText(key))),
      followed,
    })
    for (const found of deletes) {
      if (holding) {
        yield* store.deletes.put(found.key, { state: 'held', tag: found.tag, reason: found.reason, at: now })
        continue
      }
      const fresh = yield* freshDelete(found, sourceIds)
      if (fresh !== null) yield* sendDelete(fresh, false)
    }
    if (holding) onHeld(yield* held)
  })

  const check = Effect.gen(function* () {
    const sourceIds = yield* sources
    const busy = yield* queued()
    const candidates = [...new Set([...triggered, ...(yield* plan)])]
    const deletes: Delete[] = []
    let budget = BUDGET
    for (const text of candidates) {
      if (budget <= 0) break
      const key = keyOf(text)
      const hold = yield* store.deletes.get(key)
      const seen = yield* store.seen.get(key)
      const planned = hold?.state === 'held' ? hold.tag : isFollowed(seen) ? seen.tag : undefined
      const original = planned === undefined ? undefined : originalKey(planned, sourceIds)
      // The user's own change to the original is on its way: checked once it is sent, at no cost now.
      if (original !== undefined && busy.has(keyText(original))) continue
      triggered.delete(text)
      if (planned === undefined) continue
      budget -= 2
      // The copies this check sets out from: a change that comes in while it reads is checked again. Due
      // until the check ends, so one cut short by a quit runs again.
      const prints = yield* printOf(key, original)
      yield* began(key)
      const now = yield* Clock.currentTimeMillis
      yield* updateFollowed(key, (before) => ({ ...before, prints, due: now }))
      const found = yield* verify(key, planned, sourceIds)
      if (found !== null) deletes.push(found)
    }
    yield* guard(deletes, sourceIds)
    record.forgetStarts()
  }).pipe(Effect.withSpan('engine.check'))

  /**
   * "Keep them" for one block. Kept, whatever happens next: this Mac never proposes to delete this block
   * for this original again. Taking the tag off, so that no other Mac does either, is tried once and may fail.
   */
  const keepHeld = Effect.fn('engine.keepHeld')(function* (
    key: EventKey,
    tag: BlockTag,
  ): Effect.fn.Return<void, StoreFailed> {
    yield* keep(key, tag)
    yield* store.deletes.drop(key)
    const block = yield* readBlock(key)
    if (block.kind !== 'managed' || !sameTagBinding(block.tag, tag)) return
    yield* io.write(key, { kind: 'untag' }, block.etag)
    const after = yield* io.readBlock(key)
    if (after.kind === 'found' && after.stored === undefined) yield* observe(key, 'detached')
  })

  /** "Delete them" for one block: it is read again, and deleted only if nothing changed. */
  const deleteHeld = Effect.fn('engine.deleteHeld')(function* (
    key: EventKey,
    hold: DeleteState,
    sourceIds: ReadonlySet<string>,
  ): Effect.fn.Return<void, StoreFailed> {
    const block = yield* readBlock(key)
    // A read that is unknown leaves the block held.
    if (block.kind === 'unknown') return
    const original = block.kind === 'managed' ? originalKey(block.tag, sourceIds) : undefined
    if (block.kind === 'managed' && original === undefined) return
    const read =
      block.kind === 'managed' && original !== undefined ? yield* readOriginal(original.sourceId, block.tag) : undefined
    if (read?.kind === 'unknown') return
    if (block.kind !== 'managed' || !sameTagBinding(block.tag, hold.tag) || read?.kind !== hold.reason) {
      // The original came back, or the binding or the reason changed: no write.
      yield* store.deletes.drop(key)
      return yield* dueNow(key)
    }
    const observedAt = yield* Clock.currentTimeMillis
    yield* sendDelete({ key, tag: block.tag, reason: hold.reason, etag: block.etag, observedAt }, false)
  })

  /** The answer to a hold, for the blocks it named. */
  const carryOut = Effect.fn('engine.carryOut')(function* (
    choice: 'delete' | 'keep',
  ): Effect.fn.Return<void, StoreFailed> {
    const sourceIds = yield* sources
    for (const { key, value } of yield* heldRows) {
      yield* began(key)
      yield* choice === 'keep' ? keepHeld(key, value.tag) : deleteHeld(key, value, sourceIds)
    }
    record.forgetStarts()
  })

  /**
   * The user's own delete of an original, which the account confirmed: the block goes with it, now, as
   * part of that act and outside the guard. Only while a fresh read passes `still`; nothing is kept for
   * later. One that cannot be reached now is checked at the next pass.
   */
  const goWithOriginal = Effect.fn('engine.goWithOriginal')(function* (
    block: EventKey,
    still: (fresh: BlockRead) => boolean,
  ): Effect.fn.Return<void, StoreFailed> {
    yield* began(block)
    if (!(yield* deleteIfStill(block, still))) {
      triggered.add(keyText(block))
      return
    }
    yield* observe(block, 'removed')
    // A question about this block is answered by its being gone.
    if ((yield* store.deletes.get(block))?.state !== 'held') return
    yield* store.deletes.drop(block)
    onHeld(yield* held)
  })

  const pass = Effect.gen(function* () {
    yield* migrateLinks({ io, store, links, problems, settled: settledLinks })
    yield* recover
    yield* takeInventory
    yield* check
    onFailing(yield* failing)
    const print = [...(yield* stopped)]
      .map(([key, why]) => `${key} ${why}`)
      .toSorted()
      .join('\n')
    if (print !== stoppedShown) {
      stoppedShown = print
      onStopped()
    }
  }).pipe(Effect.withSpan('engine.pass'))

  return {
    pass: locked(pass),

    retry: locked(
      Effect.gen(function* () {
        for (const { key, value } of yield* store.seen.all()) {
          if (isFollowed(value) && value.failures > 0) yield* dueNow(key)
        }
        yield* pass
      }),
    ).pipe(Effect.withSpan('engine.retry')),

    originalChanged: (key, how, { scope = 'this', uid } = {}) =>
      locked(
        Effect.gen(function* () {
          // Blocks another Mac made show in the stored events before the engine lists them.
          yield* takeInventory
          const cal = hashOf('cal', key.sourceId)
          const uidh = uid === undefined ? undefined : hashOf('uid', uid)
          for (const { key: block, value } of yield* store.seen.all()) {
            if (!isFollowed(value) || value.tag.cal !== cal) continue
            // A whole series shares one UID: the blocks of its other occurrences too.
            const named = value.tag.id === key.id || (scope === 'all' && value.tag.uidh === uidh)
            if (!named) continue
            if (how === 'changed' || uidh === undefined || value.tag.uidh !== uidh) {
              triggered.add(keyText(block))
              continue
            }
            // Bound to that very event (any occurrence, for a whole series), and not one the user chose to keep.
            if (value.kept?.includes(bindingText(value.tag)) === true) continue
            yield* goWithOriginal(
              block,
              (fresh) =>
                fresh.kind === 'managed' &&
                fresh.tag.cal === cal &&
                fresh.tag.uidh === uidh &&
                (scope === 'all' || fresh.tag.id === key.id) &&
                value.kept?.includes(bindingText(fresh.tag)) !== true,
            )
          }
        }),
      ).pipe(Effect.withSpan('engine.originalChanged')),

    ...makeActions({ io, store, record, locked }),

    held,

    answerHold: (choice, batch) =>
      locked(
        Effect.gen(function* () {
          const current = yield* held
          // More deletes were held since the question: it is asked again, for all of them.
          if (current.batch !== batch) {
            onHeld(current)
            return 0
          }
          yield* carryOut(choice)
          // What could not be read stays held. The same question again at once would explain nothing.
          return (yield* held).count
        }),
      ).pipe(Effect.withSpan('engine.answerHold')),

    sourceIds: sources,
    stopped,

    known: Effect.all([store.seen.all(), sources]).pipe(
      Effect.map(([rows, sourceIds]) =>
        rows.flatMap(({ key, value }): BlockLink[] => {
          const source = isFollowed(value) ? originalKey(value.tag, sourceIds) : undefined
          return source === undefined || !isFollowed(value) ? [] : [{ source, target: key, mode: value.tag.mode }]
        }),
      ),
    ),

    linkOf: (event, sourceIds) => {
      if (event.tag === undefined) return
      const tag = storedTagOf(event, event.tag)
      const original = tag === undefined ? undefined : originalKey(tag, sourceIds)
      return tag === undefined || original === undefined
        ? undefined
        : { source: original, target: { sourceId: event.sourceId, id: event.id }, mode: tag.mode }
    },
  }
}
