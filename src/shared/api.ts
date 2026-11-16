import type { Account, AccountsResult, EventsResult, MacCalendars, Provider } from './types'

/** The API the preload script exposes to the renderer as `window.calendar`. */
export interface CalendarApi {
  /** Accounts with their calendars. Fetches each account's calendar list from its provider. */
  listAccounts(): Promise<AccountsResult>
  addAccount(provider: Provider): Promise<Account>
  removeAccount(id: string): Promise<void>
  /** Start and end are ISO 8601 instants. */
  events(start: string, end: string): Promise<EventsResult>
  macCalendars(): Promise<MacCalendars>
  /** Shows the macOS permission prompt the first time; later calls only report the status. */
  requestMacAccess(): Promise<MacCalendars>
  openMacPrivacySettings(): Promise<void>
}

export const channels = {
  listAccounts: 'accounts:list',
  addAccount: 'accounts:add',
  removeAccount: 'accounts:remove',
  events: 'events:range',
  macCalendars: 'mac:calendars',
  requestMacAccess: 'mac:request-access',
  openMacPrivacySettings: 'mac:open-privacy-settings',
} as const satisfies Record<keyof CalendarApi, string>
