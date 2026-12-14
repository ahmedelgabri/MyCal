import { copyKey } from '../shared/event-time'
import { canReplyTo, isICloudSource } from '../shared/sources'
import type { CalendarEvent } from '../shared/types'

export interface Stacked {
  event: CalendarEvent
  /**
   * Set when the same event is on several calendars shown. `id` names the stack, `place` 0 is the top
   * card, the one read and clicked, and `colors` are the calendars' colors from the top card down.
   */
  stack?: { id: string; place: number; colors: string[] }
}

/** The ID an event has in FullCalendar: unique among everything drawn. */
export const drawnId = (event: Pick<CalendarEvent, 'sourceId' | 'id'>): string => `${event.sourceId}|${event.id}`

export const occurrenceKey = (event: CalendarEvent): string => `${drawnId(event)}|${event.start}`

const sameTime = (a: CalendarEvent, b: CalendarEvent): boolean => a.start === b.start && a.end === b.end

interface Options {
  colorOf: (event: CalendarEvent) => string
  /** A calendar's place in the sidebar; the lower, the further up. */
  orderOf: (sourceId: string) => number
}

/**
 * Finds the copies of one event among the events shown and puts them in stacks. Two events are copies
 * when they are at the same time and either have the same iCalendar UID, as each guest's copy of an
 * invitation has, or one is a block MyCal made for the other.
 *
 * Prefer an original, then an iCloud copy that can reply, then an editable copy or sidebar order.
 */
export function stackCopies(events: CalendarEvent[], { colorOf, orderOf }: Options): Stacked[] {
  // Each event starts as its own group; copies are merged into the group of the first one found.
  const groupOf = new Map<CalendarEvent, CalendarEvent[]>(events.map((event) => [event, [event]]))
  const merge = (a: CalendarEvent, b: CalendarEvent): void => {
    const into = groupOf.get(a)
    const from = groupOf.get(b)
    if (!into || !from || into === from) return
    into.push(...from)
    for (const moved of from) groupOf.set(moved, into)
  }
  const byUid = Map.groupBy(
    events.filter((event) => event.uid !== undefined),
    (event) => copyKey(event),
  )
  for (const copies of byUid.values()) {
    // Two occurrences can move to the same time. In that case UID and time cannot identify a copy.
    const [first, ...rest] = copies
    if (!first || new Set(copies.map(({ sourceId }) => sourceId)).size !== copies.length) continue
    for (const other of rest) merge(first, other)
  }
  const byId = new Map(events.map((event) => [drawnId(event), event]))
  for (const event of events) {
    const original = event.blockOf && byId.get(drawnId(event.blockOf))
    // A block that fell behind its original is at another time; the two then show apart.
    if (original && sameTime(original, event)) merge(original, event)
  }

  const rank = (event: CalendarEvent): number[] => [
    event.blockOf ? 1 : 0,
    isICloudSource(event.sourceId) && canReplyTo(event) ? 0 : 1,
    event.editable ? 0 : 1,
    orderOf(event.sourceId),
  ]
  const before = (a: CalendarEvent, b: CalendarEvent): number => {
    const [x, y] = [rank(a), rank(b)]
    return x.map((value, i) => value - (y[i] ?? 0)).find((difference) => difference !== 0) ?? 0
  }
  const sorted = new Map<CalendarEvent[], CalendarEvent[]>()
  return events.map((event) => {
    const group = groupOf.get(event) ?? [event]
    if (group.length === 1) return { event }
    const stack = sorted.get(group) ?? group.toSorted(before)
    sorted.set(group, stack)
    const [top = event] = stack
    return {
      event,
      stack: { id: drawnId(top), place: stack.indexOf(event), colors: stack.map(colorOf) },
    }
  })
}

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
