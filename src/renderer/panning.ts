import { startOfDay } from './dates'

/**
 * The time grid views draw more days than fit, so the grid can pan sideways like a canvas. `days` is
 * how many days a full window shows; `buffer` is how many more are drawn on each side. When a pan comes
 * to rest near either end, the drawn range moves, so panning has no end. `timeGridDays` shows as many
 * days as Settings says, see `daysShown`.
 */
const PAN_VIEWS = {
  timeGridWeek: { days: 7, buffer: 10 },
  timeGridDays: { days: 0, buffer: 10 },
  timeGridDay: { days: 1, buffer: 7 },
} as const

/** Compact buffer on startup (15 columns in week view); expands on first navigation or edge pan. */
const INITIAL_PAN_BUFFER = 4

/** How many buffer days to draw on each side: compact on initial mount, full once expanded. */
export const panBuffer = (view: PanViewName, expanded: boolean): number =>
  expanded ? PAN_VIEWS[view].buffer : Math.min(PAN_VIEWS[view].buffer, INITIAL_PAN_BUFFER)

/** How many days the N-day view can show. One day is the day view, and seven are the week view. */
export const DAY_COUNTS = [2, 3, 4, 5, 6]

export type PanViewName = keyof typeof PAN_VIEWS

export const isPanView = (name: string): name is PanViewName => name in PAN_VIEWS

export const addDays = (date: Date, days: number): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)

export function startOfWeek(date: Date, weekStart: number): Date {
  return addDays(date, -((date.getDay() - weekStart + 7) % 7))
}

const isWeekend = (date: Date): boolean => date.getDay() === 0 || date.getDay() === 6

/** The days a full window of a view covers. */
export const daysShown = (view: PanViewName, dayCount: number): number =>
  view === 'timeGridDays' ? dayCount : PAN_VIEWS[view].days

/** A week without its weekend has five columns. The N-day view always has N: it skips to the next weekdays. */
export function visibleColumns(view: PanViewName, showWeekends: boolean, dayCount: number): number {
  return view === 'timeGridWeek' && !showWeekends ? 5 : daysShown(view, dayCount)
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
  const margin = Math.min(Math.max(visible * 2, 4), Math.floor((count - visible) / 3))
  return index < margin || index > count - visible - margin
}

/** The date `columns` visible columns away from `date`, skipping weekends when hidden. */
export function stepDate(date: Date, columns: number, showWeekends: boolean): Date {
  if (showWeekends || columns === 0) return addDays(date, columns)
  const step = columns > 0 ? 1 : -1
  let left = Math.abs(columns)
  let day = startOfDay(date)
  while (left > 0) {
    day = addDays(day, step)
    if (!isWeekend(day)) left -= 1
  }
  return day
}

/**
 * The month view draws more weeks than fit, so it can scroll up and down through the weeks. `visible`
 * rows fill the grid; `buffer` more are drawn above and below. When a scroll comes to rest near either
 * end, the drawn range moves, so the scrolling has no end.
 */
export const MONTH_ROWS = { visible: 6, buffer: 8 }

/**
 * The weeks drawn around the week row at the grid's top edge. That row's first day is FullCalendar's
 * current date, which is also the row FullCalendar scrolls to by itself after a draw.
 */
export const monthRange = (top: Date): { start: Date; end: Date } => ({
  start: addDays(top, -MONTH_ROWS.buffer * 7),
  end: addDays(top, (MONTH_ROWS.visible + MONTH_ROWS.buffer) * 7),
})

export function nearRowEdge(index: number, count: number): boolean {
  const margin = MONTH_ROWS.buffer / 2
  return index < margin || index > count - MONTH_ROWS.visible - margin
}

/** The month most of the six rows from `top` belong to: the month of the day in their middle. */
export const monthOfRows = (top: Date): Date => {
  const middle = addDays(top, (MONTH_ROWS.visible * 7) / 2)
  return new Date(middle.getFullYear(), middle.getMonth(), 1)
}

const TWO_YEARS_MS = 2 * 365 * 24 * 60 * 60 * 1000

/**
 * The year in the middle of a range as long as the year view draws, or undefined for the shorter range
 * of any other view. The year view loads events for that year only.
 */
export function yearInView(start: Date, end: Date): number | undefined {
  if (end.getTime() - start.getTime() < TWO_YEARS_MS) return undefined
  return new Date((start.getTime() + end.getTime()) / 2).getFullYear()
}
