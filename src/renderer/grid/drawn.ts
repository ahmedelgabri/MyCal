import type { EventFields } from '../../shared/types'
import { drawnId, occurrenceKey, type Stacked } from '../event-copies'
import { placeEvent } from '../event-placement'
import { dateOf, DAY_MINUTES, dayOf, dayOfText } from './days'
import { addTo } from './row-fit'

/** When something is drawn: on whole days, or from one time to another. */
export interface When {
  allDay: boolean
  start: Date
  end: Date
  /** The days it touches: the first, and the one after the last. */
  firstDay: number
  endDay: number
}

/** An event as the grids draw it. One that did not change stays the same object. */
export interface DrawnEvent extends Stacked, When {
  id: string
  /** This occurrence: a repeating event has the same ID on each of its days. */
  key: string
  color: string
  classNames: string
  /** A timed event drawn over whole days. */
  spansDays: boolean
  /** Working locations go first in a day. */
  order: number
}

export const minutesOf = (date: Date): number => date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60

export const wholeDays = (firstDay: number, endDay: number): When => ({
  allDay: true,
  start: dateOf(firstDay),
  end: dateOf(endDay),
  firstDay,
  endDay,
})

export function timed(start: Date, end: Date): When {
  const firstDay = dayOf(start)
  const lastDay = dayOf(end)
  // An event that ends at midnight does not touch the next day.
  const endDay = minutesOf(end) === 0 ? lastDay : lastDay + 1
  return { allDay: false, start, end, firstDay, endDay: Math.max(endDay, firstDay + 1) }
}

export const isSameTime = (a: When, b: When): boolean =>
  a.allDay === b.allDay && a.start.getTime() === b.start.getTime() && a.end.getTime() === b.end.getTime()

export function toDrawn({ event, stack, color }: Stacked & { color: string }): DrawnEvent {
  const { start, end, allDay, spansDays, classNames, order } = placeEvent(event)
  const when = allDay ? wholeDays(dayOfText(start), dayOfText(end)) : timed(new Date(start), new Date(end))
  return {
    ...when,
    event,
    ...(stack && { stack }),
    id: drawnId(event),
    key: occurrenceKey(event),
    color,
    classNames: classNames.join(' '),
    spansDays,
    order,
  }
}

/** The order events are stacked and read in: working locations, then by start, the longer one first. */
export const inOrder = (a: DrawnEvent, b: DrawnEvent): number =>
  a.order - b.order ||
  a.start.getTime() - b.start.getTime() ||
  b.end.getTime() - b.start.getTime() - (a.end.getTime() - a.start.getTime()) ||
  Number(a.allDay) - Number(b.allDay) ||
  a.event.title.localeCompare(b.event.title)

/** What the pointer draws while it moves or resizes an event, or drags across empty time for a new one. */
export interface Draft {
  kind: 'lifted' | 'resizing' | 'new'
  /** The event it is about; none for a new one. */
  item: DrawnEvent | null
  when: When
}

/** The part of a timed event in one day, in minutes from that day's midnight. */
export interface Piece {
  item: DrawnEvent | null
  when: When
  /** Set on what the pointer draws. */
  draft?: Draft['kind']
  from: number
  to: number
  isStart: boolean
  isEnd: boolean
}

export function pieceOf({ item, when, kind }: Omit<Draft, 'kind'> & { kind?: Draft['kind'] }, day: number): Piece {
  const isStart = day === when.firstDay
  const isEnd = day === when.endDay - 1
  return {
    item,
    when,
    ...(kind && { draft: kind }),
    from: isStart ? minutesOf(when.start) : 0,
    to: isEnd ? minutesOf(when.end) || DAY_MINUTES : DAY_MINUTES,
    isStart,
    isEnd,
  }
}

const NONE: readonly DrawnEvent[] = []

/**
 * Sorts events into groups by number, such as the days they touch. A group with the same events as the last
 * time is the same array, so what draws it does not draw again.
 */
export function createGroups(
  groupsOf: (item: DrawnEvent) => { from: number; to: number },
): (items: readonly DrawnEvent[]) => (group: number) => readonly DrawnEvent[] {
  let last = new Map<number, DrawnEvent[]>()
  return (items) => {
    const next = new Map<number, DrawnEvent[]>()
    for (const item of items) {
      const { from, to } = groupsOf(item)
      for (let group = from; group < to; group += 1) addTo(next, group, item)
    }
    for (const [group, list] of next) {
      const before = last.get(group)
      if (before?.length === list.length && list.every((item, i) => item === before[i])) next.set(group, before)
    }
    last = next
    return (group) => next.get(group) ?? NONE
  }
}

/** The event drawn at another time, such as where it was dropped. It keeps the event it was made from. */
export const movedTo = (item: DrawnEvent, { start, end, allDay }: EventFields): DrawnEvent => ({
  ...toDrawn({ ...item, event: { ...item.event, start, end, allDay } }),
  event: item.event,
  key: item.key,
})
