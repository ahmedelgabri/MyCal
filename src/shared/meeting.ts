import { hasText } from './text'
import type { CalendarEvent } from './types'

export interface MeetingApp {
  name: string
  /** Close to the app's brand color, for the join button. */
  color: string
}

/** What a meeting room's device asks for to join the meeting. */
interface MeetingId {
  /** What the app calls it: Google Meet has a code, the others an ID. */
  label: 'Code' | 'ID'
  /** As the app writes it, with spaces between the groups of digits. */
  value: string
}

/** The meeting's ID and passcode, when its link or invitation gives them. */
interface MeetingAccess {
  id?: MeetingId
  passcode?: string
}

export interface MeetingLink extends MeetingAccess {
  url: string
  app: MeetingApp | undefined
}

const MEET_CODE = /^\/([a-z]{3}-[a-z]{4}-[a-z]{3})$/iu
const ZOOM_ID = /^\/[jw]\/(\d{9,11})$/u
const TEAMS_ID = /^\/meet\/(\d{9,})$/u
const INVITATION_ID = /Meeting ID:?[ \u00A0]*(\d[\d \u00A0]{7,}\d)/iu
const INVITATION_PASSCODE = /\bPass(?:code|word):[ \u00A0]*([^\s<]+)/iu

/** Zoom writes a 9-digit ID as 3 3 3, a 10-digit one as 3 3 4, and an 11-digit one as 3 4 4. */
const zoomGroups = (digits: string): string => digits.replace(/^(\d{3})(\d{3,4}?)(\d{3,4})$/u, '$1 $2 $3')
/** Teams writes its IDs in groups of three. */
const teamsGroups = (digits: string): string => digits.replaceAll(/(\d{3})(?=\d)/gu, '$1 ')

/** The ID and passcode written in the invitation, which may be HTML, as Zoom and Teams write them. */
function invitationAccess(invitation: string): MeetingAccess {
  const text = invitation.replaceAll(/<[^>]*>/gu, ' ').replaceAll('&nbsp;', ' ')
  const id = INVITATION_ID.exec(text)?.[1]?.replaceAll(/[ \u00A0]+/gu, ' ')
  const passcode = INVITATION_PASSCODE.exec(text)?.[1]
  return {
    ...(id === undefined ? {} : { id: { label: 'ID', value: id } }),
    ...(passcode === undefined ? {} : { passcode }),
  }
}

/**
 * Meeting apps by host. A host matches itself and its subdomains, such as `us02web.zoom.us`. `access` finds the
 * ID and passcode in the link, or else in the invitation: the event's location and description.
 */
const APPS: { hosts: string[]; app: MeetingApp; access?: (link: URL, invitation: string) => MeetingAccess }[] = [
  {
    hosts: ['meet.google.com'],
    app: { name: 'Google Meet', color: '#00897b' },
    access: (link) => {
      const code = MEET_CODE.exec(link.pathname)?.[1]
      return code === undefined ? {} : { id: { label: 'Code', value: code.toLowerCase() } }
    },
  },
  {
    hosts: ['zoom.us', 'zoom.com'],
    app: { name: 'Zoom', color: '#0b5cff' },
    // The link's `pwd` is not the passcode a room asks for; only the invitation has that.
    access: (link, invitation) => {
      const digits = ZOOM_ID.exec(link.pathname)?.[1]
      const written = invitationAccess(invitation)
      return digits === undefined ? written : { ...written, id: { label: 'ID', value: zoomGroups(digits) } }
    },
  },
  {
    hosts: ['teams.microsoft.com', 'teams.live.com'],
    app: { name: 'Microsoft Teams', color: '#5b5fc7' },
    // Only the newer links, `/meet/<ID>?p=<passcode>`, have them; the older ones are only in the invitation.
    access: (link, invitation) => {
      const digits = TEAMS_ID.exec(link.pathname)?.[1]
      if (digits === undefined) return invitationAccess(invitation)
      const passcode = link.searchParams.get('p')
      return { id: { label: 'ID', value: teamsGroups(digits) }, ...(passcode === null ? {} : { passcode }) }
    },
  },
  { hosts: ['webex.com'], app: { name: 'Webex', color: '#049fd9' } },
  { hosts: ['whereby.com'], app: { name: 'Whereby', color: '#6a5acd' } },
  { hosts: ['facetime.apple.com'], app: { name: 'FaceTime', color: '#34c759' } },
]

const NON_MEETING_PREFIXES = ['support.', 'status.', 'docs.', 'blog.', 'help.']

function knownApp(url: string): (typeof APPS)[number] | undefined {
  if (!URL.canParse(url)) return undefined
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') return undefined
  const { hostname } = parsed
  if (NON_MEETING_PREFIXES.some((prefix) => hostname.startsWith(prefix))) return undefined
  return APPS.find(({ hosts }) => hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`)))
}

export const meetingApp = (url: string): MeetingApp | undefined => knownApp(url)?.app

function linkTo(url: string, invitation: string): MeetingLink {
  const known = knownApp(url)
  return { url, app: known?.app, ...known?.access?.(new URL(url), invitation) }
}

const URLS = /https:\/\/[^\s<>"')\]}]+/giu
const TRAILING_PUNCTUATION = /[.,;:!?]+$/u

const cleanExtractedUrl = (raw: string): string => raw.replaceAll('&amp;', '&').replace(TRAILING_PUNCTUATION, '')

/**
 * The event's meeting link: the one Google attached, or else the first link to a known meeting app in the
 * location or description, where Zoom and Teams invitations usually put theirs. With it, the meeting's ID and
 * passcode, for joining from a room.
 */
export function meetingLink(
  event: Pick<CalendarEvent, 'videoUrl' | 'location' | 'description'>,
): MeetingLink | undefined {
  const invitation = `${event.location ?? ''} ${event.description ?? ''}`
  const attached = event.videoUrl?.trim()
  if (hasText(attached) && URL.canParse(attached)) {
    const parsed = new URL(attached)
    if (parsed.protocol === 'https:' && parsed.username === '' && parsed.password === '') {
      return linkTo(parsed.href, invitation)
    }
  }
  for (const [raw] of invitation.matchAll(URLS)) {
    const url = cleanExtractedUrl(raw)
    if (meetingApp(url)) return linkTo(url, invitation)
  }
  return undefined
}
