import { Effect } from 'effect'

import type { BlockMode, CalendarEvent, EditScope, EventChange, EventFields, EventKey } from '../shared/types'
import { blockFields, type LinkStore } from './blocks'
import { errorMessage, settleEach } from './settle'

/** Writes to one source, whichever app or account it lives in. */
export interface Writer {
  create: (sourceId: string, fields: EventFields) => Promise<CalendarEvent>
  /** Returns the event's ID after the change. */
  update: (change: EventChange) => Promise<string>
  /** Moves an event to another calendar of the same account or Mac; returns its ID there. */
  move: (event: EventKey, start: string, targetSourceId: string) => Promise<string>
  delete: (sourceId: string, id: string, start: string, scope: EditScope) => Promise<void>
}

export interface BlockService {
  create: (source: EventKey, fields: EventFields, targetSourceId: string, mode: BlockMode) => Promise<void>
  /**
   * Moves the original's blocks along after it changed. Only blocks of the edited
   * occurrence follow; for a whole-series change, other occurrences' blocks catch up
   * with automatic sync. Failures come back as warnings, since the original already changed.
   */
  follow: (change: EventChange) => Promise<string[]>
  /** Deletes the original's blocks, then forgets every link that involves the event, but those to blocks still there. */
  forget: (event: EventKey, start: string) => Promise<string[]>
  remove: (block: EventKey, start: string) => Promise<void>
}

/** A writer's answer as an effect. Its errors are whatever the writer rejects with, so they stay as they are. */
const written = <A>(write: () => Promise<A>): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: write, catch: (error) => error })

export function createBlockService(links: LinkStore, writerFor: (sourceId: string) => Writer): BlockService {
  return {
    create: async (source, fields, targetSourceId, mode) =>
      Effect.runPromise(
        written(async () => writerFor(targetSourceId).create(targetSourceId, blockFields(fields, mode))).pipe(
          Effect.flatMap((created) =>
            links.add({ source, target: { sourceId: targetSourceId, id: created.id }, mode }),
          ),
        ),
      ),

    follow: async (change) =>
      Effect.runPromise(
        Effect.gen(function* () {
          // Each block lives on its own calendar, so they can move in parallel.
          const outcomes = yield* settleEach(yield* links.forSource(change), (link) =>
            written(async () =>
              writerFor(link.target.sourceId).update({
                ...link.target,
                previous: blockFields(change.previous, link.mode),
                fields: blockFields(change.fields, link.mode),
                scope: 'this',
              }),
            ),
          )

          const warnings: string[] = []
          const renames: { from: EventKey; to: EventKey }[] = []
          for (const outcome of outcomes) {
            const { target } = outcome.item
            if (!outcome.ok)
              warnings.push(`A block on another calendar could not follow: ${errorMessage(outcome.error)}`)
            else if (outcome.value !== target.id) renames.push({ from: target, to: { ...target, id: outcome.value } })
          }
          yield* links.renameTargets(renames)
          return warnings
        }),
      ),

    forget: async (event, start) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const outcomes = yield* settleEach(yield* links.forSource(event), ({ target }) =>
            written(async () => writerFor(target.sourceId).delete(target.sourceId, target.id, start, 'this')),
          )
          // A block that is still there stays linked: it is still shown as a block, and "Remove block" deletes it.
          const left = outcomes.filter((outcome) => !outcome.ok).map((outcome) => outcome.item.target)
          yield* links.removeEvent(event, left)
          return outcomes.flatMap((outcome) =>
            outcome.ok ? [] : [`A block on another calendar could not be deleted: ${errorMessage(outcome.error)}`],
          )
        }),
      ),

    remove: async (block, start) =>
      Effect.runPromise(
        written(async () => writerFor(block.sourceId).delete(block.sourceId, block.id, start, 'this')).pipe(
          Effect.andThen(links.removeEvent(block)),
        ),
      ),
  }
}
