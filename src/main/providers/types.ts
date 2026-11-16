import type { CalendarEvent } from '../../shared/types'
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
  fetchEvents(accessToken: string, calendar: RemoteCalendar, sourceId: string, range: TimeRange): Promise<CalendarEvent[]>
}

export function requireEnv(name: string, value: string | undefined): string {
  if (!value) throw new Error(`${name} is not set. Add it to .env.local (see README).`)
  return value
}

export async function getJson<T>(url: string, accessToken: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}`, ...headers } })
  if (!res.ok) {
    throw new Error(`GET ${new URL(url).pathname} failed with ${res.status}: ${await res.text()}`)
  }
  return (await res.json()) as T
}
