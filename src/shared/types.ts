export type Provider = 'google' | 'microsoft'

export interface Account {
  id: string
  provider: Provider
  email: string
}

export interface CalendarEvent {
  id: string
  accountId: string
  title: string
  /** ISO 8601 instant for timed events, `YYYY-MM-DD` for all-day events. */
  start: string
  end: string
  allDay: boolean
  busy: boolean
}

export interface AccountError {
  accountId: string
  message: string
}

export interface EventsResult {
  events: CalendarEvent[]
  errors: AccountError[]
}
