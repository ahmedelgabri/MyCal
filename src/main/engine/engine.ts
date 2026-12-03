import { createHash, randomUUID } from 'node:crypto'

import { Effect, Semaphore } from 'effect'

import { BlockFailed, type StoreFailed } from '../../shared/errors'
import type { BlockMode, BlockStop, CalendarEvent, EditScope, EventKey } from '../../shared/types'
import { blockFields, type BlockLink, type LinkStore } from '../blocks'
import type { ProblemLog } from '../debug-info'
import type { EventStore } from '../store/event-store'
import { decide, type Action } from './decide'
import { DAY_MS, holds } from './guard'
import type { BlockIO, WriteAnswer } from './io'
import { migrateLinks } from './migrate'
import { classifyBlock, classifyOriginal, type BlockRead, type OriginalRead } from './reads'
import type { BlockStore, Followed, Gone, Seen } from './store'
import { bindsTo, hashOf, resolveCal, sameTagBinding, tagOf, type BlockTag, type Binding } from './tag'

/** How many reads one pass may make: one that needs more goes on at the next pass, with the blocks it left. */
const BUDGET = 40
/** How old an original's read may be when its block is deleted. */
const FRESH_MS = 30_000
/** How often a block is checked when nothing MyCal holds says it changed. */
const CHECK_MS = 6 * 60 * 60 * 1000
const BACKOFF_MS = 60_000
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000
/** A block that failed this many times in a row shows in the sync line. */
const FAILING = 3

export const keyText = ({ sourceId, id }: EventKey): string => `${sourceId}\n${id}`
const keyOf = (text: string): EventKey => {
  const cut = text.indexOf('\n')
  return { sourceId: text.slice(0, cut), id: text.slice(cut + 1) }
}

/**
 * A set of blocks the user is asked about, and a fingerprint of it. The user's answer carries the
 * fingerprint, so it applies to the blocks the question named and to no others.
 */
export interface Asked {
  count: number
  batch: string
}

/** The fingerprint names each block, what it is bound to and why it is asked about, but not its version. */
const askedOf = (rows: { key: EventKey; tag: BlockTag; reason?: string }[]): Asked => ({
  count: rows.length,
  batch: createHash('sha256')
    .update(
      JSON.stringify(
        rows
          .map(({ key, tag: { cal, id, uidh, slot, series, mode }, reason }) =>
            [keyText(key), cal, id, uidh, slot, series, mode, reason ?? ''].join('\n'),
          )
          .toSorted((a, b) => a.localeCompare(b)),
      ),
    )
    .digest('hex')
    .slice(0, 32),
})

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
  now?: () => number
}

export interface BlockEngine {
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
  /**
   * Moves an original to another calendar with `send`, while no check runs. Once the account confirms it,
   * its blocks follow it there, each only while it is still bound to the old place and the event there is the same
   * one (same UID). One that cannot follow now reads the old place as gone at its next check.
   */
  move: <E>(from: EventKey, to: EventKey, send: Effect.Effect<unknown, E>) => Effect.Effect<void, E | StoreFailed>
  /** "Block on…": makes the block from a fresh read of the original. */
  create: (source: EventKey, targetSourceId: string, mode: BlockMode) => Effect.Effect<void, BlockFailed | StoreFailed>
  /**
   * "Remove block" for a tagged block: deletes it only while it is still a block, and, with `of`, only
   * while it is still a block of that original, as the window showed it.
   */
  remove: (block: EventKey, of?: EventKey & { uidh?: string }) => Effect.Effect<void, BlockFailed | StoreFailed>
  /** "Remove block" for a block of an old link that was never tagged: deletes it only while it has no tag. */
  removeUntagged: (block: EventKey) => Effect.Effect<void, BlockFailed | StoreFailed>
  held: Effect.Effect<Asked, StoreFailed>
  /**
   * The user's answer to "MyCal wants to delete N blocks", for the blocks that question named. Returns how
   * many it could not check, and so left waiting.
   */
  answerHold: (choice: 'delete' | 'keep', batch: string) => Effect.Effect<number, StoreFailed>
  /** The blocks made from an account's events that MyCal knows; there may be more. */
  blocksFrom: (accountId: string) => Effect.Effect<Asked, StoreFailed>
  /**
   * Removes an account with `remove`, while no block is written. With `deleteBlocks`, first deletes the
   * blocks of `blocksFrom` whose fingerprint the user answered, each only while it is still a block of
   * that account. Returns the blocks it could not delete.
   */
  removeAccount: <E>(
    accountId: string,
    deleteBlocks: { batch: string } | null,
    remove: Effect.Effect<void, E>,
  ) => Effect.Effect<number, E | BlockFailed | StoreFailed>
  /** The calendars this Mac knows, to tell which one a tag names. */
  sourceIds: Effect.Effect<ReadonlySet<string>>
  /** A tagged event as a link to its original, by the calendars this Mac knows; for showing it as a block. */
  linkOf: (event: CalendarEvent, sourceIds: ReadonlySet<string>) => BlockLink | undefined
  /** Every block the engine follows as a link to its original, also one outside the dates on screen. */
  known: Effect.Effect<BlockLink[], StoreFailed>
  /** Blocks MyCal does not update now, by `keyText`: see `BlockStop`. */
  stopped: Effect.Effect<ReadonlyMap<string, BlockStop>, StoreFailed>
}

