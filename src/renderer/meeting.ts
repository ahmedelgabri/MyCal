import { hasText } from '../shared/text'
import type { CalendarEvent } from '../shared/types'

export interface MeetingApp {
  name: string
  /** Close to the app's brand color, for the join button. */
  color: string
}

export interface MeetingLink {
  url: string
  app: MeetingApp | undefined
}

/** Meeting apps by host. A host matches itself and its subdomains, such as `us02web.zoom.us`. */
const APPS: { hosts: string[]; app: MeetingApp }[] = [
  { hosts: ['meet.google.com'], app: { name: 'Google Meet', color: '#00897b' } },
  { hosts: ['zoom.us', 'zoom.com'], app: { name: 'Zoom', color: '#0b5cff' } },
  { hosts: ['teams.microsoft.com', 'teams.live.com'], app: { name: 'Microsoft Teams', color: '#5b5fc7' } },
  { hosts: ['webex.com'], app: { name: 'Webex', color: '#049fd9' } },
  { hosts: ['whereby.com'], app: { name: 'Whereby', color: '#6a5acd' } },
  { hosts: ['facetime.apple.com'], app: { name: 'FaceTime', color: '#34c759' } },
]

export function meetingApp(url: string): MeetingApp | undefined {
  if (!URL.canParse(url)) return undefined
  const { hostname } = new URL(url)
  return APPS.find(({ hosts }) => hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`)))?.app
}

const URLS = /https:\/\/[^\s<>"')]+/gu

/**
 * The event's meeting link: the one Google attached, or else the first link to a known meeting app in the
 * location or description, where Zoom and Teams invitations usually put theirs.
 */
export function meetingLink(
  event: Pick<CalendarEvent, 'videoUrl' | 'location' | 'description'>,
): MeetingLink | undefined {
  if (hasText(event.videoUrl)) return { url: event.videoUrl, app: meetingApp(event.videoUrl) }
  const text = `${event.location ?? ''} ${event.description ?? ''}`
  for (const [url] of text.matchAll(URLS)) {
    const app = meetingApp(url)
    if (app) return { url, app }
  }
  return undefined
}
