import { startMs, timeMs } from '../shared/event-time'
import type { CalendarEvent } from '../shared/types'
import { addDays, startOfDay } from './dates'
import { stackCopies } from './event-copies'

interface AgendaOptions {
  showDeclined: boolean
  isVisible: (id: string) => boolean
  orderOf: (id: string) => number
  colorOf: (id: string) => string
}

/** Today in local time, including events that started yesterday. A working location is a day label. */
export function agendaFor(
  events: CalendarEvent[],
  now: Date,
  options: AgendaOptions,
): {
  items: CalendarEvent[]
  next: CalendarEvent | undefined
} {
  const start = startOfDay(now).getTime()
  const end = addDays(now, 1).getTime()
  const starts = new Map<CalendarEvent, number>()
  const today: CalendarEvent[] = []
  for (const event of events) {
    if (
      event.workingLocation ||
      !options.isVisible(event.sourceId) ||
      (!options.showDeclined && event.response === 'declined')
    ) {
      continue
    }
    const eventStart = startMs(event)
    if (eventStart < end && timeMs(event.end) > start) {
      starts.set(event, eventStart)
      today.push(event)
    }
  }
  const items = stackCopies(today, {
    orderOf: options.orderOf,
    colorOf: (event) => event.color ?? options.colorOf(event.sourceId),
  })
    .filter(({ stack }) => !stack || stack.place === 0)
    .map(({ event }) => event)
    .toSorted((a, b) => Number(b.allDay) - Number(a.allDay) || (starts.get(a) ?? 0) - (starts.get(b) ?? 0))
  const nowMs = now.getTime()
  const next = items.find((event) => {
    const untilStart = (starts.get(event) ?? 0) - nowMs
    return !event.allDay && event.response !== 'declined' && untilStart > 0 && untilStart <= 30 * 60_000
  })
  return { items, next }
}
