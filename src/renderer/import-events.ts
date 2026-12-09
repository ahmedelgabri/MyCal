import { startMs } from '../shared/event-time'
import { isMacSource } from '../shared/sources'
import type { CalendarEvent, ImportedEvent, ImportedSeries } from '../shared/types'
import { everyText } from './editing'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

type Timed = Pick<CalendarEvent, 'start' | 'allDay'>

const sameStart = (a: Timed, b: Timed): boolean =>
  a.allDay === b.allDay && (a.allDay ? a.start === b.start : Date.parse(a.start) === Date.parse(b.start))

/**
 * The UIDs of the events from a file that a calendar has already. A copy made through Google keeps the
 * file's UID. One made on this Mac gets a new UID from macOS, so the same title at the same time counts too.
 */
export function alreadyOn(events: ImportedEvent[], known: CalendarEvent[], sourceId: string): Set<string> {
  const there = known.filter((event) => event.sourceId === sourceId)
  return new Set(
    events
      .filter((event) =>
        there.some((other) => other.uid === event.uid || (other.title === event.title && sameStart(other, event))),
      )
      .map((event) => event.uid),
  )
}

/** A calendar on this Mac takes a series only with a rule MyCal's forms know; Google takes the file's own lines. */
export const canTake = (event: ImportedEvent, sourceId: string): boolean =>
  !(isMacSource(sourceId) && event.series?.rule === null)

/** "Every week", "Every 2 weeks on Mon, Wed"; "Repeats" for a rule MyCal's forms cannot show. */
export function repeatText({ rule }: ImportedSeries): string {
  if (!rule) return 'Repeats'
  const every = everyText(rule)
  const days = rule.unit === 'week' ? (rule.weekdays ?? []).map((day) => WEEKDAYS[day]).join(', ') : ''
  return days === '' ? every : `${every} on ${days}`
}

/** The dates to look at for events a calendar has already: from the first start in the file to its last. */
export function spanOf(events: ImportedEvent[]): { start: Date; end: Date } {
  let earliest = Infinity
  let latest = -Infinity
  for (const event of events) {
    const ms = startMs(event)
    if (ms < earliest) earliest = ms
    if (ms > latest) latest = ms
  }
  return { start: new Date(earliest), end: new Date(latest + 24 * 60 * 60 * 1000) }
}
