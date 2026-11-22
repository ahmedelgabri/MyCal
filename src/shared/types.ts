/** Calendar providers MyCal signs in to. Calendars on this Mac come through EventKit instead. */
export type Provider = 'google'

export interface Account {
  id: string
  provider: Provider
  email: string
}

export interface AccountCalendar {
  /** Source ID used on events: `<account id>/<provider calendar id>`. */
  id: string
  title: string
  /** The color set in the provider, when it has one. */
  color?: string
  /** False for calendars shared read-only and for subscriptions. */
  writable: boolean
  /** The account's main calendar; Google only allows out of office, focus time and working locations there. */
  primary?: boolean
  /**
   * Another person's calendar, looked up by its address through this account. `saved` is false for one
   * that is shown until MyCal quits.
   */
  person?: { saved: boolean }
}

export interface AccountWithCalendars extends Account {
  calendars: AccountCalendar[]
  /** The provider no longer accepts MyCal's sign-in for this account; the user must sign in again. */
  needsSignIn?: true
  /** MyCal may read this account's contacts, to suggest guests. */
  contacts?: true
}

/** What a link gives, read before it is added as a calendar. */
export interface FeedPreview {
  /** The calendar's own name, or the host of the link when it has none. */
  title: string
  /** How many events it has in the year from now. */
  events: number
  /** The start of the first of them: a day for an all-day event, otherwise an instant. */
  next?: string
}

/** A calendar MyCal reads from a link to an iCalendar feed. Read only. */
export interface CalendarFeed {
  /** Its source ID, `ics:<id>`. */
  id: string
  title: string
  color?: string
  /** Where the link points, without the secret part of the link. */
  host: string
  /** Why the last fetch failed; the events shown are then from the fetch before. */
  error?: string
}

/** A person MyCal can suggest as a guest. */
export interface Contact {
  email: string
  name?: string
}

export interface AccountsResult {
  accounts: AccountWithCalendars[]
  errors: SourceError[]
}

export interface CalendarEvent {
  id: string
  /**
   * The event's iCalendar UID: the same on every calendar that has a copy of it, such as each guest's.
   * The occurrences of a series share one.
   */
  uid?: string
  /** The account or Mac calendar the event comes from. Drives color and visibility. */
  sourceId: string
  title: string
  /** ISO 8601 instant for timed events, `YYYY-MM-DD` for all-day events. */
  start: string
  end: string
  allDay: boolean
  /** False for events marked free; they do not block time. */
  busy: boolean
  /** The user's answer to an invitation. Unset when the user is not on the guest list. */
  response?: InviteResponse
  /** The people invited, the user included. Unset for an event without guests. */
  guests?: Guest[]
  /** An occurrence of a recurring series. */
  recurring: boolean
  /** When to alert before the start, in minutes, as set at the account. Unset for no alert. */
  reminders?: number[]
  /** A change made in MyCal that the account has not confirmed yet: it is on its way, or waits for a connection. */
  pending?: boolean
  /** False when the calendar is read-only or someone else organizes the event. */
  editable: boolean
  /** An invitation on a calendar of the user's: it cannot be changed, but it can be taken off this calendar. */
  deletable?: true
  /**
   * Someone else organizes the event and lets guests change it. Google only takes such a change in
   * Google Calendar itself: one sent by an app stays on the guest's own copy.
   */
  guestsCanModify?: true
  location?: string
  description?: string
  /** Opens the event in Google Calendar. */
  url?: string
  videoUrl?: string
  /** The event's own color, when the provider lets an event override its calendar's color. */
  color?: string
  /** Out of office or focus time, shown as a badge. */
  kind?: 'outOfOffice' | 'focusTime'
  /** Set on Google working location entries ("Home", an office). Shown as a label, not as an event. */
  workingLocation?: WorkingLocation
  /** Set when MyCal created this event as a block for another event. */
  blockOf?: EventKey
  /** Blocks MyCal created for this event on other calendars. */
  blocks?: BlockRef[]
}

