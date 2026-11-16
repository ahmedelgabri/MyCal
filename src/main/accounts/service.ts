import type {
  Account,
  AccountsResult,
  AccountWithCalendars,
  CalendarEvent,
  EditScope,
  EventChange,
  EventFields,
  EventsResult,
  Provider,
  SourceError,
} from '../../shared/types'
import { readIdTokenClaims, refreshTokens, signIn } from '../oauth/oauth'
import { providers } from '../providers'
import type { RemoteCalendar, TimeRange } from '../providers/types'
import type { AccountStore } from './store'

interface CachedAccessToken {
  token: string
  expiresAt: number
}

/** Refresh a little early so a token never expires mid-request. */
const EXPIRY_MARGIN_MS = 60_000

export const calendarSourceId = (accountId: string, calendarId: string): string => `${accountId}/${calendarId}`

const message = (reason: unknown): string => String((reason as Error)?.message ?? reason)

export function createAccountService(store: AccountStore) {
  const accessTokens = new Map<string, CachedAccessToken>()
  // Calendar lists change rarely; events reuse the last list instead of fetching it each time.
  const calendarLists = new Map<string, RemoteCalendar[]>()

  async function accessTokenFor(account: Account): Promise<string> {
    const cached = accessTokens.get(account.id)
    if (cached && cached.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return cached.token

    const client = providers[account.provider].oauthClient()
    const tokens = await refreshTokens(client, await store.getRefreshToken(account.id))
    // Microsoft rotates refresh tokens on every refresh; keep the newest one.
    if (tokens.refreshToken) await store.save(account, tokens.refreshToken)

    accessTokens.set(account.id, { token: tokens.accessToken, expiresAt: tokens.expiresAt })
    return tokens.accessToken
  }

  async function fetchCalendarList(account: Account): Promise<RemoteCalendar[]> {
    const calendars = await providers[account.provider].listCalendars(await accessTokenFor(account))
    calendarLists.set(account.id, calendars)
    return calendars
  }

  /** Source IDs are `<account id>/<calendar id>`; account IDs never contain a slash. */
  async function locate(sourceId: string): Promise<{ account: Account; calendar: RemoteCalendar; token: string }> {
    const slash = sourceId.indexOf('/')
    const accountId = sourceId.slice(0, slash)
    const calendarId = sourceId.slice(slash + 1)
    const account = (await store.list()).find((a) => a.id === accountId)
    if (!account) throw new Error(`Unknown account: ${accountId}`)
    const calendars = calendarLists.get(account.id) ?? (await fetchCalendarList(account))
    const calendar = calendars.find((c) => c.id === calendarId)
    if (!calendar) throw new Error('This calendar is no longer in the account. Reload and try again.')
    return { account, calendar, token: await accessTokenFor(account) }
  }

  async function accountEvents(account: Account, range: TimeRange): Promise<EventsResult> {
    const token = await accessTokenFor(account)
    const calendars = calendarLists.get(account.id) ?? (await fetchCalendarList(account))
    const results = await Promise.allSettled(
      calendars.map((calendar) =>
        providers[account.provider].fetchEvents(token, calendar, calendarSourceId(account.id, calendar.id), range),
      ),
    )

    const events: CalendarEvent[] = []
    const errors: SourceError[] = []
    results.forEach((result, i) => {
      if (result.status === 'fulfilled') events.push(...result.value)
      else errors.push({ sourceId: calendarSourceId(account.id, calendars[i]!.id), message: message(result.reason) })
    })
    return { events, errors }
  }

  return {
    /** Refetches every calendar list. A failing account still appears, with its last known calendars. */
    async list(): Promise<AccountsResult> {
      const accounts = await store.list()
      const results = await Promise.allSettled(accounts.map(fetchCalendarList))

      const withCalendars: AccountWithCalendars[] = []
      const errors: SourceError[] = []
      results.forEach((result, i) => {
        const account = accounts[i]!
        if (result.status === 'rejected') errors.push({ sourceId: account.id, message: message(result.reason) })
        const calendars = result.status === 'fulfilled' ? result.value : (calendarLists.get(account.id) ?? [])
        withCalendars.push({
          ...account,
          calendars: calendars.map((c) => ({ ...c, id: calendarSourceId(account.id, c.id) })),
        })
      })
      return { accounts: withCalendars, errors }
    },

    async add(provider: Provider): Promise<Account> {
      const adapter = providers[provider]
      const tokens = await signIn(adapter.oauthClient())
      if (!tokens.idToken || !tokens.refreshToken) {
        throw new Error('The provider did not return an ID token and a refresh token')
      }

      const email = adapter.emailFromClaims(readIdTokenClaims(tokens.idToken))
      const account: Account = { id: `${provider}:${email}`, provider, email }
      await store.save(account, tokens.refreshToken)
      accessTokens.set(account.id, { token: tokens.accessToken, expiresAt: tokens.expiresAt })
      return account
    },

    async remove(id: string): Promise<void> {
      accessTokens.delete(id)
      calendarLists.delete(id)
      await store.remove(id)
    },

    async createEvent(sourceId: string, fields: EventFields): Promise<CalendarEvent> {
      const { account, calendar, token } = await locate(sourceId)
      if (!calendar.writable) throw new Error(`${calendar.title} is read-only.`)
      return providers[account.provider].createEvent(token, calendar, sourceId, fields)
    },

    async updateEvent(change: EventChange): Promise<void> {
      const { account, calendar, token } = await locate(change.sourceId)
      await providers[account.provider].updateEvent(token, calendar.id, change)
    },

    /** Returns false when the provider cannot store the color, so the caller keeps it locally. */
    async setCalendarColor(sourceId: string, color: string): Promise<boolean> {
      const { account, calendar, token } = await locate(sourceId)
      const adapter = providers[account.provider]
      if (!adapter.setCalendarColor) return false
      await adapter.setCalendarColor(token, calendar.id, color)
      calendarLists.set(
        account.id,
        (calendarLists.get(account.id) ?? []).map((c) => (c.id === calendar.id ? { ...c, color } : c)),
      )
      return true
    },

    async deleteEvent(sourceId: string, eventId: string, scope: EditScope): Promise<void> {
      const { account, calendar, token } = await locate(sourceId)
      await providers[account.provider].deleteEvent(token, calendar.id, eventId, scope)
    },

    /** One failing account or calendar must not hide the others' events, so errors are returned per source. */
    async events(range: TimeRange): Promise<EventsResult> {
      const accounts = await store.list()
      const results = await Promise.allSettled(accounts.map((account) => accountEvents(account, range)))

      return results.reduce<EventsResult>(
        (all, result, i) => {
          if (result.status === 'fulfilled') {
            all.events.push(...result.value.events)
            all.errors.push(...result.value.errors)
          } else {
            all.errors.push({ sourceId: accounts[i]!.id, message: message(result.reason) })
          }
          return all
        },
        { events: [], errors: [] },
      )
    },
  }
}
