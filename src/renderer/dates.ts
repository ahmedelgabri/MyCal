import { localDate } from './editing'

/** Times as Google Calendar writes them: "09:30" and "13:00", or "9:30 AM" and "1:00 PM". */
const timeOptions = (use24Hour: boolean): Intl.DateTimeFormatOptions =>
  use24Hour
    ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { hour: 'numeric', minute: '2-digit', hourCycle: 'h12' }

// Making a formatter is slow, and the calendar formats times and zone labels on every redraw: cache one per key.
const formatters = new Map<string, Intl.DateTimeFormat>()

export const clearDateFormats = (): void => formatters.clear()

function cachedFormat(
  key: string,
  locale: string | undefined,
  options: () => Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  let format = formatters.get(key)
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options())
    formatters.set(key, format)
  }
  return format
}

export function formatTime(date: Date, use24Hour: boolean, locale?: string, timeZone?: string): string {
  return cachedFormat(`time|${locale ?? ''}|${String(use24Hour)}|${timeZone ?? ''}`, locale, () => ({
    ...timeOptions(use24Hour),
    timeZone,
  })).format(date)
}

/** Weekday name ("Monday", "Mon" or "M"), cached so day headers do not allocate a formatter per column. */
export function formatWeekday(date: Date, style: 'long' | 'short' | 'narrow', locale?: string): string {
  return cachedFormat(`weekday|${locale ?? ''}|${style}`, locale, () => ({ weekday: style })).format(date)
}

/** Month name ("December" or "Dec"), reusing the cached formatter for the active locale and calendar. */
export const formatMonth = (date: Date, style: 'long' | 'short' = 'long', locale?: string): string =>
  cachedFormat(`month|${locale ?? ''}|${style}`, locale, () => ({ month: style })).format(date)

/** Short month and day ("Dec 1" or "1 Dec"), reusing the cached formatter for the active locale and calendar. */
export const formatMonthDay = (date: Date, locale?: string): string =>
  cachedFormat(`monthday|${locale ?? ''}`, locale, () => ({ month: 'short', day: 'numeric' })).format(date)

/** A day with its month and year in words, such as "24 December 2026". */
export const formatLongDate = (date: Date, locale?: string): string =>
  cachedFormat(`long|${locale ?? ''}`, locale, () => ({ dateStyle: 'long' })).format(date)

/** Hour labels in the time grid: "08:00", or "8 AM". Zones with half-hour offsets show their minutes. */
export function formatHour(date: Date, use24Hour: boolean, locale?: string, timeZone?: string): string {
  if (use24Hour) return formatTime(date, true, locale, timeZone)
  const minutes = cachedFormat(`min|${timeZone ?? ''}`, 'en', () => ({ minute: 'numeric', timeZone })).format(date)
  return minutes === '0'
    ? cachedFormat(`h12|${locale ?? ''}|${timeZone ?? ''}`, locale, () => ({
        hour: 'numeric',
        hourCycle: 'h12',
        timeZone,
      })).format(date)
    : formatTime(date, false, locale, timeZone)
}

/** A short name for a time zone at a given moment, such as "PST" or "GMT+1". */
export function timeZoneLabel(timeZone: string, date: Date, locale?: string): string {
  const parts = cachedFormat(`tz|${locale ?? ''}|${timeZone}`, locale, () => ({
    timeZone,
    timeZoneName: 'short',
  })).formatToParts(date)
  return parts.find((part) => part.type === 'timeZoneName')?.value ?? timeZone
}

export const startOfDay = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate())

export const DAY_MS = 24 * 60 * 60 * 1000

export const addDays = (date: Date, days: number): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)

export function startOfWeek(date: Date, weekStart: number): Date {
  return addDays(date, -((date.getDay() - weekStart + 7) % 7))
}