/** An OAuth client from a Google Cloud project: what MyCal signs in to Google with. */
export interface GoogleClient {
  id: string
  secret: string
}

/**
 * Where the Google client comes from: entered by the user, built into this build, or not there yet.
 * `clientId` is the user's own, to show when they change it; the secret never leaves the main process.
 */
export interface GoogleClientStatus {
  source: 'saved' | 'built-in' | 'none'
  clientId: string
}

export interface Guest {
  email: string
  name?: string
  response: InviteResponse
  /** The user. */
  self?: boolean
  organizer?: boolean
}

/** A guest's answer to an invitation; `pending` is no answer yet. */
export type InviteResponse = 'pending' | 'accepted' | 'maybe' | 'declined'

/** An answer the user can give. */
export type InviteReply = Exclude<InviteResponse, 'pending'>

export type WorkingLocation = 'home' | 'office' | 'other'

/** A day's new working location; offices and other places carry a name, like "Amsterdam office". */
export interface WorkingLocationChange {
  kind: WorkingLocation
  label?: string
}

/** Identifies one event (or occurrence) across sources. */
export interface EventKey {
  sourceId: string
  id: string
}

/** "busy" hides the details on the other calendar; "details" copies title, location and description. */
export type BlockMode = 'busy' | 'details'

/** A block MyCal made of an event on another calendar, and what it shows. */
export interface BlockRef extends EventKey {
  mode: BlockMode
}

/** What can be written to an event. Dates follow CalendarEvent: instants, or `YYYY-MM-DD` when all-day. */
export interface EventFields {
  title: string
  start: string
  end: string
  allDay: boolean
  busy: boolean
  location?: string
  description?: string
  /** Set when creating one of Google's special event types; a plain event has none. */
  special?: SpecialEvent
  /**
   * How the event repeats from now on: a rule makes it a series or changes its series' rule, and null
   * makes a series stop repeating. Left out, the event keeps what it has.
   */
  repeat?: RepeatRule | null
  /** Mail addresses of the people invited, without the user. Google calendars only. */
  guests?: string[]
  /** False keeps Google from emailing the guests about this change. */
  notifyGuests?: boolean
}

export type RepeatUnit = 'day' | 'week' | 'month' | 'year'

/** How an event repeats: every `interval` units, from its own start. */
export interface RepeatRule {
  unit: RepeatUnit
  interval: number
  /** For weeks: the days it falls on, 0 for Sunday as in Date.getDay(). Without them, the start's weekday. */
  weekdays?: number[]
  /** For months: a weekday of a week of the month, such as the second Tuesday; week -1 is the last. Without it, the start's day of the month. */
  monthly?: { week: number; weekday: number }
  /** The last day it may fall on, `YYYY-MM-DD`. */
  until?: string
  /** How many times it happens in all. */
  count?: number
}

/** Which meetings Google declines for the user during out of office or focus time. */
export type AutoDecline = 'none' | 'new' | 'all'

/** Google's event types besides a plain event. They exist only on an account's main calendar. */
export type SpecialEvent =
  | { kind: 'outOfOffice'; autoDecline: AutoDecline; declineMessage?: string }
  | { kind: 'focusTime'; autoDecline: AutoDecline; declineMessage?: string; doNotDisturb: boolean }
  | { kind: 'workingLocation'; location: WorkingLocationChange }

/**
 * How an existing event repeats, for the edit form: its rule, `other` for a rule the form cannot show
 * (it is then left as it is), or null for an event that does not repeat.
 */
export type CurrentRepeat = RepeatRule | 'other' | null

/** For an occurrence of a recurring event: change just it, or the whole series. */
export type EditScope = 'this' | 'all'

export interface EventChange {
  sourceId: string
  id: string
  /** The event as it was before the change; locates EventKit occurrences and shifts series. */
  previous: EventFields
  fields: EventFields
  scope: EditScope
}

export interface SourceError {
  sourceId: string
  message: string
}

