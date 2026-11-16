export type Provider = 'google' | 'microsoft'

export interface Account {
  id: string
  provider: Provider
  email: string
}

/** One calendar inside a signed-in account. */
export interface AccountCalendar {
  /** Source ID used on events: `<account id>/<provider calendar id>`. */
  id: string
  title: string
  /** The color set in the provider, when it has one. */
  color?: string
}

export interface AccountWithCalendars extends Account {
  calendars: AccountCalendar[]
}

export interface AccountsResult {
  accounts: AccountWithCalendars[]
  errors: SourceError[]
}

export interface CalendarEvent {
  id: string
  /** The account or Mac calendar the event comes from. Drives color and visibility. */
  sourceId: string
  title: string
  /** ISO 8601 instant for timed events, `YYYY-MM-DD` for all-day events. */
  start: string
  end: string
  allDay: boolean
  busy: boolean
}

export interface SourceError {
  sourceId: string
  message: string
}

export interface EventsResult {
  events: CalendarEvent[]
  errors: SourceError[]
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
}

export interface MacCalendars {
  access: MacAccess
  calendars: MacCalendar[]
}
