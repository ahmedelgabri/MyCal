import { DAY_MS } from '../dates'

/*
 * The grids count days instead of comparing dates: a day is the number of days since 1 January 1970, and a
 * column is the same count without the weekends when Settings hides them. So a place in a grid is one sum,
 * with no clock change in it.
 */

/** 1 January 1970 was a Thursday, three days after a Monday. */
const FROM_MONDAY = 3
export const WEEK = 7
const WORK_WEEK = 5
export const DAY_MINUTES = 24 * 60

/** The day of a date on this Mac. */
export const dayOf = (date: Date): number => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS

/** The day of an all-day date, such as `2026-12-24`. */
export const dayOfText = (text: string): number => Date.parse(text) / DAY_MS

/** The days of a year, from its first to the one after its last. */
export const yearDays = (year: number): { from: number; to: number } => ({
  from: dayOf(new Date(year, 0, 1)),
  to: dayOf(new Date(year + 1, 0, 1)),
})

/** The local midnight a day starts at. */
export const dateOf = (day: number): Date => new Date(1970, 0, 1 + day)

/** The moment a number of minutes after a day's midnight by the clock, also on a day the clock changes. */
export const timeAt = (day: number, minutes: number): Date => {
  const date = dateOf(day)
  date.setMinutes(minutes)
  return date
}

/** A day as `2026-12-24`. */
export const dayText = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10)

/** 0 for a Monday to 6 for a Sunday. */
const fromMonday = (day: number): number => (((day + FROM_MONDAY) % WEEK) + WEEK) % WEEK

export const isWeekendDay = (day: number): boolean => fromMonday(day) >= WORK_WEEK

/** The first day of the week `day` is in. `weekStart` is 0 for Sunday, as `Date.getDay` counts. */
export const weekOf = (day: number, weekStart: number): number =>
  day - ((((day + FROM_MONDAY + 1 - weekStart) % WEEK) + WEEK) % WEEK)

/** The column a day is in. With hidden weekends, a Saturday or a Sunday gives the Monday after it. */
export function columnOf(day: number, weekends: boolean): number {
  if (weekends) return day
  return Math.floor((day + FROM_MONDAY) / WEEK) * WORK_WEEK + Math.min(fromMonday(day), WORK_WEEK)
}

/** The day a column shows. */
export function dayAt(column: number, weekends: boolean): number {
  if (weekends) return column
  const week = Math.floor(column / WORK_WEEK)
  return week * WEEK + (column - week * WORK_WEEK) - FROM_MONDAY
}
