import { Clock, Effect, Match } from 'effect'

import type { StoreFailed } from '../../shared/errors'
import type { CalendarEvent, EventKey } from '../../shared/types'
import type { EventStore } from '../store/event-store'
import type { BlockIO, WriteAnswer } from './io'
import { classifyBlock, tagOn, type BlockRead } from './reads'
import type { BlockStore, Followed, Gone, Seen } from './store'
import { bindingText, digest, resolveCal, type BlockTag } from './tag'

/** How often a block is checked when nothing MyCal holds says it changed. */
const CHECK_MS = 6 * 60 * 60 * 1000
const BACKOFF_MS = 60_000
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000

export const keyText = ({ sourceId, id }: EventKey): string => `${sourceId}\n${id}`
export const keyOf = (text: string): EventKey => {
  const cut = text.indexOf('\n')
  return { sourceId: text.slice(0, cut), id: text.slice(cut + 1) }
}

export const isFollowed = (seen: Seen | null): seen is Followed =>
  seen?.status === 'managed' || seen?.status === 'unmanaged-now'

/** Whether the user chose to keep this block for this binding ("Keep them"). */
export const isKept = (seen: Pick<Seen, 'kept'> | null, tag: BlockTag): boolean =>
  seen?.kept?.includes(bindingText(tag)) === true

/** The original a tag names, among the calendars this Mac knows. */
export const originalKey = (tag: BlockTag, sourceIds: ReadonlySet<string>): EventKey | undefined => {
  const sourceId = resolveCal(tag, sourceIds)
  return sourceId === undefined ? undefined : { sourceId, id: tag.id }
}

/** The tag a stored event carries, when it is a valid one. */
export const storedTagOf = (key: EventKey, stored: Record<string, string>): BlockTag | undefined => {
  const found = tagOn(key, stored)
  return 'tag' in found ? found.tag : undefined
}

/** What tells one version of a stored copy from the next: the account's own version of the event. */
const versionOf = (copy: CalendarEvent | null): string =>
  copy === null ? '' : (copy.revision ?? digest(JSON.stringify(copy)))

interface RecordDeps {
  io: BlockIO
  store: BlockStore
  events: Pick<EventStore, 'cachedEvent'>
}

type Change = Effect.Effect<void, StoreFailed>

/**
 * What MyCal knows of each block, and how a read or a write's answer changes it. A block is followed or
 * gone (see `store.ts`); each change here is one way from one state to the next.
 */
export interface BlockRecord {
  readBlock: (key: EventKey) => Effect.Effect<BlockRead>
  sources: Effect.Effect<Set<string>>
  began: (key: EventKey) => Change
  /** Ends a round of checks: the versions `began` noted are dropped. */
  forgetStarts: () => void
  printOf: (key: EventKey, original: EventKey | undefined) => Effect.Effect<string, StoreFailed>
  updateFollowed: (key: EventKey, change: (seen: Followed) => Followed) => Change
  checked: (key: EventKey, tag: BlockTag | undefined, sourceIds: ReadonlySet<string>, etag?: string) => Change
  keep: (key: EventKey, tag: BlockTag) => Change
  later: (key: EventKey, failed: boolean) => Change
  dueAgain: (key: EventKey, tag?: BlockTag) => Change
  observe: (key: EventKey, status: 'unmanaged-now' | Gone['status']) => Change
  settle: (key: EventKey, answer: WriteAnswer, tag: BlockTag | undefined, sourceIds: ReadonlySet<string>) => Change
  takeInventory: Change
  /**
   * Deletes a block while a fresh read of it still passes `still`. True when it is gone: it is noted as
   * removed then, with the version its stored copy had before the read.
   */
  deleteIfStill: (key: EventKey, still: (block: BlockRead) => boolean) => Effect.Effect<boolean, StoreFailed>
}