/** Horizontal arrows move one visible date. Vertical arrows stay on the same weekday. */
export function dayStep(key: string, showWeekends = true): number | undefined {
  if (key === 'ArrowLeft') return -1
  if (key === 'ArrowRight') return 1
  if (key === 'ArrowUp') return showWeekends ? -7 : -5
  if (key === 'ArrowDown') return showWeekends ? 7 : 5
  return undefined
}

/** The local days a timed range touches, as all-day dates with an exclusive end. */
export function daysTouched(start: Date, end: Date): { start: string; end: string } {
  const lastDay = startOfDay(end)
  const endsAtMidnight = lastDay.getTime() === end.getTime() && end > start
  const after = endsAtMidnight ? lastDay : new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1)
  return { start: localDate(start), end: localDate(after) }
}

const MIN_DST_DAY_MS = 23 * 60 * 60 * 1000

/**
 * Google Calendar shows timed events of a day or longer in the all-day row, not across the time grid.
 * Returns the days such an event touches, or null for shorter events. Uses wall-clock +1 day so a
 * 23-hour spring-forward DST day still counts as a full day.
 */
export function daySpan(start: Date, end: Date): { start: string; end: string } | null {
  if (end.getTime() - start.getTime() < MIN_DST_DAY_MS) return null
  const nextDay = new Date(
    start.getFullYear(),
    start.getMonth(),
    start.getDate() + 1,
    start.getHours(),
    start.getMinutes(),
    start.getSeconds(),
    start.getMilliseconds(),
  )
  return end.getTime() < nextDay.getTime() ? null : daysTouched(start, end)
}

/** The ISO 8601 week number: weeks start on Monday, and week 1 holds the year's first Thursday. */
export function isoWeek(date: Date): number {
  // In UTC, so DST changes don't shift whole-day arithmetic. Moves to the Thursday of the same week.
  const thursday = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7))
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1)
  return Math.ceil(((thursday.getTime() - yearStart) / DAY_MS + 1) / 7)
}

export const sameDay = (a: Date, b: Date): boolean =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/**
 * Six full weeks covering the month of `day`, as the mini calendar shows
 * them. Six rows keep the sidebar height stable between months.
 */
export function monthGrid(day: Date, weekStart: number): Date[][] {
  const first = new Date(day.getFullYear(), day.getMonth(), 1)
  const offset = (first.getDay() - weekStart + 7) % 7
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset)

  return Array.from({ length: 6 }, (_week, week) =>
    Array.from(
      { length: 7 },
      (_day, dow) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + week * 7 + dow),
    ),
  )
}

/** "Wed, Nov 18, 3:00 – 4:00 PM", or a date range for all-day events. */
export function formatEventTime(
  event: { start: string; end: string; allDay: boolean },
  { use24Hour = true, locale, timeZone }: { use24Hour?: boolean; locale?: string; timeZone?: string } = {},
): string {
  if (event.allDay) {
    const [sy, sm, sd] = event.start.split('-').map(Number) as [number, number, number]
    const [ey, em, ed] = event.end.split('-').map(Number) as [number, number, number]
    // All-day ends are exclusive; people read the last day included.
    const start = new Date(sy, sm - 1, sd)
    const last = new Date(ey, em - 1, ed - 1)
    const format = cachedFormat(`allday|${locale ?? ''}`, locale, () => ({
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }))
    return last > start ? format.formatRange(start, last) : format.format(start)
  }
  return cachedFormat(`ev|${locale ?? ''}|${String(use24Hour)}|${timeZone ?? ''}`, locale, () => ({
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...timeOptions(use24Hour),
    timeZone,
  })).formatRange(new Date(event.start), new Date(event.end))
}

/**
 * A CSS time from a custom property, in milliseconds. The build rewrites `220ms` as `.22s`, so both units
 * are read; anything else is no time at all.
 */
export function durationMs(value: string): number {
  const time = /^(\d*\.?\d+)(ms|s)$/u.exec(value.trim())
  if (!time) return 0
  return Number(time[1]) * (time[2] === 's' ? 1000 : 1)
}
