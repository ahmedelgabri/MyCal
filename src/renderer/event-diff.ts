import type { CalendarEvent } from '../shared/types'

/** The ID an event has in FullCalendar: unique among everything drawn. */
export const drawnId = (event: Pick<CalendarEvent, 'sourceId' | 'id'>): string => `${event.sourceId}|${event.id}`

/**
 * What to do to the events on screen to get from one list to the next: the IDs to take away and the
 * items to put in. An item holds an event and whatever else decides how it is drawn. A changed item is
 * in both, so it is drawn again; one that is the same in both lists is in neither and stays as it is.
 */
export function eventChanges<T extends { event: CalendarEvent }>(
  before: T[],
  after: T[],
): { remove: string[]; add: T[] } {
  const was = new Map(before.map((item) => [drawnId(item.event), JSON.stringify(item)]))
  const add = after.filter((item) => was.get(drawnId(item.event)) !== JSON.stringify(item))
  const still = new Set(after.map((item) => drawnId(item.event)))
  const changed = new Set(add.map((item) => drawnId(item.event)))
  return { remove: [...was.keys()].filter((id) => !still.has(id) || changed.has(id)), add }
}
