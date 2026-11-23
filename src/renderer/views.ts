import type { Effect } from 'effect'

import { MONTH_VIEW } from './month-scroll'
import { YEAR_VIEW } from './year-scroll'

export type ViewName = 'timeGridDay' | 'timeGridDays' | 'timeGridWeek' | 'dayGridMonth' | 'multiMonthYear'

/** MyCal's own month and year views, by the name the rest of the app knows them by. */
export const FC_VIEWS: Partial<Record<ViewName, string>> = { dayGridMonth: MONTH_VIEW, multiMonthYear: YEAR_VIEW }
export const VIEW_NAMES: Record<string, ViewName> = { [MONTH_VIEW]: 'dayGridMonth', [YEAR_VIEW]: 'multiMonthYear' }
/** The month and year views draw days as cells; the others draw them as columns of hours. */
export const hasDayCells = (type: string): boolean => type === MONTH_VIEW || type === YEAR_VIEW

/** The month or the year view: each scrolls on without end, through weeks or through years. */
export interface ScrollView {
  /** Finds and marks the view's scroller after the view appears. */
  attach: Effect.Effect<HTMLElement | null>
  /** Puts the view back where it was, after a draw or a resize. */
  place: Effect.Effect<void>
  /** Jumps to a date's month: its weeks in the month view, its year with the month in view in the year view. */
  goTo: (date: Date) => Effect.Effect<void>
  step: (direction: -1 | 1) => Effect.Effect<void>
  /** The first day of the month or the year in the title. */
  shown: () => Date
}
