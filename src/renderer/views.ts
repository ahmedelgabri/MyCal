import { MONTH_VIEW } from './month-scroll'
import { YEAR_VIEW } from './year-scroll'

export type ViewName = 'timeGridDay' | 'timeGridDays' | 'timeGridWeek' | 'dayGridMonth' | 'multiMonthYear'

/** MyCal's own month and year views, by the name the rest of the app knows them by. */
export const FC_VIEWS: Partial<Record<ViewName, string>> = { dayGridMonth: MONTH_VIEW, multiMonthYear: YEAR_VIEW }
export const VIEW_NAMES: Record<string, ViewName> = { [MONTH_VIEW]: 'dayGridMonth', [YEAR_VIEW]: 'multiMonthYear' }
/** The month and year views draw days as cells; the others draw them as columns of hours. */
export const hasDayCells = (type: string): boolean => type === MONTH_VIEW || type === YEAR_VIEW
