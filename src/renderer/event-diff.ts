import type { CalendarEvent } from '../shared/types'

/** The ID an event has in FullCalendar: unique among everything drawn. */
export const drawnId = (event: Pick<CalendarEvent, 'sourceId' | 'id'>): string => `${event.sourceId}|${event.id}`

/**
 * What to do to the events on screen to get from one list to the next: the IDs to take away and the
 * events to put in. A changed event is in both, so it is drawn again; one that is the same in both lists
 * is in neither and stays as it is on screen.
 */
export function eventChanges(
  before: CalendarEvent[],
  after: CalendarEvent[],
): { remove: string[]; add: CalendarEvent[] } {
  const was = new Map(before.map((event) => [drawnId(event), JSON.stringify(event)]))
  const add = after.filter((event) => was.get(drawnId(event)) !== JSON.stringify(event))
  const still = new Set(after.map((event) => drawnId(event)))
  const changed = new Set(add.map((event) => drawnId(event)))
  return { remove: [...was.keys()].filter((id) => !still.has(id) || changed.has(id)), add }
}
