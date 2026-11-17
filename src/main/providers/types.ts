import { hasText } from '../../shared/text'
import type { CalendarEvent, EditScope, EventChange, EventFields, WorkingLocationChange } from '../../shared/types'
import type { OAuthClient } from '../oauth/oauth'

export interface TimeRange {
  start: Date
  end: Date
}

/** A calendar as the provider names it, before it gets a source ID. */
export interface RemoteCalendar {
  id: string
  title: string
  color?: string
  writable: boolean
}

export interface ProviderAdapter {
  oauthClient(): OAuthClient
  emailFromClaims(claims: Record<string, unknown>): string
  listCalendars(accessToken: string): Promise<RemoteCalendar[]>
  fetchEvents(
    accessToken: string,
    calendar: RemoteCalendar,
    sourceId: string,
    range: TimeRange,
  ): Promise<CalendarEvent[]>
  createEvent(
    accessToken: string,
    calendar: RemoteCalendar,
    sourceId: string,
    fields: EventFields,
  ): Promise<CalendarEvent>
  updateEvent(accessToken: string, calendarId: string, change: EventChange): Promise<void>
  deleteEvent(accessToken: string, calendarId: string, eventId: string, scope: EditScope): Promise<void>
  setCalendarColor(accessToken: string, calendarId: string, color: string): Promise<void>
  setWorkingLocation(
    accessToken: string,
    calendarId: string,
    eventId: string,
    change: WorkingLocationChange,
  ): Promise<void>
  /** Moves an event to another calendar of the same account; it keeps its ID. */
  moveEvent(accessToken: string, calendarId: string, eventId: string, targetCalendarId: string): Promise<void>
}

export function requireEnv(name: string, value: string | undefined): string {
  if (!hasText(value)) throw new Error(`${name} is not set. Add it to .env.local (see README).`)
  return value
}

/** Sends a JSON request; returns the parsed body, or undefined for 204 No Content. */
export async function sendJson<T>(
  method: 'POST' | 'PATCH' | 'DELETE',
  url: string,
  accessToken: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T | undefined> {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    throw new Error(`${method} ${new URL(url).pathname} failed with ${res.status}: ${await res.text()}`)
  }
  return res.status === 204 ? undefined : ((await res.json()) as T)
}

/** Like sendJson for requests that must answer with a body, such as creating an event. */
export async function postJson<T>(
  url: string,
  accessToken: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const result = await sendJson<T>('POST', url, accessToken, body, headers)
  if (result === undefined) throw new Error(`POST ${new URL(url).pathname} returned no content`)
  return result
}

export interface Page<T> {
  items: T[]
  /** Cursor for the next page; absent or empty on the last one. */
  next?: string
}

/** Follows page cursors to the end. Pages are sequential: each needs the previous one's cursor. */
export async function collectPages<T>(load: (cursor?: string) => Promise<Page<T>>, cursor?: string): Promise<T[]> {
  const page = await load(cursor)
  if (!hasText(page.next)) return page.items
  return [...page.items, ...(await collectPages(load, page.next))]
}

export async function getJson<T>(url: string, accessToken: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}`, ...headers } })
  if (!res.ok) {
    throw new Error(`GET ${new URL(url).pathname} failed with ${res.status}: ${await res.text()}`)
  }
  return (await res.json()) as T
}
