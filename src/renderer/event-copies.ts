import { copyKey } from '../shared/event-time'
import { canReplyTo, isICloudSource } from '../shared/sources'
import type { BlockRef, CalendarEvent, EventKey, Guest, Room } from '../shared/types'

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

function distinctSources(copies: readonly CalendarEvent[]): boolean {
  if (copies.length === 2) return copies[0]?.sourceId !== copies[1]?.sourceId
  const seen = new Set<string>()
  for (const { sourceId } of copies) {
    if (seen.has(sourceId)) return false
    seen.add(sourceId)
  }
  return true
}

function mergeGroup(groupOf: Map<CalendarEvent, CalendarEvent[]>, a: CalendarEvent, b: CalendarEvent): void {
  const into = groupOf.get(a)
  const from = groupOf.get(b)
  if (into && into === from) return
  if (into && from) {
    into.push(...from)
    for (const moved of from) groupOf.set(moved, into)
    return
  }
  if (into) {
    into.push(b)
    groupOf.set(b, into)
    return
  }
  if (from) {
    from.push(a)
    groupOf.set(a, from)
    return
  }
  const group = [a, b]
  groupOf.set(a, group)
  groupOf.set(b, group)
}

function mergeCopies(groupOf: Map<CalendarEvent, CalendarEvent[]>, copies: readonly CalendarEvent[]): void {
  const first = copies[0]
  if (!first) return
  for (let i = 1; i < copies.length; i += 1) {
    const other = copies[i]
    if (other) mergeGroup(groupOf, first, other)
  }
}

function mergeBlocks(groupOf: Map<CalendarEvent, CalendarEvent[]>, events: readonly CalendarEvent[]): void {
  const byId = new Map(events.map((event) => [drawnId(event), event]))
  for (const event of events) {
    const original = event.blockOf && byId.get(drawnId(event.blockOf))
    // A block that fell behind its original is at another time; the two then show apart.
    if (original && sameTime(original, event)) mergeGroup(groupOf, original, event)
  }
}

/**
 * Finds the copies of one event among the events shown and puts them in stacks. Two events are copies
 * when they are at the same time and either have the same iCalendar UID, as each guest's copy of an
 * invitation has, or one is a block MyCal made for the other.
 *
 * Prefer an original, then an iCloud copy that can reply, then an editable copy or sidebar order.
 */
export function stackCopies(events: CalendarEvent[], { colorOf, orderOf }: Options): Stacked[] {
  if (events.length < 2) return events.map((event) => ({ event }))
  // Groups are allocated lazily only when two events actually merge.
  const groupOf = new Map<CalendarEvent, CalendarEvent[]>()
  const byUid = new Map<string, CalendarEvent[]>()
  let hasBlocks = false
  for (const event of events) {
    if (event.blockOf) hasBlocks = true
    if (event.uid === undefined) continue
    const key = copyKey(event)
    const list = byUid.get(key)
    if (list) list.push(event)
    else byUid.set(key, [event])
  }
  for (const copies of byUid.values()) {
    // Two occurrences can move to the same time. In that case UID and time cannot identify a copy.
    if (copies.length < 2 || !distinctSources(copies)) continue
    mergeCopies(groupOf, copies)
  }
  if (hasBlocks) mergeBlocks(groupOf, events)
  if (groupOf.size === 0) return events.map((event) => ({ event }))

  const before = (a: CalendarEvent, b: CalendarEvent): number =>
    (a.blockOf ? 1 : 0) - (b.blockOf ? 1 : 0) ||
    (isICloudSource(a.sourceId) && canReplyTo(a) ? 0 : 1) - (isICloudSource(b.sourceId) && canReplyTo(b) ? 0 : 1) ||
    (a.editable ? 0 : 1) - (b.editable ? 0 : 1) ||
    orderOf(a.sourceId) - orderOf(b.sourceId)
  const sorted = new Map<CalendarEvent[], { id: string; stack: CalendarEvent[]; colors: string[] }>()
  return events.map((event) => {
    const group = groupOf.get(event)
    if (!group) return { event }
    let info = sorted.get(group)
    if (!info) {
      const stack = group.toSorted(before)
      const [top = event] = stack
      info = { id: drawnId(top), stack, colors: stack.map(colorOf) }
      sorted.set(group, info)
    }
    return {
      event,
      stack: { id: info.id, place: info.stack.indexOf(event), colors: info.colors },
    }
  })
}

