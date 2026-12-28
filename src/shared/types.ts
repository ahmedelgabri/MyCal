import { Schema } from 'effect'

export const SecondaryCalendarSchema = Schema.Literals([
  'islamic-umalqura',
  'islamic-civil',
  'hebrew',
  'persian',
  'chinese',
])
export type SecondaryCalendar = typeof SecondaryCalendarSchema.Type
export const HijriLanguageSchema = Schema.Literals(['en-GB', 'ar'])
export type HijriLanguage = typeof HijriLanguageSchema.Type

export const SecondaryDateSchema = Schema.Struct({
  day: Schema.String,
  monthDay: Schema.String,
  month: Schema.String,
  year: Schema.String,
  full: Schema.String,
})
export type SecondaryDate = typeof SecondaryDateSchema.Type

/*
 * The types the window sends the main process are Schemas, so the main process checks each request's
 * arguments (`REQUEST_ARGS` in api.ts) against the same definition the types come from.
 */

/** A list as the window sends it. */
const List = <S extends Schema.Top>(item: S): Schema.mutable<Schema.$Array<S>> => Schema.mutable(Schema.Array(item))

/** Calendar providers MyCal signs in to. Calendars on this Mac come through EventKit instead. */
export const ProviderSchema = Schema.Literals(['google', 'icloud'])
export type Provider = typeof ProviderSchema.Type

export const AccountSchema = Schema.Struct({ id: Schema.String, provider: ProviderSchema, email: Schema.String })
export type Account = typeof AccountSchema.Type

