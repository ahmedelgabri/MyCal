/**
 * Source IDs are `<account id>/<calendar id>` for accounts, `mac:<calendar id>` for this Mac and
 * `ics:<id>` for a calendar subscribed to by its link.
 */
export const isMacSource = (sourceId: string): boolean => sourceId.startsWith('mac:')

/** A calendar read from a link is a copy its owner publishes: MyCal can show it and never change it. */
export const isFeedSource = (sourceId: string): boolean => sourceId.startsWith('ics:')

const accountOf = (sourceId: string): string => sourceId.slice(0, sourceId.indexOf('/'))

/**
 * An event can move between calendars of one Google account, or between calendars on this Mac.
 * Moving it anywhere else would mean copying it, which drops its guests and meeting link.
 */
export function canMoveBetween(from: string, to: string): boolean {
  if (from === to || isFeedSource(from) || isFeedSource(to)) return false
  if (isMacSource(from) || isMacSource(to)) return isMacSource(from) && isMacSource(to)
  return accountOf(from) === accountOf(to)
}
