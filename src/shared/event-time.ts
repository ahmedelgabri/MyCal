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
