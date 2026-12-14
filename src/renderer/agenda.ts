import { startMs, timeMs } from '../shared/event-time'
import type { CalendarEvent } from '../shared/types'
import { startOfDay } from './dates'
import { stackCopies } from './event-copies'
import { addDays } from './panning'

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
  const today = events.filter(
    (event) =>
      !event.workingLocation &&
      options.isVisible(event.sourceId) &&
      (options.showDeclined || event.response !== 'declined') &&
      startMs(event) < end &&
      timeMs(event.end) > start,
  )
  const items = stackCopies(today, {
    orderOf: options.orderOf,
    colorOf: (event) => event.color ?? options.colorOf(event.sourceId),
  })
    .filter(({ stack }) => !stack || stack.place === 0)
    .map(({ event }) => event)
    .toSorted((a, b) => Number(b.allDay) - Number(a.allDay) || startMs(a) - startMs(b))
  const next = items.find((event) => !event.allDay && event.response !== 'declined' && startMs(event) >= now.getTime())
  return { items, next }
}
