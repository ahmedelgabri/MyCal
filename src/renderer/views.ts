export type ViewName = 'timeGridDay' | 'timeGridDays' | 'timeGridWeek' | 'dayGridMonth' | 'multiMonthYear'

/** How many days a full window of a view with hours shows. `timeGridDays` shows as many as Settings says. */
const DAYS = { timeGridDay: 1, timeGridDays: 0, timeGridWeek: 7 } as const

/** The views with days as columns of hours, which pan sideways. */
export type PanViewName = keyof typeof DAYS

export const isPanView = (view: ViewName): view is PanViewName => view in DAYS

/** How many days the N-day view can show. One day is the day view, and seven are the week view. */
export const DAY_COUNTS = [2, 3, 4, 5, 6]

/** A week without its weekend has five columns. The N-day view always has N: it skips to the next weekdays. */
export function visibleColumns(view: PanViewName, showWeekends: boolean, dayCount: number): number {
  if (view === 'timeGridDays') return dayCount
  return view === 'timeGridWeek' && !showWeekends ? 5 : DAYS[view]
}