export interface EventsResult {
  events: CalendarEvent[]
  errors: SourceError[]
}

/**
 * Whether MyCal reaches the calendar accounts. `offline` is no connection; `error` is an answer that was
 * a refusal, such as an expired sign-in. In both, MyCal shows the events it holds on this Mac.
 */
export interface SyncStatus {
  state: 'ok' | 'offline' | 'error'
  /** When an account last answered, as a timestamp; null if none has since MyCal started. */
  lastSuccess: number | null
  /** What went wrong, in words for the user. Empty when `state` is `ok`. */
  message: string
}

/** Where this Mac is, to about 11 km, when macOS lets MyCal know. Used only for the sky's sunrise and sunset. */
export interface MacPlace {
  access: MacAccess
  latitude?: number
  longitude?: number
}

export type MacAccess = 'granted' | 'notDetermined' | 'writeOnly' | 'denied' | 'unsupported'

/** A calendar from macOS Calendar (iCloud, Exchange, local and so on), read through EventKit. */
export interface MacCalendar {
  /** Source ID used on events, `mac:<EventKit calendar identifier>`. */
  id: string
  title: string
  /** The account it belongs to in macOS Calendar, such as "iCloud". */
  account: string
  color: string
  writable: boolean
}

export interface MacCalendars {
  access: MacAccess
  calendars: MacCalendar[]
}

/** A native right-click menu, built by the renderer and shown by the main process. */
export type ContextMenuItem =
  | { separator: true }
  /** The name of the items that follow it, such as "Going?". */
  | { heading: true; label: string }
  | {
      id: string
      label: string
      enabled?: boolean
      submenu?: ContextMenuItem[]
      /** What the item does, as a picture before its name. */
      icon?: MenuIcon
      /** It removes something: drawn in the color of an error. */
      danger?: true
      /** The one of a group that holds now; it gets a check mark. */
      checked?: boolean
    }

export type MenuIcon = 'edit' | 'duplicate' | 'calendar' | 'trash' | 'video' | 'link' | 'plus'

/** A calendar offered in a picker, such as where to create, move or block an event. */
export interface CalendarChoice {
  sourceId: string
  label: string
  color: string
  /** New events here can be out of office, focus time or a working location. */
  specialTypes?: boolean
}

/** What the main process needs to know to show notifications, also while no window is open. */
/** A release that is newer than the MyCal that runs. */
export interface Update {
  version: string
  /** The release's page, with what changed and the download. */
  url: string
  /** The command that upgrades MyCal, when it was installed with Homebrew. */
  command?: string
}

export interface NotificationPrefs {
  enabled: boolean
  /** Source IDs of the calendars that stay quiet. */
  muted: readonly string[]
  use24Hour: boolean
}

/** An event read from an .ics file: what the import shows, and what it writes to a calendar. */
export interface ImportedEvent {
  uid: string
  title: string
  /** As in CalendarEvent: instants, or `YYYY-MM-DD` when all-day. */
  start: string
  end: string
  allDay: boolean
  busy: boolean
  location?: string
  description?: string
  /** The time zone the file gives the start. A series needs it to keep its hour across a clock change. */
  timeZone?: string
  /** How many people the file invites. They are shown, not copied. */
  guests: number
  organizer?: string
  series?: ImportedSeries
}

export interface ImportedSeries {
  /** The RRULE and RDATE lines as the file has them. */
  lines: string[]
  /** The rule as MyCal's forms know it, or null for one they cannot show. A calendar on this Mac takes only these. */
  rule: RepeatRule | null
  /** How many times it happens, and the start of its last time. Neither for a series with no end. */
  count?: number
  last?: string
  /** The starts of the times the file leaves out, or moved to another time. */
  skipped: string[]
  /** How many of those were moved; each moved one is an event of its own in the file. */
  moved: number
}

export interface ImportFile {
  name: string
  events: ImportedEvent[]
}

export interface ImportResult {
  imported: number
  /** The events no calendar took, each with the reason. */
  failed: { title: string; message: string }[]
}
