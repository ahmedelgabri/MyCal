import type { BlockMode, CalendarEvent, EditScope, EventChange, EventFields, EventKey } from '../shared/types'
import { blockFields, type createLinkStore } from './blocks'

/** Writes to one source, whichever app or account it lives in. */
export interface Writer {
  create(sourceId: string, fields: EventFields): Promise<CalendarEvent>
  /** Returns the event's ID after the change. */
  update(change: EventChange): Promise<string>
  delete(sourceId: string, id: string, start: string, scope: EditScope): Promise<void>
}

const reason = (err: unknown): string => String((err as Error)?.message ?? err)

export function createBlockService(links: ReturnType<typeof createLinkStore>, writerFor: (sourceId: string) => Writer) {
  return {
    async create(source: EventKey, fields: EventFields, targetSourceId: string, mode: BlockMode): Promise<void> {
      const created = await writerFor(targetSourceId).create(targetSourceId, blockFields(fields, mode))
      await links.add({ source, target: { sourceId: targetSourceId, id: created.id }, mode })
    },

    /**
     * Moves the original's blocks along after it changed. Only blocks of the edited
     * occurrence follow; for a whole-series change, other occurrences' blocks catch up
     * with phase 2 sync. Failures come back as warnings, since the original already changed.
     */
    async follow(change: EventChange): Promise<string[]> {
      const warnings: string[] = []
      for (const link of await links.forSource(change)) {
        try {
          const id = await writerFor(link.target.sourceId).update({
            ...link.target,
            previous: blockFields(change.previous, link.mode),
            fields: blockFields(change.fields, link.mode),
            scope: 'this',
          })
          if (id !== link.target.id) await links.renameTarget(link.target, { ...link.target, id })
        } catch (err) {
          warnings.push(`A block on another calendar could not follow: ${reason(err)}`)
        }
      }
      return warnings
    },

    /** Deletes the original's blocks, then forgets every link that involves the event. */
    async forget(event: EventKey, start: string): Promise<string[]> {
      const warnings: string[] = []
      for (const link of await links.forSource(event)) {
        try {
          await writerFor(link.target.sourceId).delete(link.target.sourceId, link.target.id, start, 'this')
        } catch (err) {
          warnings.push(`A block on another calendar could not be deleted: ${reason(err)}`)
        }
      }
      await links.removeEvent(event)
      return warnings
    },

    async remove(block: EventKey, start: string): Promise<void> {
      await writerFor(block.sourceId).delete(block.sourceId, block.id, start, 'this')
      await links.removeEvent(block)
    },
  }
}
