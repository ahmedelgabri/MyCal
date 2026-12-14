import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'

import type { AskedBlocks } from '../../shared/api'
import { blockFields } from '../../shared/block-fields'
import { BlockFailed, type StoreFailed } from '../../shared/errors'
import { accountOf } from '../../shared/sources'
import type { BlockMode, EventKey } from '../../shared/types'
import type { BlockIO } from './io'
import type { BlockRead } from './reads'
import { isFollowed, keyText, type BlockRecord } from './record'
import type { BlockStore } from './store'
import { bindingOf, bindingText, calOf, digest, hashOf, namesEvent, sameTagBinding, tagOf, type BlockTag } from './tag'

/** The fingerprint names each block, what it is bound to and why it is asked about, but not its version. */
export const askedOf = (rows: { key: EventKey; tag: BlockTag; reason?: string }[]): AskedBlocks => ({
  count: rows.length,
  batch: digest(
    JSON.stringify(
      rows
        .map(({ key, tag, reason }) => [keyText(key), bindingText(tag), reason ?? ''].join('\n'))
        .toSorted((a, b) => a.localeCompare(b)),
    ),
  ),
})

/** What the user does to blocks and to their originals in MyCal. Each runs alone, while no check runs. */
export interface BlockActions {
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
  /** The blocks made from an account's events that MyCal knows; there may be more. */
  blocksFrom: (accountId: string) => Effect.Effect<AskedBlocks, StoreFailed>
  /**
   * Removes an account with `remove`, while no block is written. With `batch`, the fingerprint of
   * `blocksFrom` the user answered, first deletes those blocks, each only while it is still a block of
   * that account. Returns the blocks it could not delete.
   */
  removeAccount: <E>(
    accountId: string,
    batch: string | undefined,
    remove: Effect.Effect<void, E>,
  ) => Effect.Effect<number, E | BlockFailed | StoreFailed>
}

interface ActionDeps {
  io: BlockIO
  store: BlockStore
  record: BlockRecord
  locked: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, E>
  onHeldChanged: () => Effect.Effect<void, StoreFailed>
}

