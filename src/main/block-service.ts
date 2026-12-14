import { Effect } from 'effect'

import { blockFields } from '../shared/block-fields'
import type { StoreFailed } from '../shared/errors'
import type {
  BlockMode,
  CalendarEvent,
  EditScope,
  EventChange,
  EventFields,
  EventIntent,
  EventKey,
} from '../shared/types'
import type { AccountFailure } from './accounts/service'
import type { BlockLink, LinkStore } from './blocks'
import { isOldLink } from './engine/migrate'
import type { HelperError } from './macos/eventkit'
import { errorMessage, settleEach } from './settle'

/** What a calendar fails with, wherever it lives: in an account, or on this Mac. */
export type SourceFailure = AccountFailure | HelperError

/**
 * Writes to one source, whichever app or account it lives in. Its errors are whatever that source fails
 * with, so they reach the user as they are.
 */
export interface Writer {
  create: (sourceId: string, fields: EventFields) => Effect.Effect<CalendarEvent, SourceFailure>
  /** Returns the event's ID after the change. */
  update: (change: EventChange) => Effect.Effect<string, SourceFailure>
  /** Moves an event to another calendar of the same account or Mac; returns its ID there. */
  move: (event: EventIntent, start: string, targetSourceId: string) => Effect.Effect<string, SourceFailure>
  delete: (sourceId: string, id: string, start: string, scope: EditScope) => Effect.Effect<void, SourceFailure>
}

export interface BlockService {
  create: (
    source: EventKey,
    fields: EventFields,
    targetSourceId: string,
    mode: BlockMode,
  ) => Effect.Effect<void, SourceFailure>
  /**
   * Moves the original's blocks along after it changed. Only blocks of the edited
   * occurrence follow; for a whole-series change, other occurrences' blocks catch up
   * with automatic sync. Failures come back as warnings, since the original already changed.
   */
  follow: (change: EventChange) => Effect.Effect<string[], StoreFailed>
  /** Deletes the original's blocks, then forgets every link that involves the event, but those to blocks still there. */
  forget: (event: EventKey, start: string) => Effect.Effect<string[], StoreFailed>
  remove: (block: EventKey, start: string) => Effect.Effect<void, SourceFailure>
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

    follow: Effect.fn('blocks.follow')(function* (change) {
      // Each block lives on its own calendar, so they can move in parallel.
      const outcomes = yield* settleEach(yield* linksOf(change), (link) =>
        writerFor(link.target.sourceId).update({
          ...link.target,
          previous: blockFields(change.previous, link.mode),
          fields: blockFields(change.fields, link.mode),
          scope: 'this',
        }),
      )

      const warnings: string[] = []
      const renames: { from: EventKey; to: EventKey }[] = []
      for (const outcome of outcomes) {
        const { target } = outcome.item
        if (!outcome.ok) {
          warnings.push(`A block on another calendar could not follow: ${errorMessage(outcome.error)}`)
          continue
        }
        if (outcome.value !== target.id) renames.push({ from: target, to: { ...target, id: outcome.value } })
      }
      yield* links.renameTargets(renames)
      return warnings
    }),

    forget: Effect.fn('blocks.forget')(function* (event, start) {
      const outcomes = yield* settleEach(yield* linksOf(event), ({ target }) =>
        writerFor(target.sourceId).delete(target.sourceId, target.id, start, 'this'),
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

    remove: (block, start) =>
      writerFor(block.sourceId)
        .delete(block.sourceId, block.id, start, 'this')
        .pipe(Effect.andThen(links.removeEvent(block))),
  }
}
