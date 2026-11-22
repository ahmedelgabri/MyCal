import { Effect } from 'effect'

import type { BlockMode, CalendarEvent, EditScope, EventChange, EventFields, EventKey } from '../shared/types'
import { blockFields, type LinkStore } from './blocks'
import { errorMessage, settle } from './settle'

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

export function createBlockService(links: LinkStore, writerFor: (sourceId: string) => Writer): BlockService {
  return {
    async create(source, fields, targetSourceId, mode) {
      const created = await writerFor(targetSourceId).create(targetSourceId, blockFields(fields, mode))
      await Effect.runPromise(links.add({ source, target: { sourceId: targetSourceId, id: created.id }, mode }))
    },

    async follow(change) {
      // Each block lives on its own calendar, so they can move in parallel.
      const outcomes = await settle(await Effect.runPromise(links.forSource(change)), async (link) =>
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
        if (!outcome.ok) warnings.push(`A block on another calendar could not follow: ${errorMessage(outcome.error)}`)
        else if (outcome.value !== target.id) renames.push({ from: target, to: { ...target, id: outcome.value } })
      }
      await Effect.runPromise(links.renameTargets(renames))
      return warnings
    },

    async forget(event, start) {
      const outcomes = await settle(await Effect.runPromise(links.forSource(event)), async ({ target }) =>
        writerFor(target.sourceId).delete(target.sourceId, target.id, start, 'this'),
      )
      // A block that is still there stays linked: it is still shown as a block, and "Remove block" deletes it.
      const left = outcomes.filter((outcome) => !outcome.ok).map((outcome) => outcome.item.target)
      await Effect.runPromise(links.removeEvent(event, left))
      return outcomes.flatMap((outcome) =>
        outcome.ok ? [] : [`A block on another calendar could not be deleted: ${errorMessage(outcome.error)}`],
      )
    },

    async remove(block, start) {
      await writerFor(block.sourceId).delete(block.sourceId, block.id, start, 'this')
      await Effect.runPromise(links.removeEvent(block))
    },
  }
}