export interface AccountCalendar {
  /** Source ID used on events: `<account id>/<provider calendar id>`. */
  id: string
  title: string
  /** The color set in the provider, when it has one. */
  color?: string
  /** False for calendars shared read-only and for subscriptions. */
  writable: boolean
  canInvite?: boolean
  canMove?: boolean
  canAddMeet?: boolean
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

/** A place to offer for an event's location: one the user's events had before, or one a map found. */
export interface PlaceSuggestion {
  name: string
  address?: string
  from: 'past' | 'maps'
}

/** A person MyCal can suggest as a guest. */
export const ContactSchema = Schema.Struct({ email: Schema.String, name: Schema.optional(Schema.String) })
export type Contact = typeof ContactSchema.Type

export interface AccountsResult {
  accounts: AccountWithCalendars[]
  errors: SourceError[]
}

/** An OAuth client from a Google Cloud project: what MyCal signs in to Google with. */
export const GoogleClientSchema = Schema.Struct({ id: Schema.String, secret: Schema.String })
export type GoogleClient = typeof GoogleClientSchema.Type

/**
 * Where the Google client comes from: entered by the user, built into this build, or not there yet.
 * `clientId` is the user's own, to show when they change it; the secret never leaves the main process.
 */
export interface GoogleClientStatus {
  source: 'saved' | 'built-in' | 'none'
  clientId: string
}

/** An answer the user can give. */
export const InviteReplySchema = Schema.Literals(['accepted', 'maybe', 'declined'])
export type InviteReply = typeof InviteReplySchema.Type

/** A guest's answer to an invitation; `pending` is no answer yet. */
const InviteResponseSchema = Schema.Union([Schema.Literal('pending'), InviteReplySchema])
export type InviteResponse = typeof InviteResponseSchema.Type

const GuestSchema = Schema.Struct({
  email: Schema.String,
  name: Schema.optional(Schema.String),
  response: InviteResponseSchema,
  /** The user. */
  self: Schema.optional(Schema.Boolean),
  organizer: Schema.optional(Schema.Boolean),
})
export type Guest = typeof GuestSchema.Type

/**
 * A room booked for an event. Google keeps it as a guest marked as a resource: it says yes when the room
 * is booked for that time, and no when it is taken.
 */
const RoomRefSchema = Schema.Struct({ email: Schema.String, name: Schema.String })
export type RoomRef = typeof RoomRefSchema.Type
const RoomSchema = Schema.Struct({ ...RoomRefSchema.fields, response: InviteResponseSchema })
export type Room = typeof RoomSchema.Type

/** A room to offer for an event, and whether it is free at the event's time; unknown when Google did not say. */
export interface RoomSuggestion extends RoomRef {
  free?: boolean
}

const WorkingLocationSchema = Schema.Literals(['home', 'office', 'other'])
export type WorkingLocation = typeof WorkingLocationSchema.Type

/** A day's new working location; offices and other places carry a name, like "Amsterdam office". */
export const WorkingLocationChangeSchema = Schema.Struct({
  kind: WorkingLocationSchema,
  label: Schema.optional(Schema.String),
})
export type WorkingLocationChange = typeof WorkingLocationChangeSchema.Type

/** Identifies one event (or occurrence) across sources. */
export const EventKeySchema = Schema.Struct({ sourceId: Schema.String, id: Schema.String })
export const EventIntentSchema = Schema.Struct({ ...EventKeySchema.fields, revision: Schema.optional(Schema.String) })
export type EventIntent = typeof EventIntentSchema.Type
export type EventKey = typeof EventKeySchema.Type

/** "busy" hides the details on the other calendar; "details" copies title, location and description. */
export const BlockModeSchema = Schema.Literals(['busy', 'details'])
export type BlockMode = typeof BlockModeSchema.Type

/**
 * Why MyCal does not update a block now. `changed`: it was changed so that MyCal leaves it alone, such as
 * by a guest added to it. `failing`: MyCal tried several times and could not.
 */
const BlockStopSchema = Schema.Literals(['changed', 'failing'])
export type BlockStop = typeof BlockStopSchema.Type
/** A block MyCal made of an event on another calendar, and what it shows. */
const BlockRefSchema = Schema.Struct({
  ...EventKeySchema.fields,
  mode: BlockModeSchema,
  stopped: Schema.optional(BlockStopSchema),
})
export type BlockRef = typeof BlockRefSchema.Type

export const CalendarEventSchema = Schema.Struct({
  id: Schema.String,
  /**
   * The event's iCalendar UID: the same on every calendar that has a copy of it, such as each guest's.
   * The occurrences of a series share one.
   */
  uid: Schema.optional(Schema.String),
  /** The account or Mac calendar the event comes from. Drives color and visibility. */
  sourceId: Schema.String,
  title: Schema.String,
  /** ISO 8601 instant for timed events, `YYYY-MM-DD` for all-day events. */
  start: Schema.String,
  end: Schema.String,
  allDay: Schema.Boolean,
  /** False for events marked free; they do not block time. */
  busy: Schema.Boolean,
  /** The user's answer to an invitation. Unset when the user is not on the guest list. */
  response: Schema.optional(InviteResponseSchema),
  /** The people invited, the user included. Unset for an event without guests. */
  guests: Schema.optional(List(GuestSchema)),
  /** The rooms booked for it, apart from the guests. Unset for an event without rooms. */
  rooms: Schema.optional(List(RoomSchema)),
  /** An occurrence of a recurring series. */
  recurring: Schema.Boolean,
  /** When to alert before the start, in minutes, as set at the account. Unset for no alert. */
  reminders: Schema.optional(List(Schema.Number)),
  /** A change made in MyCal that the account has not confirmed yet: it is on its way, or waits for a connection. */
  pending: Schema.optional(Schema.Boolean),
  /** False when the calendar is read-only or someone else organizes the event. */
  editable: Schema.Boolean,
  /** An invitation on a calendar of the user's: it cannot be changed, but it can be taken off this calendar. */
  deletable: Schema.optional(Schema.Boolean),
  /** On a block changed elsewhere: the user organizes it, so deleting it can email its guests. */
  blockOrganizer: Schema.optional(Schema.Literal(true)),
  /** When only one delete scope is permitted. */
  deleteScope: Schema.optional(Schema.Literals(['this', 'all'])),
  /** A provider-specific version of the resource the user saw. */
  revision: Schema.optional(Schema.String),
  /** When present, schedule replies require explicit provider permission. */
  replyable: Schema.optional(Schema.Boolean),
  scheduling: Schema.optional(Schema.Boolean),
  movable: Schema.optional(Schema.Boolean),
  /**
   * Someone else organizes the event and lets guests change it. Google only takes such a change in
   * Google Calendar itself: one sent by an app stays on the guest's own copy.
   */
  guestsCanModify: Schema.optional(Schema.Literal(true)),
  location: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  /** Opens the event in Google Calendar. */
  url: Schema.optional(Schema.String),
  videoUrl: Schema.optional(Schema.String),
  /** The event's own color, when the provider lets an event override its calendar's color. */
  color: Schema.optional(Schema.String),
  /** Out of office or focus time, shown as a badge. */
  kind: Schema.optional(Schema.Literals(['outOfOffice', 'focusTime'])),
  /** Set on Google working location entries ("Home", an office). Shown as a label, not as an event. */
  workingLocation: Schema.optional(WorkingLocationSchema),
  /**
   * The MyCal tag stored on the event, by field (`v`, `kind`, `cal`, …), as the provider keeps it. The
   * main process reads it to know blocks made on any Mac; see `src/main/engine/tag.ts`.
   */
  tag: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  /** Set when MyCal created this event as a block for another event. */
  blockOf: Schema.optional(EventKeySchema),
  /** Set on a block MyCal does not update now. */
  blockStopped: Schema.optional(BlockStopSchema),
  /** Blocks MyCal created for this event on other calendars. */
  blocks: Schema.optional(List(BlockRefSchema)),
})
export type CalendarEvent = typeof CalendarEventSchema.Type

const RepeatUnitSchema = Schema.Literals(['day', 'week', 'month', 'year'])
export type RepeatUnit = typeof RepeatUnitSchema.Type

/** How an event repeats: every `interval` units, from its own start. */
export const RepeatRuleSchema = Schema.Struct({
  unit: RepeatUnitSchema,
  interval: Schema.Number,
  /** For weeks: the days it falls on, 0 for Sunday as in Date.getDay(). Without them, the start's weekday. */
  weekdays: Schema.optional(List(Schema.Number)),
  /** For months: a weekday of a week of the month, such as the second Tuesday; week -1 is the last. Without it, the start's day of the month. */
  monthly: Schema.optional(Schema.Struct({ week: Schema.Number, weekday: Schema.Number })),
  /** The last day it may fall on, `YYYY-MM-DD`. */
  until: Schema.optional(Schema.String),
  /** How many times it happens in all. */
  count: Schema.optional(Schema.Number),
})
export type RepeatRule = typeof RepeatRuleSchema.Type

/** Which meetings Google declines for the user during out of office or focus time. */
const AutoDeclineSchema = Schema.Literals(['none', 'new', 'all'])
export type AutoDecline = typeof AutoDeclineSchema.Type

/** Google's event types besides a plain event. They exist only on an account's main calendar. */
const SpecialEventSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('outOfOffice'),
    autoDecline: AutoDeclineSchema,
    declineMessage: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal('focusTime'),
    autoDecline: AutoDeclineSchema,
    declineMessage: Schema.optional(Schema.String),
    doNotDisturb: Schema.Boolean,
  }),
  Schema.Struct({ kind: Schema.Literal('workingLocation'), location: WorkingLocationChangeSchema }),
])
export type SpecialEvent = typeof SpecialEventSchema.Type

