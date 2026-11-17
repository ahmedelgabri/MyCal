import { localDate } from './editing'

/** Times as Google Calendar writes them: "09:30" and "13:00", or "9:30 AM" and "1:00 PM". */
const timeOptions = (use24Hour: boolean): Intl.DateTimeFormatOptions =>
  use24Hour
    ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { hour: 'numeric', minute: '2-digit', hourCycle: 'h12' }

export const formatTime = (date: Date, use24Hour: boolean, locale?: string): string =>
  date.toLocaleTimeString(locale, timeOptions(use24Hour))

/** Hour labels in the time grid: "08:00", or "8 AM". */
export const formatHour = (date: Date, use24Hour: boolean, locale?: string): string =>
  use24Hour ? formatTime(date, true, locale) : date.toLocaleTimeString(locale, { hour: 'numeric', hourCycle: 'h12' })

export const startOfDay = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate())

const DAY_MS = 24 * 60 * 60 * 1000

/** The local days a timed range touches, as all-day dates with an exclusive end. */
export function daysTouched(start: Date, end: Date): { start: string; end: string } {
  const lastDay = startOfDay(end)
  const endsAtMidnight = lastDay.getTime() === end.getTime() && end > start
  const after = endsAtMidnight ? lastDay : new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1)
  return { start: localDate(start), end: localDate(after) }
}

/**
 * Google Calendar shows timed events of a day or longer in the all-day row, not across the time grid.
 * Returns the days such an event touches, or null for shorter events.
 */
export function daySpan(start: Date, end: Date): { start: string; end: string } | null {
  return end.getTime() - start.getTime() < DAY_MS ? null : daysTouched(start, end)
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
    const format = new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric' })
    return last > start ? format.formatRange(start, last) : format.format(start)
  }
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...timeOptions(use24Hour),
    timeZone,
  }).formatRange(new Date(event.start), new Date(event.end))
}
