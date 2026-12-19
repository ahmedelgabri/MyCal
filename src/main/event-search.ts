import { startMs, timeMs } from '../shared/event-time'
import { ranked } from '../shared/search'
import type { CalendarEvent } from '../shared/types'

function details(event: CalendarEvent): string {
  const guests = event.guests?.map(({ name, email }) => `${name ?? ''} ${email}`).join(' ')
  return [event.location, event.description, guests].join(' ')
}

/** Ongoing and upcoming events first, then the most recent past events. */
export function searchEvents(events: CalendarEvent[], query: string, now: number): CalendarEvent[] {
  if (!query.trim()) return []
  return ranked(
    query,
    events,
    (event) => event.title,
    details,
    (a, b) => {
      const past = timeMs(a.end) <= now
      const otherPast = timeMs(b.end) <= now
      if (past !== otherPast) return past ? 1 : -1
      return past ? startMs(b) - startMs(a) : startMs(a) - startMs(b)
    },
  ).slice(0, 20)
}
