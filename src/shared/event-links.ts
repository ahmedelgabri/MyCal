import { COMMAND } from './channel'
import type { CalendarEvent } from './types'

/** Where a link to one event in MyCal points: the calendar, the event, and its start, for a series. */
export interface EventLink {
  sourceId: string
  id: string
  start: string
}

/** A link that opens this event in MyCal, for other apps such as Raycast or a menu bar tool. */
export function eventLink(event: Pick<CalendarEvent, 'sourceId' | 'id' | 'start'>): string {
  return `${COMMAND}://event?${new URLSearchParams({ source: event.sourceId, id: event.id, start: event.start }).toString()}`
}

/** What a link points to, or null when it is no MyCal event link. The link comes from outside MyCal. */
export function readEventLink(url: string): EventLink | null {
  if (!URL.canParse(url)) return null
  const parsed = new URL(url)
  if (parsed.protocol !== `${COMMAND}:` || parsed.hostname !== 'event') return null
  const sourceId = parsed.searchParams.get('source') ?? ''
  const id = parsed.searchParams.get('id') ?? ''
  const start = parsed.searchParams.get('start') ?? ''
  if (sourceId === '' || id === '' || Number.isNaN(Date.parse(start))) return null
  return { sourceId, id, start }
}
