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

  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (_, dow) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + week * 7 + dow)),
  )
}
