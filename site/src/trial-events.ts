import type { BlockChange } from '../../src/renderer/block-changes'
import { fieldsOf } from '../../src/renderer/editing'
import { blockFields } from '../../src/shared/block-fields'
import type { BlockRef, CalendarEvent, EventFields } from '../../src/shared/types'

/** Store only originals. Moving or removing one also moves or removes every copy. */
export function withBlocks(event: CalendarEvent): CalendarEvent[] {
  const copies = (event.blocks ?? []).map(({ id, sourceId, mode }) => {
    const { title, start, end, allDay, busy, location, description } = blockFields(fieldsOf(event), mode)
    return {
      id,
      sourceId,
      title,
      start,
      end,
      allDay,
      busy,
      location,
      description,
      recurring: false,
      editable: false,
      blockOf: { sourceId: event.sourceId, id: event.id },
    }
  })
  return [event, ...copies]
}

export function changeBlocks(event: CalendarEvent, changes: BlockChange[]): CalendarEvent {
  const blocks = new Map<string, BlockRef>(event.blocks?.map((block) => [block.sourceId, block]))
  for (const { sourceId, to } of changes) {
    if (to === null) blocks.delete(sourceId)
    else blocks.set(sourceId, { id: `block:${event.id}`, sourceId, mode: to })
  }
  return { ...event, blocks: [...blocks.values()] }
}

export function savedEvent(sourceId: string, fields: EventFields, original?: CalendarEvent): CalendarEvent {
  const { title, start, end, allDay, busy, location, description } = fields
  return {
    ...(original ?? { id: crypto.randomUUID(), editable: true, recurring: false }),
    sourceId,
    title,
    start,
    end,
    allDay,
    busy,
    location,
    description,
  }
}
