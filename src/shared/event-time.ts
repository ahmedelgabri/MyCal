import type { CalendarEvent } from './types'

// A formatter keeps the local zone it was created in. Make one per notification or menu, not at launch.
export function localClock(use24Hour: boolean): (date: number | Date) => string {
  const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: !use24Hour })
  return (date) => clock.format(date)
}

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

/** Keep both minute digits in the menu bar so the icons next to it stay put. */
export function startsIn(ms: number, style: 'compact' | 'menuBar' = 'compact'): string {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE_MS))
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (rest === 0 && style === 'compact') return `in ${hours} h`
  const digits = style === 'menuBar' ? String(rest).padStart(2, '0') : rest
  return hours === 0 ? `in ${digits} min` : `in ${hours} h ${digits} min`
}
