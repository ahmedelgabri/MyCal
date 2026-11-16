/** Monday-first, like most of Europe and Notion Calendar's default outside the US. */
export const FIRST_DAY_OF_WEEK = 1

export const startOfDay = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate())

export const sameDay = (a: Date, b: Date): boolean =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/**
 * Six full weeks covering the month of `day`, as the mini calendar shows
 * them. Six rows keep the sidebar height stable between months.
 */
export function monthGrid(day: Date): Date[][] {
  const first = new Date(day.getFullYear(), day.getMonth(), 1)
  const offset = (first.getDay() - FIRST_DAY_OF_WEEK + 7) % 7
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
  locale?: string,
  timeZone?: string,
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
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).formatRange(new Date(event.start), new Date(event.end))
}
