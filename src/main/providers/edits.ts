import { Effect } from 'effect'

import { NotSupported } from '../../shared/errors'
import type { EventFields, RepeatRule, RepeatUnit } from '../../shared/types'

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
export const wallClockShift = (
  previous: EventFields,
  next: EventFields,
): Effect.Effect<{ start: number; end: number }, NotSupported> =>
  previous.allDay === next.allDay
    ? Effect.succeed({
        start: wallClockMs(next.start, next.allDay) - wallClockMs(previous.start, previous.allDay),
        end: wallClockMs(next.end, next.allDay) - wallClockMs(previous.end, previous.allDay),
      })
    : Effect.fail(
        new NotSupported({
          message: 'Switching a whole series between all-day and timed is not supported. Change this event only.',
        }),
      )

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

export const timingChanged = (previous: EventFields, fields: EventFields): boolean =>
  previous.start !== fields.start || previous.end !== fields.end || previous.allDay !== fields.allDay

/** The IANA zone of this Mac, sent with timed events so recurrences follow local daylight saving. */
export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

const FREQUENCY = { day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY', year: 'YEARLY' } as const
const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

/**
 * The iCalendar rule for a repeat, without the `RRULE:` prefix. An all-day series ends on a date; a timed
 * one at an instant, here the end of that day on this Mac.
 */
export function toRRule(rule: RepeatRule, allDay: boolean): string {
  const parts = [`FREQ=${FREQUENCY[rule.unit]}`]
  if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`)
  if (rule.unit === 'week' && rule.weekdays !== undefined && rule.weekdays.length > 0) {
    parts.push(`BYDAY=${rule.weekdays.map((day) => BYDAY[day]).join(',')}`)
  }
  if (rule.unit === 'month' && rule.monthly) parts.push(`BYDAY=${rule.monthly.week}${BYDAY[rule.monthly.weekday]}`)
  parts.push(...endOf(rule, allDay))
  return parts.join(';')
}

/** How a series ends, as a rule part: after a count, or on a day. A count goes before a day. */
function endOf(rule: RepeatRule, allDay: boolean): string[] {
  if (rule.count !== undefined) return [`COUNT=${rule.count}`]
  if (rule.until === undefined) return []
  const [y, m, d] = rule.until.split('-').map(Number) as [number, number, number]
  const lastMoment = new Date(y, m - 1, d, 23, 59, 59).toISOString().replaceAll(/[-:]|\.\d{3}/gu, '')
  return [`UNTIL=${allDay ? rule.until.replaceAll('-', '') : lastMoment}`]
}

const UNITS: Record<string, RepeatUnit> = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }
const pad = (value: number): string => String(value).padStart(2, '0')

/** The day a series ends on, on this Mac: from `20270331` or `20270331T215959Z`. */
function untilDay(value: string): string | undefined {
  const date = /^(\d{4})(\d{2})(\d{2})$/u.exec(value)
  if (date) return `${date[1]}-${date[2]}-${date[3]}`
  const instant = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/u.exec(value)
  if (!instant) return undefined
  const [y, m, d, h, min, sec] = instant.slice(1).map(Number) as [number, number, number, number, number, number]
  const local = new Date(Date.UTC(y, m - 1, d, h, min, sec))
  return `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`
}

/**
 * What one part of a rule, such as `COUNT=5`, adds to `rule`. Null for a value the edit form has no
 * field for. `start` is the series' first start, on this Mac: a part that only repeats what the start
 * already says, like `BYMONTHDAY=18` for an event on the 18th, adds nothing.
 */
const PARTS: Record<string, (value: string, rule: RepeatRule, start: Date) => Partial<RepeatRule> | null> = {
  FREQ: () => ({}),
  INTERVAL: () => ({}),
  WKST: () => ({}),
  COUNT: (value) => ({ count: Number(value) }),
  UNTIL(value) {
    const until = untilDay(value)
    return until === undefined ? null : { until }
  },
  BYDAY(value, rule) {
    if (rule.unit === 'week') {
      const days = value.split(',').map((day) => BYDAY.indexOf(day))
      return days.includes(-1) ? null : { weekdays: days.toSorted((a, b) => a - b) }
    }
    const nth = /^(-1|[1-4])([A-Z]{2})$/u.exec(value)
    const weekday = BYDAY.indexOf(nth?.[2] ?? '')
    if (rule.unit !== 'month' || !nth || weekday === -1) return null
    return { monthly: { week: Number(nth[1]), weekday } }
  },
  BYMONTHDAY: (value, rule, start) =>
    (rule.unit === 'month' || rule.unit === 'year') && Number(value) === start.getDate() ? {} : null,
  BYMONTH: (value, rule, start) => (rule.unit === 'year' && Number(value) === start.getMonth() + 1 ? {} : null),
}

/**
 * Reads a series' recurrence lines into a rule the edit form can show. `other` for anything the form has
 * no fields for, such as two rules, a rule by day of the year, or a part this does not know.
 */
export function fromRRule(lines: readonly string[], start: Date): RepeatRule | 'other' {
  const rules = lines.filter((line) => line.startsWith('RRULE:'))
  const [line] = rules
  if (rules.length !== 1 || line === undefined || lines.some((other) => other.startsWith('RDATE'))) return 'other'
  const parts = line
    .slice('RRULE:'.length)
    .split(';')
    .map((part) => part.split('=') as [string, string])
  const unit = UNITS[parts.find(([name]) => name === 'FREQ')?.[1] ?? '']
  const interval = Number(parts.find(([name]) => name === 'INTERVAL')?.[1] ?? '1')
  if (unit === undefined || !Number.isInteger(interval) || interval < 1) return 'other'
  const rule: RepeatRule = { unit, interval }
  const read = parts.map(([name, value]) => PARTS[name]?.(value, rule, start) ?? null)
  // Each part sets keys of its own, so their order does not matter.
  return read.includes(null) ? 'other' : (Object.assign({}, rule, ...read) as RepeatRule)
}
