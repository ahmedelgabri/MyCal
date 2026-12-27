import { formatHour, timeZoneLabel } from '../dates'
import { LOCAL_ZONE, zoneOf, type ZoneColumn } from '../settings'
import { DAY_MINUTES, timeAt } from './days'

/** A day with 24 hours, for this Mac's own labels: on a day the clock changes, one hour would show twice. */
const ORDINARY_DAY = 0

/**
 * What a zone's column says at an hour of this Mac. `day` is the first day in view: the difference between
 * two zones is another one while only one of them has changed its clock.
 */
export function hourLabel(column: ZoneColumn, day: number, hour: number, use24Hour: boolean): string {
  const at = timeAt(column.zone === LOCAL_ZONE ? ORDINARY_DAY : day, hour * 60)
  return formatHour(at, use24Hour, undefined, zoneOf(column))
}

/** The name above a zone's column. A zone can have another one in summer than in winter. */
export const zoneName = (column: ZoneColumn, day: number): string =>
  column.label || timeZoneLabel(zoneOf(column), timeAt(day, DAY_MINUTES / 2))
