import { startMs, timeMs } from './event-time'
import { prepareSearch } from './search'
import type { CalendarEvent } from './types'

function details(event: CalendarEvent): string {
  const guests = event.guests?.map(({ name, email }) => `${name ?? ''} ${email}`).join(' ')
  return [event.location, event.description, guests].join(' ')
}

/** Ongoing and upcoming events first, then the most recent past events. */
export function eventSearch(events: CalendarEvent[]): (query: string, now: number) => CalendarEvent[] {
  const entries = events.map((event) => ({ event, start: startMs(event), end: timeMs(event.end) }))
  const search = prepareSearch(
    entries,
    ({ event }) => event.title,
    ({ event }) => details(event),
  )
  return (query, now) => {
    if (!query.trim()) return []
    return search(query, (a, b) => {
      const past = a.end <= now
      const otherPast = b.end <= now
      if (past !== otherPast) return past ? 1 : -1
      return past ? b.start - a.start : a.start - b.start
    })
      .slice(0, 20)
      .map(({ event }) => event)
  }
}
