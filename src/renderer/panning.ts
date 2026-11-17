import { startOfDay } from './dates'

/**
 * The day and week views draw more days than fit, so the grid can pan sideways like a canvas. `days` is
 * how many days a full window shows; `buffer` is how many more are drawn on each side.
 */
export const PAN_VIEWS = {
  timeGridWeek: { days: 7, buffer: 14 },
  timeGridDay: { days: 1, buffer: 7 },
} as const

export type PanViewName = keyof typeof PAN_VIEWS

export const isPanView = (name: string): name is PanViewName => name in PAN_VIEWS

export const addDays = (date: Date, days: number): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)

export function startOfWeek(date: Date, weekStart: number): Date {
  return addDays(date, -((date.getDay() - weekStart + 7) % 7))
}

const isWeekend = (date: Date): boolean => date.getDay() === 0 || date.getDay() === 6

export function visibleColumns(view: PanViewName, showWeekends: boolean): number {
  const { days } = PAN_VIEWS[view]
  return days === 7 && !showWeekends ? 5 : days
}

export function columnDates(start: Date, end: Date, showWeekends: boolean): Date[] {
  const dates: Date[] = []
  for (let day = startOfDay(start); day < end; day = addDays(day, 1)) {
    if (showWeekends || !isWeekend(day)) dates.push(day)
  }
  return dates
}

/** The first column on or after a date; a hidden weekend day gives the Monday after it. */
export function columnOf(columns: Date[], date: Date): number {
  const index = columns.findIndex((column) => column >= date)
  return index === -1 ? Math.max(columns.length - 1, 0) : index
}

/** The column nearest the grid's left edge, among those that leave a full window to their right. */
export function columnAt(scrollLeft: number, columnWidth: number, count: number, visible: number): number {
  return Math.min(Math.max(Math.round(scrollLeft / columnWidth), 0), Math.max(count - visible, 0))
}

/** True once so few columns are left on one side that the drawn range should move. */
export function nearEdge(index: number, count: number, visible: number): boolean {
  const margin = Math.max(visible, 2)
  return index < margin || index > count - visible - margin
}
