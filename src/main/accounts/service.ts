import { Effect } from 'effect'

import { NO_CALENDAR_ACCESS } from '../../shared/messages'
import { hasText } from '../../shared/text'
import type {
  Account,
  AccountsResult,
  AccountWithCalendars,
  CalendarEvent,
  Contact,
  CurrentRepeat,
  EditScope,
  EventChange,
  EventFields,
  ImportedEvent,
  EventsResult,
  InviteReply,
  Provider,
  SourceError,
  SyncStatus,
  WorkingLocationChange,
} from '../../shared/types'
import { readIdTokenClaims, refreshTokens, signIn, SignInExpiredError, type TokenSet } from '../oauth/oauth'
import type { Providers } from '../providers'
import { ApiError, type RemoteCalendar, type SeriesMove, type TimeRange } from '../providers/types'
import { errorMessage, settle } from '../settle'
import type { EventStore } from '../store/event-store'
import { SignedOutError } from './signed-out'
import type { AccountStore } from './store'

interface CachedAccessToken {
  token: string
  expiresAt: number
}

/** Refresh a little early so a token never expires mid-request. */
const EXPIRY_MARGIN_MS = 60_000

/** How far around today the store is filled, and how old a stored copy may get before it is filled again. */
const FILL = { monthsBack: 3, monthsAhead: 12, everyMs: 6 * 60 * 60 * 1000 }

export const calendarSourceId = (accountId: string, calendarId: string): string => `${accountId}/${calendarId}`

export interface AccountService {
  list: () => Promise<AccountsResult>
  add: (provider: Provider) => Promise<Account>
  /** Signs in again to an account whose sign-in the provider no longer accepts. */
  reconnect: (id: string) => Promise<void>
  remove: (id: string) => Promise<void>
  /** With `id`, the event gets that ID; see ProviderAdapter.createEvent. */
  createEvent: (sourceId: string, fields: EventFields, id?: string) => Promise<CalendarEvent>
  importEvent: (sourceId: string, event: ImportedEvent, keepUid: boolean) => Promise<void>
  /** `series` keeps where a whole series moves to; see ProviderAdapter.updateEvent. */
  updateEvent: (change: EventChange, series?: { kept?: SeriesMove; keep: (move: SeriesMove) => void }) => Promise<void>
  setCalendarColor: (sourceId: string, color: string) => Promise<void>
  deleteEvent: (sourceId: string, eventId: string, scope: EditScope, notifyGuests?: boolean) => Promise<void>
  moveEvent: (sourceId: string, eventId: string, targetSourceId: string) => Promise<void>
  setWorkingLocation: (sourceId: string, eventId: string, change: WorkingLocationChange | null) => Promise<void>
  respond: (sourceId: string, eventId: string, reply: InviteReply, scope: EditScope, note?: string) => Promise<void>
  /** One failing account or calendar must not hide the others' events, so errors are returned per source. */
  events: (range: TimeRange) => Promise<EventsResult>
  /**
   * Turns guest suggestions on or off. On, every sign-in from now also asks to read the account's
   * contacts. Off, MyCal forgets the contacts it read.
   */
  setContactSuggestions: (enabled: boolean) => void
  /** Reads the contacts again for every account that allows it and was last read a day or more ago. */
  refreshContacts: () => Promise<void>
  /** Contacts whose name or address has the text, for suggesting guests. Nothing while suggestions are off. */
  searchContacts: (text: string) => Contact[]
  /**
   * Looks up another person's calendar by its address, through the first account that may see it, and
   * shows it with the user's own. `saved` keeps it for the next start.
   */
  lookUpPerson: (address: string, saved: boolean) => Promise<void>
  removePerson: (sourceId: string) => void
  /** Keeps a person's calendar that was only looked up. */
  savePerson: (sourceId: string) => void
  /** How an event repeats, read from its series at the account. */
  repeatOf: (sourceId: string, eventId: string) => Promise<CurrentRepeat>
  /** Whether the accounts were reachable the last time MyCal tried. */
  syncStatus: () => SyncStatus
  /**
   * Asks every calendar that was filled what changed since, and stores it. One small request per
   * calendar, so it can run every minute.
   */
  syncChanges: () => Promise<void>
  /** The events the store holds for a range, without asking the accounts. */
  storedEvents: (range: TimeRange) => Promise<CalendarEvent[]>
  /** Fetches one calendar's events for a range now, stores them and returns them. */
  refreshEvents: (sourceId: string, range: TimeRange) => Promise<CalendarEvent[]>
  /**
   * Fills the store around today, from 3 months back to 12 months ahead, for every calendar whose stored
   * copy of that span is missing or older than 6 hours. After it, moving through the calendar draws from
   * the store, also without a connection.
   */
  fillStore: (now?: Date) => Promise<void>
}