/** What every event that MyCal writes has. Dates follow CalendarEvent: instants, or `YYYY-MM-DD` when all-day. */
const EventBasicsSchema = Schema.Struct({
  title: Schema.String,
  start: Schema.String,
  end: Schema.String,
  allDay: Schema.Boolean,
  busy: Schema.Boolean,
  location: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
})

/** What can be written to an event. */
export const EventFieldsSchema = Schema.Struct({
  ...EventBasicsSchema.fields,
  /** Set when creating one of Google's special event types; a plain event has none. */
  special: Schema.optional(SpecialEventSchema),
  /**
   * How the event repeats from now on: a rule makes it a series or changes its series' rule, and null
   * makes a series stop repeating. Left out, the event keeps what it has.
   */
  repeat: Schema.optional(Schema.NullOr(RepeatRuleSchema)),
  /** Mail addresses of the people invited, without the user. */
  guests: Schema.optional(List(Schema.String)),
  /** The rooms booked for it, on Google calendars. Left out, the event keeps the rooms it has. */
  rooms: Schema.optional(List(RoomRefSchema)),
  /** False keeps Google from emailing the guests about this change. */
  notifyGuests: Schema.optional(Schema.Boolean),
  /** Request a new Google Meet conference on insert only. */
  createGoogleMeet: Schema.optional(Schema.Literal(true)),
})
export type EventFields = typeof EventFieldsSchema.Type

/**
 * How an existing event repeats, for the edit form: its rule, `other` for a rule the form cannot show
 * (it is then left as it is), or null for an event that does not repeat.
 */
export type CurrentRepeat = RepeatRule | 'other' | null

/** For an occurrence of a recurring event: change just it, or the whole series. */
export const EditScopeSchema = Schema.Literals(['this', 'all'])
export type EditScope = typeof EditScopeSchema.Type

export const EventChangeSchema = Schema.Struct({
  ...EventIntentSchema.fields,
  /** The event as it was before the change; locates EventKit occurrences and shifts series. */
  previous: EventFieldsSchema,
  fields: EventFieldsSchema,
  scope: EditScopeSchema,
})
export type EventChange = typeof EventChangeSchema.Type

export interface SourceError {
  writeIssue?: number
  readWarning?: true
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
  /** How many blocks MyCal could not update for a while: a refused change, or three failed checks in a row. */
  blocks?: number
}

