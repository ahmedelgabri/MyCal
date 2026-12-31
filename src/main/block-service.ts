import { Effect } from 'effect'

import { blockFields } from '../shared/block-fields'
import type { StoreFailed } from '../shared/errors'
import type { BlockMode, CalendarEvent, EditScope, EventFields, EventIntent, EventKey } from '../shared/types'
import type { AccountFailure } from './accounts/service'
import type { BlockLink, LinkStore } from './blocks'
import { isOldLink } from './engine/migrate'
import { errorMessage, settleEach } from './settle'

/**
 * Writes to one source, whichever app or account it lives in. Its errors are whatever that source fails
 * with, so they reach the user as they are.
 */
export interface Writer {
  create: (sourceId: string, fields: EventFields) => Effect.Effect<CalendarEvent, AccountFailure>
  /** Moves an event to another calendar of the same account. */
  move: (event: EventIntent, targetSourceId: string) => Effect.Effect<string, AccountFailure>
  delete: (sourceId: string, id: string, scope: EditScope) => Effect.Effect<void, AccountFailure>
}

export interface BlockService {
  create: (
    source: EventKey,
    fields: EventFields,
    targetSourceId: string,
    mode: BlockMode,
  ) => Effect.Effect<void, AccountFailure>
  /** Deletes the original's blocks, then forgets every link that involves the event, but those to blocks still there. */
  forget: (event: EventKey) => Effect.Effect<string[], StoreFailed>
  remove: (block: EventKey) => Effect.Effect<void, AccountFailure>
}

/**
 * The old code, for the links `isOldLink` keeps: the engine (`engine/`) follows every other block by its
 * tag. Those other links wait in `blocks.json` until the migration tags their blocks.
 */
export function createBlockService(links: LinkStore, writerFor: (sourceId: string) => Writer): BlockService {
  const linksOf = (source: EventKey): Effect.Effect<BlockLink[], StoreFailed> =>
    links.forSource(source).pipe(Effect.map((found) => found.filter(isOldLink)))
  return {
    create: (source, fields, targetSourceId, mode) =>
      writerFor(targetSourceId)
        .create(targetSourceId, blockFields(fields, mode))
        .pipe(
          Effect.flatMap((created) =>
            links.add({ source, target: { sourceId: targetSourceId, id: created.id }, mode }),
          ),
        ),

    forget: Effect.fn('blocks.forget')(function* (event) {
      const outcomes = yield* settleEach(yield* linksOf(event), ({ target }) =>
        writerFor(target.sourceId).delete(target.sourceId, target.id, 'this'),
      )
      // A block that is still there stays linked: it is still shown as a block, and "Remove block" deletes it.
      // So do the links still to be migrated: the migration tags their blocks.
      const waiting = (yield* links.forSource(event)).filter((link) => !isOldLink(link)).map((link) => link.target)
      const left = [...outcomes.filter((outcome) => !outcome.ok).map((outcome) => outcome.item.target), ...waiting]
      yield* links.removeEvent(event, left)
      return outcomes.flatMap((outcome) =>
        outcome.ok ? [] : [`A block on another calendar could not be deleted: ${errorMessage(outcome.error)}`],
      )
    }),

    remove: (block) =>
      writerFor(block.sourceId)
        .delete(block.sourceId, block.id, 'this')
        .pipe(Effect.andThen(links.removeEvent(block))),
  }
}
