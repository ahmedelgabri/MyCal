import { hasText } from './text'
import type { CalendarEvent } from './types'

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

const NON_MEETING_PREFIXES = ['support.', 'status.', 'docs.', 'blog.', 'help.']

export function meetingApp(url: string): MeetingApp | undefined {
  if (!URL.canParse(url)) return undefined
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') return undefined
  const { hostname } = parsed
  if (NON_MEETING_PREFIXES.some((prefix) => hostname.startsWith(prefix))) return undefined
  return APPS.find(({ hosts }) => hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`)))?.app
}

const URLS = /https:\/\/[^\s<>"')\]}]+/giu
const TRAILING_PUNCTUATION = /[.,;:!?]+$/u

const cleanExtractedUrl = (raw: string): string => raw.replaceAll('&amp;', '&').replace(TRAILING_PUNCTUATION, '')

/**
 * The event's meeting link: the one Google attached, or else the first link to a known meeting app in the
 * location or description, where Zoom and Teams invitations usually put theirs.
 */
export function meetingLink(
  event: Pick<CalendarEvent, 'videoUrl' | 'location' | 'description'>,
): MeetingLink | undefined {
  const attached = event.videoUrl?.trim()
  if (hasText(attached) && URL.canParse(attached)) {
    const parsed = new URL(attached)
    if (parsed.protocol === 'https:' && parsed.username === '' && parsed.password === '') {
      return { url: parsed.href, app: meetingApp(parsed.href) }
    }
  }
  const text = `${event.location ?? ''} ${event.description ?? ''}`
  for (const [raw] of text.matchAll(URLS)) {
    const url = cleanExtractedUrl(raw)
    const app = meetingApp(url)
    if (app) return { url, app }
  }
  return undefined
}
