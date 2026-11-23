import { startOfDay } from './dates'

/**
 * The time grid views draw more days than fit, so the grid can pan sideways like a canvas. `days` is
 * how many days a full window shows; `buffer` is how many more are drawn on each side. When a pan comes
 * to rest near either end, the drawn range moves, so panning has no end. `timeGridDays` shows as many
 * days as Settings says, see `daysShown`.
 */
export const PAN_VIEWS = {
  timeGridWeek: { days: 7, buffer: 42 },
  timeGridDays: { days: 0, buffer: 28 },
  timeGridDay: { days: 1, buffer: 14 },
} as const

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
  const margin = Math.max(visible * 2, 4)
  return index < margin || index > count - visible - margin
}

/**
 * The way a pan went overall, or the way of its last step when it ended where it began. A trackpad's
 * momentum can end with a tiny step the other way, which must not turn a forward flick around.
 */
export const netDirection = (from: number, to: number, last: number): number => Math.sign(to - from) || last

/**
 * The columns where a shown week begins: its first day, or its first weekday when weekends are hidden.
 * A drawn range that starts in the middle of a week has no start for that week.
 */
export function weekStarts(columns: Date[], weekStart: number): number[] {
  const starts: number[] = []
  let previousWeek: number | undefined
  for (const [index, day] of columns.entries()) {
    const week = startOfWeek(day, weekStart).getTime()
    if (week !== previousWeek && (previousWeek !== undefined || day.getTime() === week)) starts.push(index)
    previousWeek = week
  }
  return starts
}

/**
 * The column a flick comes to rest on in the week view: the start of the week it reached, or the next one
 * when it did not reach any. A flick a little past a week's first day snaps back to that day, and a long
 * one snaps back to the last week it entered rather than on to another. A careful scroll does not come here.
 */
export function weekSnap(columns: Date[], from: number, to: number, direction: number, weekStart: number): number {
  const starts = weekStarts(columns, weekStart)
  if (direction > 0) {
    const reached = starts.findLast((start) => start > from && start <= to)
    return reached ?? starts.find((start) => start > to) ?? to
  }
  if (direction < 0) {
    const reached = starts.find((start) => start >= to && start < from)
    return reached ?? starts.findLast((start) => start < to) ?? to
  }
  let nearest = starts[0] ?? to
  for (const start of starts) {
    if (Math.abs(start - to) < Math.abs(nearest - to)) nearest = start
  }
  return nearest
}

/**
 * The month view draws more weeks than fit, so it can scroll up and down through the weeks. `visible`
 * rows fill the grid; `buffer` more are drawn above and below. When a scroll comes to rest near either
 * end, the drawn range moves, so the scrolling has no end.
 */
export const MONTH_ROWS = { visible: 6, buffer: 26 }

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