export interface AccountServiceDeps {
  providers: Providers
  openBrowser: (url: string) => Promise<void>
  /** Events kept on this Mac. Reads are answered from it when it holds the range; see `events`. */
  events: EventStore
  /** Stored events older than this are fetched again in the background after they are returned. */
  staleAfterMs: number
  /** Called when a background fetch found that stored events changed. */
  onEventsChanged: () => void
  /** Called when the accounts become reachable or stop being reachable. */
  onSyncStatus: (status: SyncStatus) => void
  /** Called when an account is found signed out, or is signed in again. */
  onAccountsChanged: () => void
}

const CONTACT_SUGGESTIONS = 'contact-suggestions'
const CONTACTS_EVERY_MS = 24 * 60 * 60 * 1000
export const MAX_SUGGESTIONS = 8

/** Another person's calendar, read through one of the user's accounts. */
interface Person {
  accountId: string
  email: string
  saved: boolean
  color?: string
}

/** The name under which the event store keeps the people whose calendars the user saved. */
const PEOPLE = 'people'
const DAY_MS = 24 * 60 * 60 * 1000

const signInAgain = (account: Account): Error =>
  new SignedOutError(`MyCal is signed out of ${account.email}. Sign in again to see and change its events.`)

export function createAccountService(
  store: AccountStore,
  {
    providers,
    openBrowser,
    events: stored,
    staleAfterMs,
    onEventsChanged,
    onSyncStatus,
    onAccountsChanged,
  }: AccountServiceDeps,
): AccountService {
  const accessTokens = new Map<string, CachedAccessToken>()
  // Calendar lists change rarely; events reuse the last list instead of fetching it each time.
  const calendarLists = new Map<string, RemoteCalendar[]>()

  // Accounts whose sign-in the provider no longer accepts. Asking again would only be refused again.
  const signedOut = new Set<string>()

  // The calendars of an account load at once; when the token has run out, they share one request for a new one.
  const tokenRequests = new Map<string, Promise<string>>()

  async function accessTokenFor(account: Account): Promise<string> {
    const cached = accessTokens.get(account.id)
    if (cached && cached.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return cached.token
    if (signedOut.has(account.id)) throw signInAgain(account)

    const running =
      tokenRequests.get(account.id) ??
      newAccessToken(account).finally(() => {
        tokenRequests.delete(account.id)
      })
    tokenRequests.set(account.id, running)
    return running
  }

  async function newAccessToken(account: Account): Promise<string> {
    const client = await providers[account.provider].oauthClient()
    const tokens = await refreshTokens(client, await Effect.runPromise(store.getRefreshToken(account.id))).catch(
      (error: unknown) => {
        if (!(error instanceof SignInExpiredError)) throw error
        signedOut.add(account.id)
        onAccountsChanged()
        throw signInAgain(account)
      },
    )
    // Google may send a new refresh token with an access token; keep the newest one.
    if (hasText(tokens.refreshToken)) await Effect.runPromise(store.save(account, tokens.refreshToken))

    accessTokens.set(account.id, { token: tokens.accessToken, expiresAt: tokens.expiresAt })
    return tokens.accessToken
  }

  // Each account's last answer. What MyCal shows is the worst of them, so one account that answers does
  // not hide another that fails.
  const answers = new Map<string, Omit<SyncStatus, 'lastSuccess'>>()
  let sync: SyncStatus = { state: 'ok', lastSuccess: null, message: '' }
  function setSync(accountId: string, answer: Omit<SyncStatus, 'lastSuccess'> | null): void {
    if (answer === null) answers.delete(accountId)
    else answers.set(accountId, answer)
    const all = [...answers.values()]
    const worst = all.find(({ state }) => state === 'error') ??
      all.find(({ state }) => state === 'offline') ?? { state: 'ok', message: '' }
    const lastSuccess = answer?.state === 'ok' ? Date.now() : sync.lastSuccess
    const changed = worst.state !== sync.state || worst.message !== sync.message
    sync = { ...worst, lastSuccess }
    if (changed) onSyncStatus(sync)
  }

  /**
   * Runs a request with the account's access token. A 401 means the provider took that token back: the
   * request goes once more with a new one, or fails as signed out when the account no longer gives one.
   */
  async function withToken<T>(account: Account, request: (token: string) => Promise<T>): Promise<T> {
    try {
      return await request(await accessTokenFor(account))
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error
      accessTokens.delete(account.id)
      return request(await accessTokenFor(account))
    }
  }

  /**
   * Runs a request to an account and notes whether the account answered. A request that never got an
   * answer (`fetch` throws a TypeError then) means no connection; an answer that is a refusal is an error.
   */
  async function reach<T>(account: Account, request: (token: string) => Promise<T>): Promise<T> {
    try {
      const answer = await withToken(account, request)
      setSync(account.id, { state: 'ok', message: '' })
      return answer
    } catch (error) {
      const offline = error instanceof TypeError
      setSync(account.id, {
        state: offline ? 'offline' : 'error',
        message: offline ? 'No connection to Google' : errorMessage(error),
      })
      throw error
    }
  }

  async function fetchCalendarList(account: Account): Promise<RemoteCalendar[]> {
    const calendars = await reach(account, async (token) => providers[account.provider].listCalendars(token))
    calendarLists.set(account.id, calendars)
    stored.saveCalendars(account.id, calendars)
    return calendars
  }

  // Other people's calendars the user looked up. Those not saved are gone when MyCal quits.
  let people: Person[] = (JSON.parse(stored.setting(PEOPLE) ?? '[]') as Omit<Person, 'saved'>[]).map((person) => ({
    ...person,
    saved: true,
  }))
  const keepPeople = (): void => {
    const saved = people.filter((person) => person.saved).map(({ saved: _saved, ...person }) => person)
    stored.saveSetting(PEOPLE, JSON.stringify(saved))
  }
  const personCalendar = ({ email, saved, color }: Person): RemoteCalendar => ({
    id: email,
    title: email,
    writable: false,
    person: { saved },
    ...(color === undefined ? {} : { color }),
  })
  /** The people looked up through an account, as calendars after the account's own. */
  const peopleOf = (account: Account): RemoteCalendar[] =>
    people.filter((person) => person.accountId === account.id).map((person) => personCalendar(person))

  /** The account's calendars: as fetched since MyCal started, else as last stored, else fetched now. */
  async function calendarsOf(account: Account): Promise<RemoteCalendar[]> {
    const own = calendarLists.get(account.id) ?? stored.calendars(account.id) ?? (await fetchCalendarList(account))
    return [...own, ...peopleOf(account)]
  }

  /** Source IDs are `<account id>/<calendar id>`; account IDs never contain a slash. */
  async function locate(sourceId: string): Promise<{ account: Account; calendar: RemoteCalendar }> {
    const slash = sourceId.indexOf('/')
    const accountId = sourceId.slice(0, slash)
    const calendarId = sourceId.slice(slash + 1)
    const account = (await Effect.runPromise(store.list())).find((a) => a.id === accountId)
    if (!account) throw new Error(`Unknown account: ${accountId}`)
    const calendars = await calendarsOf(account)
    const calendar = calendars.find((c) => c.id === calendarId)
    if (!calendar) throw new Error('This calendar is no longer in the account. Reload and try again.')
    return { account, calendar }
  }

  /**
   * Runs a change made in MyCal. Afterwards the stored events of those calendars are out of date, also
   * when the account refused the change half way, so the next read fetches them again.
   */
  async function changing<T>(account: Account, sourceIds: string[], change: (token: string) => Promise<T>): Promise<T> {
    try {
      const result = await reach(account, change)
      for (const sourceId of sourceIds) stored.invalidate(sourceId)
      return result
    } catch (error) {
      // Without a connection nothing changed at the account, and the stored events are all there is to show.
      if (!(error instanceof TypeError)) for (const sourceId of sourceIds) stored.invalidate(sourceId)
      throw error
    }
  }

  /**
   * Fetches a calendar's whole range, stores it and keeps the sync token that comes with it. Returns
   * true if that changed any stored event.
   */
  async function fetchInFull(account: Account, calendar: RemoteCalendar, range: TimeRange): Promise<boolean> {
    const sourceId = calendarSourceId(account.id, calendar.id)
    const fresh = await reach(account, async (token) =>
      providers[account.provider].fetchEvents(token, calendar, sourceId, range),
    )
    stored.saveSyncToken(sourceId, range, fresh.syncToken ?? null)
    return stored.write(sourceId, range, fresh.events, Date.now())
  }

  /** Stores what changed on one calendar since its last sync. Returns true if any stored event changed. */
  async function syncCalendar(account: Account, calendar: RemoteCalendar): Promise<boolean> {
    const sourceId = calendarSourceId(account.id, calendar.id)
    const last = stored.syncToken(sourceId)
    // No token yet: the fill gets the first one.
    if (!last) return false
    const changes = await reach(account, async (token) =>
      providers[account.provider].fetchChanges(token, calendar, sourceId, last.token),
    )
    const applied = changes && stored.applyChanges(sourceId, changes.changed, changes.removed)
    // The token is too old, or something went that MyCal cannot find: start over.
    if (!changes || !applied || applied.unknown) return fetchInFull(account, calendar, last.range)
    stored.saveSyncToken(sourceId, last.range, changes.syncToken)
    return applied.changed
  }

  const suggestsContacts = (): boolean => stored.setting(CONTACT_SUGGESTIONS) === 'on'

  async function loadContacts(account: Account): Promise<void> {
    const contacts = await providers[account.provider].fetchContacts(await accessTokenFor(account))
    stored.saveContacts(account.id, contacts, Date.now())
  }

  /** Runs the sign-in in the browser. With guest suggestions on, it also asks to read contacts. */
  async function signInTo(
    provider: Provider,
    loginHint?: string,
  ): Promise<{ email: string; tokens: TokenSet; refreshToken: string }> {
    const adapter = providers[provider]
    const client = await adapter.oauthClient()
    const scopes = suggestsContacts() ? [...client.scopes, ...adapter.contactScopes] : client.scopes
    const tokens = await signIn({ ...client, scopes }, openBrowser, loginHint)
    if (!hasText(tokens.idToken) || !hasText(tokens.refreshToken)) {
      throw new Error('The provider did not return an ID token and a refresh token')
    }
    // A sign-in can end without the calendars: every request would then fail with a 403 that says nothing
    // useful. A provider that does not list what it allowed is taken at its word.
    if (tokens.scope !== undefined && !adapter.canUseCalendars(tokens.scope)) {
      throw new Error(NO_CALENDAR_ACCESS)
    }
    const email = adapter.emailFromClaims(readIdTokenClaims(tokens.idToken))
    return { email, tokens, refreshToken: tokens.refreshToken }
  }

  /** Keeps a finished sign-in, and reads the account's contacts if the user allowed that. */
  async function signedIn(account: Account, tokens: TokenSet, refreshToken: string): Promise<void> {
    await Effect.runPromise(store.save(account, refreshToken))
    accessTokens.set(account.id, { token: tokens.accessToken, expiresAt: tokens.expiresAt })
    if (suggestsContacts() && providers[account.provider].canReadContacts(tokens.scope ?? '')) {
      // The first read says at once if something is missing, such as the People API in the user's project.
      await loadContacts(account)
    }
  }

  // One background fetch at a time per calendar and range; the window asks again while one is running.
  const refreshing = new Set<string>()
  /**
   * Fetches a range that was just answered from the store, and tells the window if it changed. A failure
   * is left alone: the stored events stay on screen, and the next read tries again.
   */
  function refreshInBackground(sourceId: string, range: TimeRange, fetch: () => Promise<CalendarEvent[]>): void {
    const key = `${sourceId}|${range.start.getTime()}|${range.end.getTime()}`
    if (refreshing.has(key)) return
    refreshing.add(key)
    const refresh = async (): Promise<void> => {
      try {
        if (stored.write(sourceId, range, await fetch(), Date.now())) onEventsChanged()
      } catch {
        // Stored events stay on screen; the next read tries again.
      } finally {
        refreshing.delete(key)
      }
    }
    void refresh()
  }

  async function accountEvents(account: Account, range: TimeRange): Promise<EventsResult> {
    const calendars = await calendarsOf(account)
    const outcomes = await settle(calendars, async (calendar) => {
      const sourceId = calendarSourceId(account.id, calendar.id)
      // The token is fetched with the events, so stored events can be shown without a connection.
      const fetch = async (): Promise<CalendarEvent[]> => {
        const fetched = await reach(account, async (token) =>
          providers[account.provider].fetchEvents(token, calendar, sourceId, range),
        )
        return fetched.events
      }
      const held = stored.read(sourceId, range)
      if (held !== null) {
        if (Date.now() - held.fetchedAt >= staleAfterMs) refreshInBackground(sourceId, range, fetch)
        return held.events
      }
      try {
        const fresh = await fetch()
        stored.write(sourceId, range, fresh, Date.now())
        return fresh
      } catch (error) {
        // Not reachable, and the range is not held in full: show the part that is, if any.
        const partial = stored.readAny(sourceId, range)
        if (partial.fetchedAt === null) throw error
        return partial.events
      }
    })

    const events: CalendarEvent[] = []
    const errors: SourceError[] = []
    for (const outcome of outcomes) {
      if (outcome.ok) events.push(...outcome.value)
      else
        errors.push({ sourceId: calendarSourceId(account.id, outcome.item.id), message: errorMessage(outcome.error) })
    }
    return { events, errors }
  }

  return {
    /** Refetches every calendar list. A failing account still appears, with its last known calendars. */
    async list(): Promise<AccountsResult> {
      const outcomes = await settle(await Effect.runPromise(store.list()), fetchCalendarList)

      const withCalendars: AccountWithCalendars[] = []
      const errors: SourceError[] = []
      for (const outcome of outcomes) {
        const account = outcome.item
        const needsSignIn = signedOut.has(account.id)
        // A signed-out account gets its own banner with a button; an error line would say it twice.
        if (!outcome.ok && !needsSignIn) errors.push({ sourceId: account.id, message: errorMessage(outcome.error) })
        const own = outcome.ok ? outcome.value : (calendarLists.get(account.id) ?? stored.calendars(account.id) ?? [])
        const calendars = [...own, ...peopleOf(account)]
        withCalendars.push({
          ...account,
          calendars: calendars.map((c) => ({ ...c, id: calendarSourceId(account.id, c.id) })),
          ...(needsSignIn ? { needsSignIn } : {}),
          ...(stored.contactsFetchedAt(account.id) === null ? {} : { contacts: true as const }),
        })
      }
      return { accounts: withCalendars, errors }
    },

    async add(provider: Provider): Promise<Account> {
      const { email, tokens, refreshToken } = await signInTo(provider)
      const account: Account = { id: `${provider}:${email}`, provider, email }
      await signedIn(account, tokens, refreshToken)
      return account
    },

    async reconnect(id: string): Promise<void> {
      const account = (await Effect.runPromise(store.list())).find((a) => a.id === id)
      if (!account) throw new Error('That account is no longer in MyCal.')
      const { email, tokens, refreshToken } = await signInTo(account.provider, account.email)
      // The browser may be signed in to another account; its token must not land under this one.
      if (email !== account.email) throw new Error(`You signed in as ${email}. Sign in as ${account.email}.`)
      await signedIn(account, tokens, refreshToken)
      signedOut.delete(account.id)
      onAccountsChanged()
    },

    setContactSuggestions(enabled: boolean): void {
      stored.saveSetting(CONTACT_SUGGESTIONS, enabled ? 'on' : 'off')
      if (!enabled) stored.clearContacts()
    },

    async refreshContacts(): Promise<void> {
      if (!suggestsContacts()) return
      const due = (await Effect.runPromise(store.list())).filter((account) => {
        const fetchedAt = stored.contactsFetchedAt(account.id)
        return fetchedAt !== null && Date.now() - fetchedAt >= CONTACTS_EVERY_MS
      })
      // A failure leaves the contacts read before; the next day tries again.
      await settle(due, loadContacts)
    },

    searchContacts: (text: string) =>
      suggestsContacts() && text.trim() !== '' ? stored.searchContacts(text.trim(), MAX_SUGGESTIONS) : [],

    async remove(id: string): Promise<void> {
      signedOut.delete(id)
      accessTokens.delete(id)
      calendarLists.delete(id)
      setSync(id, null)
      people = people.filter((person) => person.accountId !== id)
      keepPeople()
      await Effect.runPromise(store.remove(id))
      stored.forget(id)
    },

    async createEvent(sourceId: string, fields: EventFields, id?: string): Promise<CalendarEvent> {
      const { account, calendar } = await locate(sourceId)
      if (!calendar.writable) throw new Error(`${calendar.title} is read-only.`)
      return changing(account, [sourceId], async (token) =>
        providers[account.provider].createEvent(token, calendar, sourceId, fields, id),
      )
    },

    async importEvent(sourceId: string, event: ImportedEvent, keepUid: boolean): Promise<void> {
      const { account, calendar } = await locate(sourceId)
      if (!calendar.writable) throw new Error(`${calendar.title} is read-only.`)
      await changing(account, [sourceId], async (token) =>
        providers[account.provider].importEvent(token, calendar.id, event, keepUid),
      )
    },

    async updateEvent(change, series): Promise<void> {
      const { account, calendar } = await locate(change.sourceId)
      await changing(account, [change.sourceId], async (token) =>
        providers[account.provider].updateEvent(token, calendar.id, change, series),
      )
    },

    async repeatOf(sourceId: string, eventId: string): Promise<CurrentRepeat> {
      const { account, calendar } = await locate(sourceId)
      return reach(account, async (token) => providers[account.provider].fetchRepeat(token, calendar.id, eventId))
    },

    async setWorkingLocation(sourceId: string, eventId: string, change: WorkingLocationChange | null): Promise<void> {
      const { account, calendar } = await locate(sourceId)
      await changing(account, [sourceId], async (token) =>
        providers[account.provider].setWorkingLocation(token, calendar.id, eventId, change),
      )
    },

    async respond(
      sourceId: string,
      eventId: string,
      reply: InviteReply,
      scope: EditScope,
      note?: string,
    ): Promise<void> {
      const { account, calendar } = await locate(sourceId)
      await changing(account, [sourceId], async (token) =>
        providers[account.provider].respond(token, calendar.id, eventId, reply, scope, note),
      )
    },

    async moveEvent(sourceId: string, eventId: string, targetSourceId: string): Promise<void> {
      const from = await locate(sourceId)
      const to = await locate(targetSourceId)
      if (from.account.id !== to.account.id) throw new Error('Events can only move between calendars of one account.')
      if (!to.calendar.writable) throw new Error(`${to.calendar.title} is read-only.`)
      await changing(from.account, [sourceId, targetSourceId], async (token) =>
        providers[from.account.provider].moveEvent(token, from.calendar.id, eventId, to.calendar.id),
      )
    },

    async lookUpPerson(address: string, saved: boolean): Promise<void> {
      const email = address.trim().toLowerCase()
      if (!/^[^\s@]+@[^\s@]+$/u.test(email)) throw new Error(`"${address.trim()}" is not a mail address.`)
      const known = people.find((person) => person.email === email)
      if (known) {
        // Looked up before; saving it now is all that can change.
        known.saved ||= saved
        keepPeople()
        return
      }
      const now = Date.now()
      const today = { start: new Date(now), end: new Date(now + DAY_MS) }
      for (const account of await Effect.runPromise(store.list())) {
        const person: Person = { accountId: account.id, email, saved }
        // oxlint-disable-next-line no-await-in-loop -- the first account that can see the calendar is the one to use.
        const own = await calendarsOf(account)
        if (account.email === email || own.some((calendar) => calendar.id === email)) {
          throw new Error(`${email} is one of your own calendars.`)
        }
        try {
          // oxlint-disable-next-line no-await-in-loop
          await providers[account.provider].fetchEvents(
            // oxlint-disable-next-line no-await-in-loop
            await accessTokenFor(account),
            personCalendar(person),
            calendarSourceId(account.id, email),
            today,
          )
          people.push(person)
          keepPeople()
          return
        } catch (error) {
          // Not visible through this account; another one may be in the same organization.
          if (!(error instanceof ApiError) || (error.status !== 403 && error.status !== 404)) throw error
        }
      }
      throw new Error(
        `MyCal found no calendar for ${email}. It does not exist, or none of your accounts may see when that person is busy.`,
      )
    },

    removePerson(sourceId: string): void {
      people = people.filter((person) => calendarSourceId(person.accountId, person.email) !== sourceId)
      keepPeople()
      stored.forgetCalendar(sourceId)
    },

    savePerson(sourceId: string): void {
      people = people.map((person) =>
        calendarSourceId(person.accountId, person.email) === sourceId ? { ...person, saved: true } : person,
      )
      keepPeople()
    },

    async setCalendarColor(sourceId: string, color: string): Promise<void> {
      const { account, calendar } = await locate(sourceId)
      if (calendar.person) {
        // Another person's calendar is not in the account's list at Google; its color lives here.
        people = people.map((person) =>
          person.accountId === account.id && person.email === calendar.id ? { ...person, color } : person,
        )
        keepPeople()
        return
      }
      await reach(account, async (token) => providers[account.provider].setCalendarColor(token, calendar.id, color))
      calendarLists.set(
        account.id,
        (calendarLists.get(account.id) ?? []).map((c) => (c.id === calendar.id ? { ...c, color } : c)),
      )
    },

    async deleteEvent(sourceId: string, eventId: string, scope: EditScope, notifyGuests?: boolean): Promise<void> {
      const { account, calendar } = await locate(sourceId)
      await changing(account, [sourceId], async (token) =>
        providers[account.provider].deleteEvent(token, calendar.id, eventId, scope, notifyGuests),
      )
    },

    syncStatus: () => sync,

    async storedEvents(range: TimeRange): Promise<CalendarEvent[]> {
      const accounts = await Effect.runPromise(store.list())
      return accounts.flatMap((account) =>
        (calendarLists.get(account.id) ?? stored.calendars(account.id) ?? []).flatMap(
          (calendar) => stored.readAny(calendarSourceId(account.id, calendar.id), range).events,
        ),
      )
    },

    async refreshEvents(sourceId: string, range: TimeRange): Promise<CalendarEvent[]> {
      const { account, calendar } = await locate(sourceId)
      const { events: fresh } = await reach(account, async (token) =>
        providers[account.provider].fetchEvents(token, calendar, sourceId, range),
      )
      if (stored.write(sourceId, range, fresh, Date.now())) onEventsChanged()
      return fresh
    },

    async fillStore(now = new Date()): Promise<void> {
      const range = {
        start: new Date(now.getFullYear(), now.getMonth() - FILL.monthsBack, 1),
        end: new Date(now.getFullYear(), now.getMonth() + FILL.monthsAhead + 1, 1),
      }
      let changed = false
      for (const account of await Effect.runPromise(store.list())) {
        // One calendar after the other: this runs behind the user's own requests and need not be fast.
        // oxlint-disable-next-line no-await-in-loop
        const calendars = await calendarsOf(account).catch(() => [])
        for (const calendar of calendars) {
          const sourceId = calendarSourceId(account.id, calendar.id)
          const held = stored.read(sourceId, range)
          if (held !== null && now.getTime() - held.fetchedAt < FILL.everyMs) continue
          try {
            // oxlint-disable-next-line no-await-in-loop
            if (await fetchInFull(account, calendar, range)) changed = true
          } catch {
            // Not reachable now; the next fill tries again.
          }
        }
      }
      if (changed) onEventsChanged()
    },

    async syncChanges(): Promise<void> {
      let changed = false
      for (const account of await Effect.runPromise(store.list())) {
        // oxlint-disable-next-line no-await-in-loop
        const calendars = await calendarsOf(account).catch(() => [])
        for (const calendar of calendars) {
          // Not reachable now: the next sync tries again with the same token.
          // oxlint-disable-next-line no-await-in-loop
          if (await syncCalendar(account, calendar).catch(() => false)) changed = true
        }
      }
      if (changed) onEventsChanged()
    },

    async events(range: TimeRange): Promise<EventsResult> {
      const outcomes = await settle(await Effect.runPromise(store.list()), async (account) =>
        accountEvents(account, range),
      )

      const all: EventsResult = { events: [], errors: [] }
      for (const outcome of outcomes) {
        if (outcome.ok) {
          all.events.push(...outcome.value.events)
          all.errors.push(...outcome.value.errors)
        } else {
          all.errors.push({ sourceId: outcome.item.id, message: errorMessage(outcome.error) })
        }
      }
      return all
    },
  }
}