export function makeRecord({ io, store, events }: RecordDeps): BlockRecord {
  /** The version of each block's stored copy when its check began: what "removed" is measured against. */
  const startedAt = new Map<string, string>()

  const readBlock = (key: EventKey): Effect.Effect<BlockRead> =>
    io.readBlock(key).pipe(Effect.map((facts) => classifyBlock(key, facts)))

  const sources = io.sourceIds().pipe(Effect.map((ids) => new Set(ids)))

  /** Notes the stored copy's version before a block is read, for `observe`. */
  const began = (key: EventKey): Effect.Effect<void, StoreFailed> =>
    storedVersion(key).pipe(
      Effect.map((revision) => {
        startedAt.set(keyText(key), revision)
      }),
    )

  /**
   * A fingerprint of the stored copies of a block and its original: a change in either makes it due. Two
   * parts, the block's and the original's, so that a write MyCal made itself can stand for the block's.
   */
  const printOf = (key: EventKey, original: EventKey | undefined): Effect.Effect<string, StoreFailed> =>
    Effect.all([
      events.cachedEvent(key.sourceId, key.id),
      original === undefined ? Effect.succeed(null) : events.cachedEvent(original.sourceId, original.id),
    ]).pipe(Effect.map(([block, source]) => `${versionOf(block)}\n${versionOf(source)}`))

  /** Changes what MyCal knows of a block it follows. A block it does not follow stays as it is. */
  const updateFollowed = (key: EventKey, change: (seen: Followed) => Followed): Effect.Effect<void, StoreFailed> =>
    store.seen
      .get(key)
      .pipe(Effect.flatMap((seen) => (isFollowed(seen) ? store.seen.put(key, change(seen)) : Effect.void)))

  /** A check found the block as it should be, or made it so. `tag` and `etag`: as written, when it wrote. */
  const checked = Effect.fn('record.checked')(function* (
    key: EventKey,
    tag: BlockTag | undefined,
    sourceIds: ReadonlySet<string>,
    etag?: string,
  ): Effect.fn.Return<void, StoreFailed> {
    // A check keeps the fingerprint of the copies it set out from (see `check`), so a change that came in
    // meanwhile is checked again. Outside a check, the copies as they are now.
    const seen = yield* store.seen.get(key)
    const before = isFollowed(seen) ? seen : undefined
    const current = tag ?? before?.tag
    if (current === undefined) return
    const kept = before?.prints ?? (yield* printOf(key, originalKey(current, sourceIds)))
    // The block as MyCal has just written it is not a change to follow: its new version stands for its copy.
    const prints = etag === undefined ? kept : `${etag}${kept.slice(kept.indexOf('\n'))}`
    const now = yield* Clock.currentTimeMillis
    yield* store.seen.put(key, {
      ...(before ?? { adopted: seen?.adopted, kept: seen?.kept }),
      ...(etag === undefined ? {} : { etag }),
      tag: current,
      status: 'managed',
      checkedAt: now,
      due: now + CHECK_MS,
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
  const later = (key: EventKey, failed: boolean): Change =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) =>
        updateFollowed(key, (seen) => {
          const failures = failed ? seen.failures + 1 : seen.failures
          return {
            ...seen,
            failures,
            checkedAt: now,
            due: now + Math.min(BACKOFF_MS * 2 ** failures, MAX_BACKOFF_MS),
          }
        }),
      ),
    )

  /** Due again at once, from new reads, but behind the blocks not read yet. */
  const dueAgain = (key: EventKey, tag?: BlockTag): Change =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) =>
        updateFollowed(key, (seen) => ({ ...seen, ...(tag === undefined ? {} : { tag }), checkedAt: now, due: now })),
      ),
    )

  const storedVersion = (key: EventKey): Effect.Effect<string, StoreFailed> =>
    events.cachedEvent(key.sourceId, key.id).pipe(Effect.map((event) => event?.revision ?? ''))

  /** The block is gone. `revision`: the version its stored copy had then; a newer one means it is back. */
  const leave = (key: EventKey, status: Gone['status'], revision: string): Change =>
    store.seen
      .get(key)
      .pipe(
        Effect.flatMap((seen) => store.seen.put(key, { status, revision, adopted: seen?.adopted, kept: seen?.kept })),
      )

  const observe = Effect.fn('record.observe')(function* (
    key: EventKey,
    status: 'unmanaged-now' | Gone['status'],
  ): Effect.fn.Return<void, StoreFailed> {
    if (status === 'unmanaged-now') {
      const now = yield* Clock.currentTimeMillis
      return yield* updateFollowed(key, (seen) => ({
        ...seen,
        status,
        checkedAt: now,
        due: now + CHECK_MS,
        failures: 0,
      }))
    }
    yield* leave(key, status, startedAt.get(keyText(key)) ?? (yield* storedVersion(key)))
  })

  /** What a valid tag on a stored event means for the block it is on. */
  const adopt = Effect.fn('record.adopt')(function* (
    key: EventKey,
    tag: BlockTag,
    seen: Seen | null,
  ): Effect.fn.Return<void, StoreFailed> {
    const adopted = bindingText(tag)
    const now = yield* Clock.currentTimeMillis
    if (seen === null) {
      return yield* store.seen.put(key, { tag, status: 'managed', adopted, due: now, failures: 0 })
    }
    // What MyCal wrote itself (including moves and replans), now in the stored events: nothing new.
    if (isFollowed(seen) && bindingText(seen.tag) === adopted) {
      return seen.adopted === adopted ? undefined : yield* store.seen.put(key, { ...seen, adopted })
    }
    if (seen.adopted === adopted) return
    // A stored tag not seen before: one that became valid, names another original, or is on a block
    // that was gone and is back. It only says where to look: the block is read afresh, and that read
    // decides. The same stored tag again never replaces what a fresh read found since.
    const before = isFollowed(seen) ? seen : { kept: seen.kept, failures: 0 }
    yield* store.seen.put(key, { ...before, tag, adopted, status: 'unmanaged-now', due: now })
  })

  /**
   * A removed or untagged block that left the stored events, or shows there in a new version: its tag
   * counts as new, so one that was restored is read afresh.
   */
  const noticeReturn = (key: EventKey, gone: Gone, version: string | undefined): Change => {
    const back = version === undefined || (gone.revision !== undefined && gone.revision !== version)
    if (back) {
      return gone.adopted === undefined
        ? Effect.void
        : store.seen.put(key, { ...gone, adopted: undefined, revision: undefined })
    }
    return gone.revision === undefined ? store.seen.put(key, { ...gone, revision: version }) : Effect.void
  }

  /** What the stored events show that the engine has not seen yet: blocks made on another Mac, and changed tags. */
  const takeInventory = Effect.gen(function* () {
    const stored = yield* store.tagged()
    const seen = new Map((yield* store.seen.all()).map(({ key, value }) => [keyText(key), value]))
    for (const { key, tag: fields } of stored) {
      const tag = storedTagOf(key, fields)
      if (tag !== undefined) yield* adopt(key, tag, seen.get(keyText(key)) ?? null)
    }
    const versions = new Map(stored.map(({ key, revision }) => [keyText(key), revision ?? '']))
    for (const { key, value } of yield* store.seen.all()) {
      if (!isFollowed(value)) yield* noticeReturn(key, value, versions.get(keyText(key)))
    }
  }).pipe(Effect.withSpan('record.takeInventory'))

  /** No answer, or a refusal: read again soon. Again and again, and it shows in the sync line. */
  const failed = (key: EventKey): Change => later(key, true)

  /** What MyCal does after a write's answer, judged as a read is. */
  const settle = (
    key: EventKey,
    answer: WriteAnswer,
    tag: BlockTag | undefined,
    sourceIds: ReadonlySet<string>,
  ): Change =>
    Match.value(answer).pipe(
      Match.discriminatorsExhaustive('kind')({
        done: ({ etag }) => checked(key, tag, sourceIds, etag),
        // Changed since the read: planned again from new reads, never sent again with a newer version.
        conflict: () => dueAgain(key),
        missing: () =>
          readBlock(key).pipe(
            Effect.flatMap((block) => (block.kind === 'gone' ? observe(key, 'removed') : failed(key))),
          ),
        refused: ({ reason }) =>
          Effect.andThen(Effect.logWarning(`Blocks: a block could not be changed: ${reason}`), failed(key)),
        unclear: () => failed(key),
        later: () => failed(key),
      }),
    )

  const deleteIfStill = Effect.fn('record.deleteIfStill')(function* (
    key: EventKey,
    still: (block: BlockRead) => boolean,
  ): Effect.fn.Return<boolean, StoreFailed> {
    // Before the read: a delete takes the stored copy with it.
    const revision = yield* storedVersion(key)
    const block = yield* readBlock(key)
    if (block.kind === 'unknown' || (block.kind !== 'gone' && !still(block))) return false
    const gone =
      block.kind === 'gone' ||
      (yield* io.write(key, { kind: 'delete' }, block.etag)).kind === 'done' ||
      (yield* readBlock(key)).kind === 'gone'
    if (gone) {
      yield* leave(key, 'removed', revision)
      yield* store.deletes.drop(key)
    }
    return gone
  })

  return {
    readBlock,
    sources,
    began,
    forgetStarts: (): void => {
      startedAt.clear()
    },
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
  }
}
