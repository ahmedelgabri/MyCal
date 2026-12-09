/**
 * @file A source ID names one calendar: `<account id>/<calendar id>` for an account, `ics:<id>` for a
 * calendar subscribed to by its link, and `mac:<calendar id>` for this Mac, until those go (#233).
 */
import type { CalendarEvent, Provider } from './types'

/** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
export const isMacSource = (sourceId: string): boolean => sourceId.startsWith('mac:')

/** A calendar read from a link is a copy its owner publishes: MyCal can show it and never change it. */
export const isFeedSource = (sourceId: string): boolean => sourceId.startsWith('ics:')

export const isICloudSource = (sourceId: string): boolean => sourceId.startsWith('icloud:')

/** A calendar of a Google account; only these have rooms. */
export const isGoogleSource = (sourceId: string): boolean => sourceId.startsWith('google:')

/** The color of a calendar that has none of its own and none from MyCal's palette. */
export const FALLBACK_COLOR = '#8e8e93'

export const PROVIDER_LABELS = { google: 'Google', icloud: 'iCloud' } satisfies Record<Provider, string>

export const canReplyTo = (event: CalendarEvent): boolean =>
  event.response !== undefined &&
  !isMacSource(event.sourceId) &&
  (isICloudSource(event.sourceId) ? event.replyable === true : event.replyable !== false)

/** The account a calendar of an account belongs to: its source ID up to the slash. */
export const accountOf = (sourceId: string): string => {
  const slash = sourceId.indexOf('/')
  return slash === -1 ? '' : sourceId.slice(0, slash)
}

/**
 * Moves stay within one account or within calendars on this Mac. The caller must still check permissions.
 * Moving elsewhere would mean copying the event, which drops its guests and meeting link.
 */
export function canMoveBetween(from: string, to: string): boolean {
  if (from === to || isFeedSource(from) || isFeedSource(to)) return false
  if (isMacSource(from) || isMacSource(to)) return isMacSource(from) && isMacSource(to)
  const account = accountOf(from)
  return account !== '' && account === accountOf(to)
}
