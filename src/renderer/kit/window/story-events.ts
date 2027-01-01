import { blockFields } from '../../../shared/block-fields'
import type { BlockRef, CalendarEvent, EventFields } from '../../../shared/types'
import type { BlockChange } from '../../block-changes'
import { fieldsOf } from '../../editing'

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

/** New guests and rooms have not replied. Keep existing answers when editing a sample event. */
export function editedEvent(sourceId: string, changed: EventFields, original?: CalendarEvent): CalendarEvent {
  const event = savedEvent(sourceId, changed, original)
  const guests = changed.guests?.map(
    (email) => original?.guests?.find((guest) => guest.email === email) ?? { email, response: 'pending' as const },
  )
  const self = original?.guests?.find((guest) => guest.self === true)
  if (self) guests?.push(self)
  const rooms = changed.rooms?.map(
    (room) => original?.rooms?.find((item) => item.email === room.email) ?? { ...room, response: 'pending' as const },
  )
  const special = changed.special
  return {
    ...event,
    guests: guests ?? event.guests,
    rooms: rooms ?? event.rooms,
    recurring: changed.repeat === undefined ? event.recurring : changed.repeat !== null,
    ...(special?.kind === 'workingLocation'
      ? { workingLocation: special.location.kind, title: special.location.label ?? 'Home' }
      : { kind: special?.kind ?? event.kind }),
  }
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
