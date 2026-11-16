import type { Account, EventsResult, Provider } from './types'

/** The API the preload script exposes to the renderer as `window.calendar`. */
export interface CalendarApi {
  listAccounts(): Promise<Account[]>
  addAccount(provider: Provider): Promise<Account>
  removeAccount(id: string): Promise<void>
  /** Start and end are ISO 8601 instants. */
  events(start: string, end: string): Promise<EventsResult>
}

export const channels = {
  listAccounts: 'accounts:list',
  addAccount: 'accounts:add',
  removeAccount: 'accounts:remove',
  events: 'events:range',
} as const satisfies Record<keyof CalendarApi, string>
