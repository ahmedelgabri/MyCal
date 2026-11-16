import type {
  Account,
  AccountsResult,
  CalendarEvent,
  EditScope,
  EventChange,
  EventFields,
  EventsResult,
  MacCalendars,
  Provider,
} from './types'

/** The API the preload script exposes to the renderer as `window.calendar`. */
export interface CalendarApi {
  /** Accounts with their calendars. Fetches each account's calendar list from its provider. */
  listAccounts(): Promise<AccountsResult>
  addAccount(provider: Provider): Promise<Account>
  removeAccount(id: string): Promise<void>
  /** Start and end are ISO 8601 instants. */
  events(start: string, end: string): Promise<EventsResult>
  createEvent(sourceId: string, fields: EventFields): Promise<CalendarEvent>
  updateEvent(change: EventChange): Promise<void>
  /** `start` is the occurrence's current start; EventKit needs it to find the occurrence. */
  deleteEvent(sourceId: string, id: string, start: string, scope: EditScope): Promise<void>
  macCalendars(): Promise<MacCalendars>
  /** Shows the macOS permission prompt the first time; later calls only report the status. */
  requestMacAccess(): Promise<MacCalendars>
  openMacPrivacySettings(): Promise<void>
  /** "saved" when the provider stored it; "local" when only MyCal can keep it (Microsoft). */
  setCalendarColor(sourceId: string, color: string): Promise<'saved' | 'local'>
}

export const channels = {
  listAccounts: 'accounts:list',
  addAccount: 'accounts:add',
  removeAccount: 'accounts:remove',
  events: 'events:range',
  createEvent: 'events:create',
  updateEvent: 'events:update',
  deleteEvent: 'events:delete',
  macCalendars: 'mac:calendars',
  requestMacAccess: 'mac:request-access',
  openMacPrivacySettings: 'mac:open-privacy-settings',
  setCalendarColor: 'calendars:set-color',
} as const satisfies Record<keyof CalendarApi, string>