export function makeActions({ io, store, record, locked, onHeldChanged }: ActionDeps): BlockActions {
  const { readBlock, sources, checked, settle, deleteIfStill, takeInventory } = record

  const blocksOf = (original: EventKey): Effect.Effect<EventKey[], StoreFailed> =>
    store.seen
      .all()
      .pipe(
        Effect.map((rows) =>
          rows.filter(({ value }) => isFollowed(value) && namesEvent(value.tag, original)).map(({ key }) => key),
        ),
      )

  /** Reads back a block just made: only the exact tag there makes it one of MyCal's. */
  const confirmCreate = Effect.fn('actions.confirmCreate')(function* (
    key: EventKey,
    tag: BlockTag,
  ): Effect.fn.Return<void, BlockFailed | StoreFailed> {
    const back = yield* readBlock(key)
    if (back.kind === 'managed' && sameTagBinding(back.tag, tag))
      return yield* checked(key, back.tag, yield* sources, back.etag)
    return yield* new BlockFailed({
      message:
        back.kind === 'unknown'
          ? 'MyCal could not confirm the block yet. Check the calendar before you try again.'
          : 'MyCal could not confirm the block. Check the calendar.',
    })
  })

  const accountBlocks = Effect.fn('actions.accountBlocks')(function* (
    accountId: string,
  ): Effect.fn.Return<{ blocks: { key: EventKey; tag: BlockTag }[]; cals: ReadonlySet<string> }, StoreFailed> {
    const ids = [...(yield* sources)].filter((sourceId) => accountOf(sourceId) === accountId)
    const cals = new Set(ids.map(calOf))
    const blocks = (yield* store.seen.all()).flatMap(({ key, value }) =>
      value.status === 'managed' && cals.has(value.tag.cal) ? [{ key, tag: value.tag }] : [],
    )
    return { blocks, cals }
  })

  /** Deletes the blocks the user was asked about, and returns how many it could not delete. */
  const deleteAccountBlocks = Effect.fn('actions.deleteAccountBlocks')(function* (
    accountId: string,
    batch: string,
  ): Effect.fn.Return<number, BlockFailed | StoreFailed> {
    const { blocks, cals } = yield* accountBlocks(accountId)
    if (askedOf(blocks).batch !== batch) {
      return yield* new BlockFailed({ message: 'The blocks of this account changed meanwhile. Try again.' })
    }
    let left = 0
    for (const { key } of blocks) {
      // Each block is read again: still a block made from this account's events.
      const gone = yield* deleteIfStill(key, (block) => block.kind === 'managed' && cals.has(block.tag.cal))
      if (!gone) left += 1
    }
    return left
  })

  return {
    move: (from, to, send) =>
      locked(
        Effect.gen(function* () {
          yield* send
          yield* takeInventory
          const blocks = yield* blocksOf(from)
          if (blocks.length === 0) return
          const sourceIds = yield* sources
          const there = yield* io.readOriginal(to)
          if (there.kind !== 'found' || there.uid === undefined || there.tagged) return
          const { uid } = there
          const uidh = hashOf('uid', uid)
          let droppedHold = false
          for (const key of blocks) {
            const block = yield* readBlock(key)
            if (block.kind !== 'managed' || !namesEvent(block.tag, from) || block.tag.uidh !== uidh) continue
            const hadHold = (yield* store.deletes.get(key))?.state === 'held'
            // Moving an original onto the calendar that holds its block makes the block redundant.
            if (key.sourceId === to.sourceId) {
              const gone = yield* deleteIfStill(
                key,
                (fresh) => fresh.kind === 'managed' && namesEvent(fresh.tag, from) && fresh.tag.uidh === uidh,
              )
              droppedHold = droppedHold || (gone && hadHold)
              continue
            }
            const { mode } = block.tag
            const tag = tagOf(bindingOf(to, uid, there, mode), there.version)
            const answer = yield* io.write(
              key,
              { kind: 'update', fields: blockFields(there.fields, mode), tag },
              block.etag,
            )
            yield* settle(key, answer, tag, sourceIds)
            if (answer.kind === 'done' && hadHold) {
              yield* store.deletes.drop(key)
              droppedHold = true
            }
          }
          if (droppedHold) yield* onHeldChanged()
        }),
      ).pipe(Effect.withSpan('actions.move')),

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
          const tag = tagOf(bindingOf(source, facts.uid, facts, mode), facts.version)
          const uid = randomUUID()
          const answer = yield* io.create(targetSourceId, uid, blockFields(facts.fields, mode), tag)
          if (answer.kind === 'later' || answer.kind === 'refused') {
            return yield* new BlockFailed({ message: `The block was not made: ${answer.reason}` })
          }
          // Never sent again: a lost answer is read back, and a block not there may have been made and deleted.
          yield* confirmCreate({ sourceId: targetSourceId, id: io.blockId(targetSourceId, uid) }, tag)
        }),
      ).pipe(Effect.withSpan('actions.create')),

    remove: (key, of) =>
      locked(
        Effect.gen(function* () {
          const block = yield* readBlock(key)
          if (
            block.kind === 'managed' &&
            of !== undefined &&
            (!namesEvent(block.tag, of) || (of.uidh !== undefined && block.tag.uidh !== of.uidh))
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
          const hadHold = (yield* store.deletes.get(key))?.state === 'held'
          const tag = block.kind === 'managed' ? block.tag : undefined
          const still = (again: BlockRead): boolean =>
            again.kind === 'managed' && tag !== undefined && sameTagBinding(again.tag, tag)
          if (!(yield* deleteIfStill(key, still))) {
            return yield* new BlockFailed({ message: 'The block could not be deleted. Try again.' })
          }
          if (hadHold) yield* onHeldChanged()
        }),
      ).pipe(Effect.withSpan('actions.remove')),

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
      ).pipe(Effect.withSpan('actions.removeUntagged')),

    blocksFrom: (accountId) => accountBlocks(accountId).pipe(Effect.map(({ blocks }) => askedOf(blocks))),

    removeAccount: (accountId, batch, remove) =>
      locked(
        Effect.gen(function* () {
          yield* takeInventory
          const { cals } = yield* accountBlocks(accountId)
          const left = batch === undefined ? 0 : yield* deleteAccountBlocks(accountId, batch)
          // Drop any held deletes whose original calendar belongs to the account being removed.
          let droppedHold = false
          for (const { key, value } of yield* store.deletes.all()) {
            if (value.state === 'held' && (cals.has(value.tag.cal) || accountOf(key.sourceId) === accountId)) {
              yield* store.deletes.drop(key)
              droppedHold = true
            }
          }
          yield* remove
          if (droppedHold) yield* onHeldChanged()
          return left
        }),
      ).pipe(Effect.withSpan('actions.removeAccount')),
  }
}
