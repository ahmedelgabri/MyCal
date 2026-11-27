import type { CalendarEvent } from './types'

/** An all-day event's dates are days in this Mac's time zone; a timed event's are instants. */
export function timeMs(time: string): number {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(time)
  return day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime() : Date.parse(time)
}

export const startMs = (event: Pick<CalendarEvent, 'start'>): number => timeMs(event.start)

/** Copies of one event in several calendars share it: the same UID at the same time. */
export const copyKey = (event: Pick<CalendarEvent, 'uid' | 'start' | 'end'>): string =>
  `${event.uid}|${event.start}|${event.end}`

const MINUTE_MS = 60_000

/** How long until a start, as the menu bar says it: "in 5 min", "in 1 h", "in 2 h 15 min". */
export function startsIn(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE_MS))
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `in ${rest} min`
  return rest === 0 ? `in ${hours} h` : `in ${hours} h ${rest} min`
}