/** Where this Mac is, to about 11 km, when macOS lets MyCal know. Used only for the sky's sunrise and sunset. */
export interface MacPlace {
  access: MacAccess
  latitude?: number
  longitude?: number
}

export const MacAccessSchema = Schema.Literals(['granted', 'notDetermined', 'writeOnly', 'denied', 'unsupported'])
export type MacAccess = typeof MacAccessSchema.Type

/**
 * A calendar from macOS Calendar (iCloud, Exchange, local and so on), read through EventKit.
 *
 * @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them.
 */
export interface MacCalendar {
  /** Source ID used on events, `mac:<EventKit calendar identifier>`. */
  id: string
  title: string
  /** The account it belongs to in macOS Calendar, such as "iCloud". */
  account: string
  color: string
  writable: boolean
}

/** @deprecated Calendars on this Mac go away on 1 January 2027 (#233). Remove this with them. */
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
      /** The key that does the same, as macOS writes it, such as ⌫. */
      keys?: string
    }

export type MenuIcon = 'edit' | 'duplicate' | 'calendar' | 'trash' | 'video' | 'plus'

/** The account a calendar is read through, as lists group calendars by its ID and name the group. */
interface ChoiceAccount {
  id: string
  /** Its address, or the name macOS Calendar gives it. */
  name: string
  /** Where it is from, such as "Google": two accounts can have one address. */
  from: string
}

/** A calendar offered in a picker, such as where to create, move or block an event. */
export interface CalendarChoice {
  sourceId: string
  /** The calendar's own name. */
  title: string
  /** None for a calendar that is named alone, such as another person's. */
  account?: ChoiceAccount
  color: string
  /** New events here can be out of office, focus time or a working location. */
  specialTypes?: boolean
  canAddMeet?: boolean
  canInvite?: boolean
  canMove?: boolean
}

/** A verified release ready to install when the app exits. */
export interface Update {
  version: string
  /** The release's page, with what changed and the download. */
  url: string
}

/** What the main process needs to know to show notifications, also while no window is open. */
export const NotificationPrefsSchema = Schema.Struct({
  enabled: Schema.Boolean,
  /** Source IDs of the calendars that stay quiet. */
  muted: Schema.Array(Schema.String),
  use24Hour: Schema.Boolean,
})
export type NotificationPrefs = typeof NotificationPrefsSchema.Type

/** The most days the menu bar icon's menu lists, from today: a week. */
export const MENU_BAR_MAX_DAYS = 7
export const MenuBarDaysSchema = Schema.Number.check(Schema.isInt()).check(
  Schema.isBetween({ minimum: 1, maximum: MENU_BAR_MAX_DAYS }),
)

export const MenuBarPrefsSchema = Schema.Struct({
  /** Source IDs of the calendars whose events the menu bar leaves out. */
  hidden: Schema.Array(Schema.String),
  allDay: Schema.Boolean,
  use24Hour: Schema.Boolean,
  days: MenuBarDaysSchema,
})
export type MenuBarPrefs = typeof MenuBarPrefsSchema.Type

const ImportedSeriesSchema = Schema.Struct({
  /** The RRULE and RDATE lines as the file has them. */
  lines: List(Schema.String),
  /** The rule as MyCal's forms know it, or null for one they cannot show. A calendar on this Mac takes only these. */
  rule: Schema.NullOr(RepeatRuleSchema),
  /** How many times it happens, and the start of its last time. Neither for a series with no end. */
  count: Schema.optional(Schema.Number),
  last: Schema.optional(Schema.String),
  /** The starts of the times the file leaves out, or moved to another time. */
  skipped: List(Schema.String),
  /** How many of those were moved; each moved one is an event of its own in the file. */
  moved: Schema.Number,
})
export type ImportedSeries = typeof ImportedSeriesSchema.Type

/** An event read from an .ics file: what the import shows, and what it writes to a calendar. */
export const ImportedEventSchema = Schema.Struct({
  uid: Schema.String,
  ...EventBasicsSchema.fields,
  /** The time zone the file gives the start. A series needs it to keep its hour across a clock change. */
  timeZone: Schema.optional(Schema.String),
  /** How many people the file invites. They are shown, not copied. */
  guests: Schema.Number,
  organizer: Schema.optional(Schema.String),
  series: Schema.optional(ImportedSeriesSchema),
})
export type ImportedEvent = typeof ImportedEventSchema.Type

export interface ImportFile {
  name: string
  events: ImportedEvent[]
}

export interface ImportResult {
  imported: number
  /** The events no calendar took, each with the reason. */
  failed: { title: string; message: string }[]
}
