/** Source IDs are `<account id>/<calendar id>` for accounts and `mac:<calendar id>` for this Mac. */
export const isMacSource = (sourceId: string): boolean => sourceId.startsWith('mac:')

const accountOf = (sourceId: string): string => sourceId.slice(0, sourceId.indexOf('/'))

/**
 * An event can move between calendars of one Google account, or between calendars on this Mac.
 * Moving it anywhere else would mean copying it, which drops its guests and meeting link.
 */
export function canMoveBetween(from: string, to: string): boolean {
  if (from === to) return false
  if (isMacSource(from) || isMacSource(to)) return isMacSource(from) && isMacSource(to)
  return accountOf(from) === accountOf(to)
}