const isFollowed = (seen: Seen | null): seen is Followed =>
  seen?.status === 'managed' || seen?.status === 'unmanaged-now'

/** The original a tag names, among the calendars this Mac knows. */
const originalKey = (tag: BlockTag, sourceIds: ReadonlySet<string>): EventKey | undefined => {
  const sourceId = resolveCal(tag, sourceIds)
  return sourceId === undefined ? undefined : { sourceId, id: tag.id }
}

const bindingText = ({ cal, id, uidh, slot, series, mode }: BlockTag): string =>
  [cal, id, uidh, slot, series, mode].join('\n')

const EMPTY = { title: '', start: '', end: '', allDay: false, busy: true }

/** The tag a stored event carries, when it is a valid one. */
const storedTagOf = (key: EventKey, stored: Record<string, string>): BlockTag | undefined => {
  const read = classifyBlock(key, { kind: 'found', etag: '', stored, ordinary: true, fields: EMPTY })
  return read.kind === 'managed' ? read.tag : undefined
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
  now = Date.now,
}: EngineDeps): BlockEngine {
  const lock = Semaphore.makeUnsafe(1)
  const locked = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> => Semaphore.withPermits(lock, 1, effect)
  /** Blocks of originals the user just changed in MyCal: checked first. */
  const triggered = new Set<string>()
  const settledLinks = new Set<string>()
  /** The version of each block's stored copy when its check began: what "removed" is measured against. */
  const startedAt = new Map<string, string>()

  const readBlock = (key: EventKey): Effect.Effect<BlockRead> =>
    io.readBlock(key).pipe(Effect.map((facts) => classifyBlock(key, facts)))

  const readOriginal = (sourceId: string, tag: BlockTag): Effect.Effect<OriginalRead> =>
    io.readOriginal({ sourceId, id: tag.id }, tag.slot).pipe(Effect.map((facts) => classifyOriginal(tag, facts, now())))

  const sources = io.sourceIds().pipe(Effect.map((ids) => new Set(ids)))

  /** Notes the stored copy's version before a block is read, for `observe`. */
  const began = (key: EventKey): Effect.Effect<void, StoreFailed> =>
    events.cachedEvent(key.sourceId, key.id).pipe(
      Effect.map((event) => {
        startedAt.set(keyText(key), event?.revision ?? '')
      }),
    )

  /** A fingerprint of the stored copies of a block and its original: a change in either makes it due. */
  const printOf = (key: EventKey, original: EventKey | undefined): Effect.Effect<string, StoreFailed> =>
    Effect.all([
      events.cachedEvent(key.sourceId, key.id),
      original === undefined ? Effect.succeed(null) : events.cachedEvent(original.sourceId, original.id),
    ]).pipe(Effect.map((copies) => createHash('sha256').update(JSON.stringify(copies)).digest('hex').slice(0, 32)))

  /** Changes what MyCal knows of a block it follows. A block it does not follow stays as it is. */
  const updateFollowed = (key: EventKey, change: (seen: Followed) => Followed): Effect.Effect<void, StoreFailed> =>
    store.seen
      .get(key)
      .pipe(Effect.flatMap((seen) => (isFollowed(seen) ? store.seen.put(key, change(seen)) : Effect.void)))

  /** A check found the block as it should be, or made it so. `tag` and `etag`: as written, when it wrote. */
  const checked = (
    key: EventKey,
    tag: BlockTag | undefined,
    sourceIds: ReadonlySet<string>,
    etag?: string,
  ): Effect.Effect<void, StoreFailed> =>
    Effect.gen(function* () {
      // A check keeps the fingerprint of the copies it set out from (see `check`), so a change that came in
      // meanwhile is checked again. Outside a check, the copies as they are now.
      const seen = yield* store.seen.get(key)
      const before = isFollowed(seen) ? seen : undefined
      const current = tag ?? before?.tag
      if (current === undefined) return
      const prints = before?.prints ?? (yield* printOf(key, originalKey(current, sourceIds)))
      yield* store.seen.put(key, {
        ...(before ?? { adopted: seen?.adopted, kept: seen?.kept }),
        ...(etag === undefined ? {} : { etag }),
        tag: current,
        status: 'managed',
        checkedAt: now(),
        due: now() + CHECK_MS,
        failures: 0,
        prints,
      })
    })

  /** The user keeps the block for this binding, in whatever state the block is. */
  const keep = (key: EventKey, tag: BlockTag): Effect.Effect<void, StoreFailed> =>
    store.seen
      .get(key)
      .pipe(
        Effect.flatMap((seen) =>
          seen === null
            ? Effect.void
            : store.seen.put(key, { ...seen, kept: [...new Set([...(seen.kept ?? []), bindingText(tag)])] }),
        ),
      )

  /** Asks again later, sooner after one failure than after many. `failed` counts toward the sync line. */
  const later = (key: EventKey, failed: boolean): Effect.Effect<void, StoreFailed> =>
    updateFollowed(key, (seen) => {
      const failures = failed ? seen.failures + 1 : seen.failures
      return {
        ...seen,
        failures,
        checkedAt: now(),
        due: now() + Math.min(BACKOFF_MS * 2 ** failures, MAX_BACKOFF_MS),
      }
    })

  /** Due again at once, from new reads, but behind the blocks not read yet. */
  const dueAgain = (key: EventKey, tag?: BlockTag): Effect.Effect<void, StoreFailed> =>
    updateFollowed(key, (seen) => ({ ...seen, ...(tag === undefined ? {} : { tag }), checkedAt: now(), due: now() }))

  /** `removed` and `detached` keep the version of the stored copy then: a newer one means the block is back. */
  const observe = (key: EventKey, status: 'unmanaged-now' | Gone['status']): Effect.Effect<void, StoreFailed> =>
    Effect.gen(function* () {
      if (status === 'unmanaged-now') {
        return yield* updateFollowed(key, (seen) => ({ ...seen, status, checkedAt: now(), due: now() + CHECK_MS }))
      }
      const revision = startedAt.get(keyText(key)) ?? (yield* events.cachedEvent(key.sourceId, key.id))?.revision ?? ''
      const seen = yield* store.seen.get(key)
      yield* store.seen.put(key, { status, revision, adopted: seen?.adopted, kept: seen?.kept })
    })

  /** What the stored events show that the engine has not seen yet: blocks made on another Mac, and changed tags. */
  const takeInventory = Effect.gen(function* () {
    const stored = yield* store.tagged()
    for (const { key, tag: fields } of stored) {
      const tag = storedTagOf(key, fields)
      const seen = yield* store.seen.get(key)
      const adopted = tag === undefined ? '' : bindingText(tag)
      if (seen === null) {
        if (tag !== undefined) yield* store.seen.put(key, { tag, status: 'managed', adopted, due: now(), failures: 0 })
      } else if (
        tag !== undefined &&
        seen.adopted === undefined &&
        isFollowed(seen) &&
        bindingText(seen.tag) === adopted
      ) {
        // What MyCal wrote itself, now in the stored events: nothing new.
        yield* store.seen.put(key, { ...seen, adopted })
      } else if (tag !== undefined && seen.adopted !== adopted) {
        // A stored tag not seen before: one that became valid, names another original, or is on a block
        // that was gone and is back. It only says where to look: the block is read afresh, and that read
        // decides. The same stored tag again never replaces what a fresh read found since.
        const before = isFollowed(seen) ? seen : { kept: seen.kept, failures: 0 }
        yield* store.seen.put(key, { ...before, tag, adopted, status: 'unmanaged-now', due: now() })
      }
    }
    // A removed or untagged block that left the stored events, or shows there in a new version: its tag
    // counts as new, so one that was restored is read afresh.
    const versions = new Map(stored.map(({ key, revision }) => [keyText(key), revision ?? '']))
    for (const { key, value } of yield* store.seen.all()) {
      if (isFollowed(value)) continue
      const version = versions.get(keyText(key))
      if (version === undefined || (value.revision !== undefined && value.revision !== version)) {
        if (value.adopted !== undefined)
          yield* store.seen.put(key, { ...value, adopted: undefined, revision: undefined })
      } else if (value.revision === undefined) yield* store.seen.put(key, { ...value, revision: version })
    }
  })

  /**
   * The blocks to read, the least recently checked first: due ones, and those whose stored copies changed
   * since the last check. One that keeps failing goes to the back, so it holds back no other.
   */
  const plan = Effect.gen(function* () {
    const sourceIds = yield* sources
    const candidates: { text: string; at: number }[] = []
    for (const { key, value: seen } of yield* store.seen.all()) {
      if (!isFollowed(seen)) continue
      const original = originalKey(seen.tag, sourceIds)
      if (original === undefined) continue
      const due = seen.due <= now()
      const changed = !due && (yield* printOf(key, original)) !== seen.prints
      if (due || changed) candidates.push({ text: keyText(key), at: seen.checkedAt ?? 0 })
    }
    return candidates.toSorted((a, b) => a.at - b.at).map(({ text }) => text)
  })

  const blocksOf = (original: EventKey): Effect.Effect<string[], StoreFailed> =>
    store.seen
      .all()
      .pipe(
        Effect.map((rows) =>
          rows
            .filter(
              ({ value }) =>
                isFollowed(value) && value.tag.cal === hashOf('cal', original.sourceId) && value.tag.id === original.id,
            )
            .map(({ key }) => keyText(key)),
        ),
      )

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
  const stillHeld = (key: EventKey, action: Action): Effect.Effect<boolean, StoreFailed> =>
    Effect.gen(function* () {
      const hold = yield* store.deletes.get(key)
      if (hold?.state !== 'held') return false
      if (action.kind === 'defer' || (action.kind === 'delete' && action.reason === hold.reason)) return true
      yield* store.deletes.drop(key)
      return false
    })

  /** Reads a block and its original and acts on all but a delete, which it returns for the guard. */
  const verify = (
    key: EventKey,
    planned: BlockTag,
    sourceIds: ReadonlySet<string>,
  ): Effect.Effect<Delete | null, StoreFailed> =>
    Effect.gen(function* () {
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
        block.kind === 'managed' && original !== undefined
          ? yield* readOriginal(original.sourceId, block.tag)
          : undefined
      if (originalRead?.kind === 'unknown' && originalRead.transient === true) {
        yield* later(key, false)
        return null
      }
      const action = decide({ tag: planned }, block, originalRead)
      const held = yield* stillHeld(key, action)
      return yield* act(key, action, sourceIds, originalRead?.observedAt ?? now(), held)
    })

  const act = (
    key: EventKey,
    action: Action,
    sourceIds: ReadonlySet<string>,
    observedAt: number,
    held: boolean,
  ): Effect.Effect<Delete | null, StoreFailed> =>
    Effect.gen(function* () {
      if (action.kind === 'delete') {
        const kept = (yield* store.seen.get(key))?.kept?.includes(bindingText(action.tag)) === true
        if (!held && !kept) return { key, tag: action.tag, reason: action.reason, etag: action.etag, observedAt }
        // Held for the user, or kept by the user: not read again until something changes, never deleted.
        yield* checked(key, undefined, sourceIds)
        return null
      }
      if (action.kind === 'none') yield* checked(key, undefined, sourceIds)
      else if (action.kind === 'defer') yield* later(key, true)
      else if (action.kind === 'observe') yield* observe(key, action.status)
      else if (action.kind === 'replan') yield* dueAgain(key, action.tag)
      else {
        const answer = yield* io.write(key, { kind: 'update', fields: action.fields, tag: action.tag }, action.etag)
        yield* settle(key, answer, action.tag, sourceIds)
      }
      return null
    })

  /** What MyCal does after a write's answer, judged as a read is. */
  const settle = (
    key: EventKey,
    answer: WriteAnswer,
    tag: BlockTag | undefined,
    sourceIds: ReadonlySet<string>,
  ): Effect.Effect<void, StoreFailed> =>
    Effect.gen(function* () {
      if (answer.kind === 'done') return yield* checked(key, tag, sourceIds, answer.etag)
      // Changed since the read: planned again from new reads, never sent again with a newer version.
      if (answer.kind === 'conflict') return yield* dueAgain(key)
      if (answer.kind === 'missing' && (yield* readBlock(key)).kind === 'gone') return yield* observe(key, 'removed')
      if (answer.kind === 'refused') problems.add(`Blocks: a block could not be changed: ${answer.reason}`)
      // No answer: read again soon. Again and again, and it shows in the sync line.
      return yield* later(key, true)
    })

  /** Sends one delete. `maybe-sent` is kept until a read shows whether it went. */
  const sendDelete = (found: Delete, exempt: boolean): Effect.Effect<void, StoreFailed> =>
    Effect.gen(function* () {
      const { key, tag, reason, etag } = found
      const row = { tag, reason, at: now(), ...(exempt ? { exempt } : {}) }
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
  const freshDelete = (found: Delete, sourceIds: ReadonlySet<string>): Effect.Effect<Delete | null, StoreFailed> =>
    Effect.gen(function* () {
      if (now() - found.observedAt <= FRESH_MS) return found
      const again = yield* verify(found.key, found.tag, sourceIds)
      return again !== null && again.reason === found.reason && sameTagBinding(again.tag, found.tag) ? again : null
    })

  /** Each delete that may have gone is read back, and confirmed ones older than a day are forgotten. */
  const recover = Effect.gen(function* () {
    for (const { key, value } of yield* store.deletes.all()) {
      if (value.state === 'maybe-sent') {
        yield* began(key)
        const block = yield* readBlock(key)
        if (block.kind === 'gone') {
          yield* store.deletes.put(key, { ...value, state: 'confirmed' })
          yield* observe(key, 'removed')
        } else if (block.kind !== 'unknown') yield* store.deletes.drop(key)
      } else if (value.state === 'confirmed' && now() - value.at > DAY_MS) yield* store.deletes.drop(key)
    }
  })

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
  const guard = (deletes: Delete[], sourceIds: ReadonlySet<string>): Effect.Effect<void, StoreFailed> =>
    Effect.gen(function* () {
      if (deletes.length === 0) return
      // Deletes that wait for the user count too: while one waits, the next joins it.
      const recent = (yield* store.deletes.all()).filter(
        ({ value }) => value.exempt !== true && (value.state === 'held' || now() - value.at < DAY_MS),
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
          yield* store.deletes.put(found.key, { state: 'held', tag: found.tag, reason: found.reason, at: now() })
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
      yield* updateFollowed(key, (before) => ({ ...before, prints, due: now() }))
      const found = yield* verify(key, planned, sourceIds)
      if (found !== null) deletes.push(found)
    }
    yield* guard(deletes, sourceIds)
    startedAt.clear()
  })

  /** The answer to a hold, for the blocks it named: each is read again, and acted on only if nothing changed. */
  const carryOut = (choice: 'delete' | 'keep'): Effect.Effect<void, StoreFailed> =>
    Effect.gen(function* () {
      const sourceIds = yield* sources
      for (const { key, value } of yield* heldRows) {
        yield* began(key)
        if (choice === 'keep') {
          // Kept, whatever happens next: this Mac never proposes to delete this block for this original
          // again. Taking the tag off, so that no other Mac does either, is tried once and may fail.
          yield* keep(key, value.tag)
          yield* store.deletes.drop(key)
          const block = yield* readBlock(key)
          if (block.kind !== 'managed' || !sameTagBinding(block.tag, value.tag)) continue
          yield* io.write(key, { kind: 'untag' }, block.etag)
          const after = yield* io.readBlock(key)
          if (after.kind === 'found' && after.stored === undefined) yield* observe(key, 'detached')
          continue
        }
        const block = yield* readBlock(key)
        // A read that is unknown leaves the block held.
        if (block.kind === 'unknown') continue
        const original = block.kind === 'managed' ? originalKey(block.tag, sourceIds) : undefined
        if (block.kind === 'managed' && original === undefined) continue
        const read =
          block.kind === 'managed' && original !== undefined
            ? yield* readOriginal(original.sourceId, block.tag)
            : undefined
        if (read?.kind === 'unknown') continue
        if (block.kind !== 'managed' || !sameTagBinding(block.tag, value.tag) || read?.kind !== value.reason) {
          // The original came back, or the binding or the reason changed: no write.
          yield* store.deletes.drop(key)
          yield* updateFollowed(key, (seen) => ({ ...seen, due: now() }))
          continue
        }
        yield* sendDelete({ key, tag: block.tag, reason: value.reason, etag: block.etag, observedAt: now() }, false)
      }
      startedAt.clear()
    })

  /** Reads back a block just made: only the exact tag there makes it one of MyCal's. */
  const confirmCreate = (key: EventKey, binding: Binding): Effect.Effect<void, BlockFailed | StoreFailed> =>
    Effect.gen(function* () {
      const back = yield* readBlock(key)
      if (back.kind === 'managed' && bindsTo(back.tag, binding))
        return yield* checked(key, back.tag, yield* sources, back.etag)
      return yield* new BlockFailed({
        message:
          back.kind === 'unknown'
            ? 'MyCal could not confirm the block yet. Check the calendar before you try again.'
            : 'MyCal could not confirm the block. Check the calendar.',
      })
    })

  const deleteIfStill = (key: EventKey, still: (block: BlockRead) => boolean): Effect.Effect<boolean, StoreFailed> =>
    Effect.gen(function* () {
      const block = yield* readBlock(key)
      if (block.kind === 'gone') return true
      if (block.kind === 'unknown' || !still(block)) return false
      const answer = yield* io.write(key, { kind: 'delete' }, block.etag)
      return answer.kind === 'done' || (yield* readBlock(key)).kind === 'gone'
    })

  const accountBlocks = (
    accountId: string,
  ): Effect.Effect<{ key: EventKey; tag: BlockTag; cals: ReadonlySet<string> }[], StoreFailed> =>
    Effect.gen(function* () {
      const ids = [...(yield* sources)].filter((sourceId) => sourceId.startsWith(`${accountId}/`))
      const cals = new Set(ids.map((sourceId) => hashOf('cal', sourceId)))
      return (yield* store.seen.all()).flatMap(({ key, value }) =>
        value.status === 'managed' && cals.has(value.tag.cal) ? [{ key, tag: value.tag, cals }] : [],
      )
    })

  const pass = Effect.gen(function* () {
    yield* migrateLinks({ io, store, links, problems, settled: settledLinks, now })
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
  })

  return {
    pass: locked(pass),

    retry: locked(
      Effect.gen(function* () {
        for (const { key, value } of yield* store.seen.all()) {
          if (isFollowed(value) && value.failures > 0) yield* updateFollowed(key, (seen) => ({ ...seen, due: now() }))
        }
        yield* pass
      }),
    ),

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
            // The user's own delete, which the account confirmed: the block goes with it, now, as
            // part of that act and outside the guard. Only while a fresh read shows it bound to that very
            // event (any occurrence, for a whole series); nothing is kept for later. One that cannot be
            // reached now stays, and so does one the user chose to keep.
            if (value.kept?.includes(bindingText(value.tag)) === true) continue
            const still = (fresh: BlockRead): boolean =>
              fresh.kind === 'managed' &&
              fresh.tag.cal === cal &&
              fresh.tag.uidh === uidh &&
              (scope === 'all' || fresh.tag.id === key.id) &&
              value.kept?.includes(bindingText(fresh.tag)) !== true
            yield* began(block)
            if (!(yield* deleteIfStill(block, still))) {
              triggered.add(keyText(block))
              continue
            }
            yield* observe(block, 'removed')
            // A question about this block is answered by its being gone.
            if ((yield* store.deletes.get(block))?.state === 'held') {
              yield* store.deletes.drop(block)
              onHeld(yield* held)
            }
          }
        }),
      ),

    move: (from, to, send) =>
      locked(
        Effect.gen(function* () {
          yield* send
          const blocks = yield* blocksOf(from)
          if (blocks.length === 0) return
          const sourceIds = yield* sources
          const there = yield* io.readOriginal(to)
          if (there.kind !== 'found' || there.uid === undefined || there.tagged) return
          for (const text of blocks) {
            const key = keyOf(text)
            const block = yield* readBlock(key)
            if (
              block.kind !== 'managed' ||
              block.tag.cal !== hashOf('cal', from.sourceId) ||
              block.tag.id !== from.id ||
              block.tag.uidh !== hashOf('uid', there.uid)
            ) {
              continue
            }
            const { uidh, mode } = block.tag
            const tag = tagOf({ ...to, uidh, slot: there.slot, series: there.series, mode }, there.version)
            const answer = yield* io.write(
              key,
              { kind: 'update', fields: blockFields(there.fields, mode), tag },
              block.etag,
            )
            yield* settle(key, answer, tag, sourceIds)
          }
        }),
      ),

    create: (source, targetSourceId, mode) =>
      locked(
        Effect.gen(function* () {
          if (source.sourceId === targetSourceId) {
            return yield* new BlockFailed({ message: 'A block goes on another calendar than its event.' })
          }
          const facts = yield* io.readOriginal(source)
          if (facts.kind !== 'found' || facts.uid === undefined) {
            return yield* new BlockFailed({ message: 'MyCal could not read the event to block. Try again.' })
          }
          if (facts.tagged) return yield* new BlockFailed({ message: 'This event is a block itself.' })
          const binding: Binding = {
            ...source,
            uidh: hashOf('uid', facts.uid),
            slot: facts.slot,
            series: facts.series,
            mode,
          }
          const uid = randomUUID()
          const answer = yield* io.create(
            targetSourceId,
            uid,
            blockFields(facts.fields, mode),
            tagOf(binding, facts.version),
          )
          if (answer.kind === 'later' || answer.kind === 'refused') {
            return yield* new BlockFailed({ message: `The block was not made: ${answer.reason}` })
          }
          // Never sent again: a lost answer is read back, and a block not there may have been made and deleted.
          yield* confirmCreate({ sourceId: targetSourceId, id: io.blockId(targetSourceId, uid) }, binding)
        }),
      ),

    remove: (key, of) =>
      locked(
        Effect.gen(function* () {
          const block = yield* readBlock(key)
          if (
            block.kind === 'managed' &&
            of !== undefined &&
            (block.tag.cal !== hashOf('cal', of.sourceId) ||
              block.tag.id !== of.id ||
              (of.uidh !== undefined && block.tag.uidh !== of.uidh))
          ) {
            return yield* new BlockFailed({ message: 'This block belongs to another event now. Nothing was deleted.' })
          }
          if (block.kind === 'unknown') {
            return yield* new BlockFailed({ message: 'MyCal could not read the block. Try again.' })
          }
          if (block.kind === 'unmanaged') {
            return yield* new BlockFailed({
              message: `This event is no longer a block (${block.reason}). Delete it as an event if you mean to.`,
            })
          }
          const tag = block.kind === 'managed' ? block.tag : undefined
          const still = (again: BlockRead): boolean =>
            again.kind === 'managed' && tag !== undefined && sameTagBinding(again.tag, tag)
          if (!(yield* deleteIfStill(key, still))) {
            return yield* new BlockFailed({ message: 'The block could not be deleted. Try again.' })
          }
          yield* observe(key, 'removed')
        }),
      ),

    removeUntagged: (key) =>
      locked(
        Effect.gen(function* () {
          const facts = yield* io.readBlock(key)
          if (facts.kind === 'unknown') {
            return yield* new BlockFailed({ message: 'MyCal could not read the block. Try again.' })
          }
          if (facts.kind === 'missing') return
          if (!facts.ordinary || facts.stored !== undefined) {
            return yield* new BlockFailed({
              message: 'This event is no longer that block. Delete it as an event if you mean to.',
            })
          }
          const answer = yield* io.write(key, { kind: 'delete' }, facts.etag)
          if (answer.kind !== 'done' && (yield* io.readBlock(key)).kind !== 'missing') {
            return yield* new BlockFailed({ message: 'The block could not be deleted. Try again.' })
          }
        }),
      ),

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
      ),

    blocksFrom: (accountId) => accountBlocks(accountId).pipe(Effect.map((found) => askedOf(found))),

    removeAccount: (accountId, deleteBlocks, remove) =>
      locked(
        Effect.gen(function* () {
          let left = 0
          if (deleteBlocks !== null) {
            const found = yield* accountBlocks(accountId)
            if (askedOf(found).batch !== deleteBlocks.batch) {
              return yield* new BlockFailed({ message: 'The blocks of this account changed meanwhile. Try again.' })
            }
            for (const { key, cals } of found) {
              // Each block is read again: still a block made from this account's events.
              const gone = yield* deleteIfStill(key, (block) => block.kind === 'managed' && cals.has(block.tag.cal))
              if (gone) yield* observe(key, 'removed')
              else left += 1
            }
          }
          yield* remove
          return left
        }),
      ),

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