const sameEventKey = (a: EventKey | undefined, b: EventKey | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && a.sourceId === b.sourceId && a.id === b.id)

function sameArray<T>(
  a: readonly T[] | undefined,
  b: readonly T[] | undefined,
  same: (x: T, y: T) => boolean,
): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]
    const right = b[i]
    if (left === undefined || right === undefined || !same(left, right)) return false
  }
  return true
}

const sameGuest = (a: Guest, b: Guest): boolean =>
  a === b ||
  (a.email === b.email &&
    a.name === b.name &&
    a.response === b.response &&
    a.self === b.self &&
    a.organizer === b.organizer)

const sameRoom = (a: Room, b: Room): boolean =>
  a === b || (a.email === b.email && a.name === b.name && a.response === b.response)

const sameBlock = (a: BlockRef, b: BlockRef): boolean =>
  a === b || (a.sourceId === b.sourceId && a.id === b.id && a.mode === b.mode && a.stopped === b.stopped)

function sameStringRecord(a: Record<string, string> | undefined, b: Record<string, string> | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  for (const key of keys) {
    if (a[key] !== b[key]) return false
  }
  return true
}

function sameEventCore(a: CalendarEvent, b: CalendarEvent): boolean {
  return (
    a.id === b.id &&
    a.sourceId === b.sourceId &&
    a.title === b.title &&
    a.start === b.start &&
    a.end === b.end &&
    a.allDay === b.allDay &&
    a.busy === b.busy &&
    a.response === b.response &&
    a.recurring === b.recurring &&
    a.pending === b.pending &&
    a.editable === b.editable &&
    a.revision === b.revision &&
    a.color === b.color &&
    a.kind === b.kind &&
    a.workingLocation === b.workingLocation &&
    a.blockStopped === b.blockStopped
  )
}

function sameEventDetails(a: CalendarEvent, b: CalendarEvent): boolean {
  return (
    a.uid === b.uid &&
    a.deletable === b.deletable &&
    a.blockOrganizer === b.blockOrganizer &&
    a.deleteScope === b.deleteScope &&
    a.replyable === b.replyable &&
    a.scheduling === b.scheduling &&
    a.movable === b.movable &&
    a.guestsCanModify === b.guestsCanModify &&
    a.location === b.location &&
    a.description === b.description &&
    a.url === b.url &&
    a.videoUrl === b.videoUrl &&
    sameEventKey(a.blockOf, b.blockOf) &&
    sameArray(a.reminders, b.reminders, (x, y) => x === y) &&
    sameArray(a.guests, b.guests, sameGuest) &&
    sameArray(a.rooms, b.rooms, sameRoom) &&
    sameArray(a.blocks, b.blocks, sameBlock) &&
    sameStringRecord(a.tag, b.tag)
  )
}

const sameEvent = (a: CalendarEvent, b: CalendarEvent): boolean =>
  a === b || (sameEventCore(a, b) && sameEventDetails(a, b))

function sameStack(a: Stacked['stack'], b: Stacked['stack']): boolean {
  if (a === b) return true
  if (!a || !b || a.id !== b.id || a.place !== b.place) return false
  return sameArray(a.colors, b.colors, (x, y) => x === y)
}

const sameItem = (a: Stacked & { color?: string }, b: Stacked & { color?: string }): boolean =>
  a === b || (a.color === b.color && sameStack(a.stack, b.stack) && sameEvent(a.event, b.event))

/**
 * What to do to the events on screen to get from one list to the next: the IDs to take away and the
 * items to put in. An item holds an event and whatever else decides how it is drawn. A changed item is
 * in both, so it is drawn again; one that is the same in both lists is in neither and stays as it is.
 */
export function eventChanges<T extends Stacked & { color?: string }>(
  before: T[],
  after: T[],
): { remove: string[]; add: T[] } {
  const was = new Map<string, T>()
  for (const item of before) was.set(drawnId(item.event), item)
  const add: T[] = []
  const seen = new Set<string>()
  const remove: string[] = []
  for (const item of after) {
    const id = drawnId(item.event)
    seen.add(id)
    const prev = was.get(id)
    if (!prev) {
      add.push(item)
      continue
    }
    if (!sameItem(prev, item)) {
      remove.push(id)
      add.push(item)
    }
  }
  for (const id of was.keys()) {
    if (!seen.has(id)) remove.push(id)
  }
  return { remove, add }
}
