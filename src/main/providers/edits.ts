import type { EventFields } from '../../shared/types'

const DAY_MS = 24 * 60 * 60 * 1000

/** Wall-clock time as if it were UTC, so a delta between two of them ignores daylight-saving jumps. */
function wallClockMs(value: string, allDay: boolean): number {
  if (allDay) {
    const [y, m, d] = value.split('-').map(Number) as [number, number, number]
    return Date.UTC(y, m - 1, d)
  }
  const date = new Date(value)
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes())
}

/**
 * How far an occurrence moved, in wall-clock time. Applied to a series start, it keeps
 * "9:00 every Monday" at 9:00 even when the change crosses a daylight-saving switch.
 */
export function wallClockShift(previous: EventFields, next: EventFields): { start: number; end: number } {
  if (previous.allDay !== next.allDay) {
    throw new Error('Switching a whole series between all-day and timed is not supported. Change this event only.')
  }
  return {
    start: wallClockMs(next.start, next.allDay) - wallClockMs(previous.start, previous.allDay),
    end: wallClockMs(next.end, next.allDay) - wallClockMs(previous.end, previous.allDay),
  }
}

/**
 * Shifts a provider's offset-less local time, `2026-11-18T09:00:00` or `2026-11-18`,
 * keeping the same format. The provider applies its own time zone to the result.
 */
export function shiftNaive(value: string, deltaMs: number): string {
  if (value.length === 10) {
    const [y, m, d] = value.split('-').map(Number) as [number, number, number]
    return new Date(Date.UTC(y, m - 1, d) + Math.round(deltaMs / DAY_MS) * DAY_MS).toISOString().slice(0, 10)
  }
  return new Date(Date.parse(`${value.slice(0, 19)}Z`) + deltaMs).toISOString().slice(0, 19)
}

/** The IANA zone of this Mac, sent with timed events so recurrences follow local daylight saving. */
export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone
