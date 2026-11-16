import type { CalendarEvent, EditScope, EventChange, EventFields } from '../../shared/types'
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
  /** Absent when the provider cannot store an arbitrary color; the app then keeps it locally. */
  setCalendarColor?(accessToken: string, calendarId: string, color: string): Promise<void>
}

export function requireEnv(name: string, value: string | undefined): string {
  if (!value) throw new Error(`${name} is not set. Add it to .env.local (see README).`)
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

export async function getJson<T>(url: string, accessToken: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}`, ...headers } })
  if (!res.ok) {
    throw new Error(`GET ${new URL(url).pathname} failed with ${res.status}: ${await res.text()}`)
  }
  return (await res.json()) as T
}
