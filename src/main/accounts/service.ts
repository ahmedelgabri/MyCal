import { Cause, Deferred, Effect } from 'effect'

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
import {
  ApiError,
  BadAnswer,
  InvalidInput,
  isOffline,
  SignedOutError,
  SignInExpiredError,
  SignInFailed,
  UnknownAccount,
  type KeychainFailed,
  type MissingClient,
  type StoreFailed,
} from '../errors'
import { readIdTokenClaims, refreshTokens, signIn, type TokenError, type TokenSet } from '../oauth/oauth'
import type { Providers } from '../providers'
import type { RemoteCalendar, RequestError, SeriesMove, TimeRange } from '../providers/types'
import { errorMessage, settleEach } from '../settle'
import type { EventStore } from '../store/event-store'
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

const signInAgain = (account: Account): SignedOutError =>
  new SignedOutError({
    message: `MyCal is signed out of ${account.email}. Sign in again to see and change its events.`,
  })

const readOnly = (calendar: RemoteCalendar): InvalidInput =>
  new InvalidInput({ message: `${calendar.title} is read-only.` })

/** What getting an access token can fail with. A refresh token the provider refused leaves the account signed out. */
type TokenFailure =
  | Exclude<TokenError, SignInExpiredError>
  | SignedOutError
  | MissingClient
  | StoreFailed
  | KeychainFailed
  | UnknownAccount

/** What a request to an account can fail with. */
type AccountError = RequestError | TokenFailure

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
  const tokenRequests = new Map<string, Deferred.Deferred<string, TokenFailure>>()

  const accessTokenFor = (account: Account): Effect.Effect<string, TokenFailure> =>
    Effect.suspend(() => {
      const cached = accessTokens.get(account.id)
      if (cached && cached.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return Effect.succeed(cached.token)
      if (signedOut.has(account.id)) return Effect.fail(signInAgain(account))

      const running = tokenRequests.get(account.id)
      if (running) return Deferred.await(running)
      const request = Deferred.makeUnsafe<string, TokenFailure>()
      tokenRequests.set(account.id, request)
      return newAccessToken(account).pipe(
        Effect.onExit((exit) => {
          tokenRequests.delete(account.id)
          return Deferred.done(request, exit)
        }),
      )
    })

  const newAccessToken = (account: Account): Effect.Effect<string, TokenFailure> =>
    Effect.gen(function* () {
      const client = yield* providers[account.provider].oauthClient()
      const tokens = yield* refreshTokens(client, yield* store.getRefreshToken(account.id)).pipe(
        Effect.catchTag('SignInExpiredError', () =>
          Effect.suspend(() => {
            signedOut.add(account.id)
            onAccountsChanged()
            return Effect.fail(signInAgain(account))
          }),
        ),
      )
      // Google may send a new refresh token with an access token; keep the newest one.
      if (hasText(tokens.refreshToken)) yield* store.save(account, tokens.refreshToken)

      accessTokens.set(account.id, { token: tokens.accessToken, expiresAt: tokens.expiresAt })
      return tokens.accessToken
    })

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
  const withToken = <A, E>(
    account: Account,
    request: (token: string) => Effect.Effect<A, E>,
  ): Effect.Effect<A, E | TokenFailure> => {
    const once = accessTokenFor(account).pipe(Effect.flatMap(request))
    return once.pipe(
      Effect.catch((error) => {
        if (!(error instanceof ApiError && error.status === 401)) return Effect.fail(error)
        accessTokens.delete(account.id)
        return once
      }),
    )
  }

  /**
   * Runs a request to an account and notes whether the account answered. A request that never got an
   * answer means no connection; an answer that is a refusal is an error.
   */
  const reach = <A, E>(
    account: Account,
    request: (token: string) => Effect.Effect<A, E>,
  ): Effect.Effect<A, E | TokenFailure> =>
    withToken(account, request).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          setSync(account.id, { state: 'ok', message: '' })
        }),
      ),
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          const error = Cause.squash(cause)
          const offline = isOffline(error)
          setSync(account.id, {
            state: offline ? 'offline' : 'error',
            message: offline ? 'No connection to Google' : errorMessage(error),
          })
        }),
      ),
    )

  const fetchCalendarList = (account: Account): Effect.Effect<RemoteCalendar[], AccountError> =>
    reach(account, (token) => providers[account.provider].listCalendars(token)).pipe(
      Effect.tap((calendars) =>
        Effect.sync(() => {
          calendarLists.set(account.id, calendars)
          stored.saveCalendars(account.id, calendars)
        }),
      ),
    )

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
  const addPerson = (person: Person): Effect.Effect<void> =>
    Effect.sync(() => {
      people.push(person)
      keepPeople()
    })
  /** The people looked up through an account, as calendars after the account's own. */
  const peopleOf = (account: Account): RemoteCalendar[] =>
    people.filter((person) => person.accountId === account.id).map((person) => personCalendar(person))

  /** The account's calendars: as fetched since MyCal started, else as last stored, else fetched now. */
  const calendarsOf = (account: Account): Effect.Effect<RemoteCalendar[], AccountError> =>
    Effect.suspend(() => {
      const known = calendarLists.get(account.id) ?? stored.calendars(account.id)
      return known ? Effect.succeed(known) : fetchCalendarList(account)
    }).pipe(Effect.map((own) => [...own, ...peopleOf(account)]))

  const accountWith = (id: string, unknown: string): Effect.Effect<Account, StoreFailed | UnknownAccount> =>
    store.list().pipe(
      Effect.flatMap((accounts) => {
        const account = accounts.find((a) => a.id === id)
        return account ? Effect.succeed(account) : Effect.fail(new UnknownAccount({ id, message: unknown }))
      }),
    )

  /** Source IDs are `<account id>/<calendar id>`; account IDs never contain a slash. */
  const locate = (
    sourceId: string,
  ): Effect.Effect<{ account: Account; calendar: RemoteCalendar }, AccountError | InvalidInput> =>
    Effect.gen(function* () {
      const slash = sourceId.indexOf('/')
      const accountId = sourceId.slice(0, slash)
      const calendarId = sourceId.slice(slash + 1)
      const account = yield* accountWith(accountId, `Unknown account: ${accountId}`)
      const calendars = yield* calendarsOf(account)
      const calendar = calendars.find((c) => c.id === calendarId)
      if (!calendar) {
        return yield* new InvalidInput({ message: 'This calendar is no longer in the account. Reload and try again.' })
      }
      return { account, calendar }
    })

  const invalidate = (sourceIds: string[]): void => {
    for (const sourceId of sourceIds) stored.invalidate(sourceId)
  }

  /**
   * Runs a change made in MyCal. Afterwards the stored events of those calendars are out of date, also
   * when the account refused the change half way, so the next read fetches them again.
   */
  const changing = <A, E>(
    account: Account,
    sourceIds: string[],
    change: (token: string) => Effect.Effect<A, E>,
  ): Effect.Effect<A, E | TokenFailure> =>
    reach(account, change).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          invalidate(sourceIds)
        }),
      ),
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          // Without a connection nothing changed at the account, and the stored events are all there is to show.
          if (!isOffline(Cause.squash(cause))) invalidate(sourceIds)
        }),
      ),
    )

  /**
   * Fetches a calendar's whole range, stores it and keeps the sync token that comes with it. Returns
   * true if that changed any stored event.
   */
  const fetchInFull = (
    account: Account,
    calendar: RemoteCalendar,
    range: TimeRange,
  ): Effect.Effect<boolean, AccountError> => {
    const sourceId = calendarSourceId(account.id, calendar.id)
    return reach(account, (token) => providers[account.provider].fetchEvents(token, calendar, sourceId, range)).pipe(
      Effect.map((fresh) => {
        stored.saveSyncToken(sourceId, range, fresh.syncToken ?? null)
        return stored.write(sourceId, range, fresh.events, Date.now())
      }),
    )
  }

  /** Stores what changed on one calendar since its last sync. Returns true if any stored event changed. */
  const syncCalendar = (account: Account, calendar: RemoteCalendar): Effect.Effect<boolean, AccountError> =>
    Effect.gen(function* () {
      const sourceId = calendarSourceId(account.id, calendar.id)
      const last = stored.syncToken(sourceId)
      // No token yet: the fill gets the first one.
      if (!last) return false
      const changes = yield* reach(account, (token) =>
        providers[account.provider].fetchChanges(token, calendar, sourceId, last.token),
      )
      const applied = changes && stored.applyChanges(sourceId, changes.changed, changes.removed)
      // The token is too old, or something went that MyCal cannot find: start over.
      if (!changes || !applied || applied.unknown) return yield* fetchInFull(account, calendar, last.range)
      stored.saveSyncToken(sourceId, last.range, changes.syncToken)
      return applied.changed
    })

  const suggestsContacts = (): boolean => stored.setting(CONTACT_SUGGESTIONS) === 'on'

  const loadContacts = (account: Account): Effect.Effect<void, AccountError> =>
    accessTokenFor(account).pipe(
      Effect.flatMap((token) => providers[account.provider].fetchContacts(token)),
      Effect.flatMap((contacts) =>
        Effect.sync(() => {
          stored.saveContacts(account.id, contacts, Date.now())
        }),
      ),
    )

  /** Runs the sign-in in the browser. With guest suggestions on, it also asks to read contacts. */
  const signInTo = (
    provider: Provider,
    loginHint?: string,
  ): Effect.Effect<
    { email: string; tokens: TokenSet; refreshToken: string },
    AccountError | TokenError | SignInFailed
  > =>
    Effect.gen(function* () {
      const adapter = providers[provider]
      const client = yield* adapter.oauthClient()
      const scopes = suggestsContacts() ? [...client.scopes, ...adapter.contactScopes] : client.scopes
      const tokens = yield* signIn({ ...client, scopes }, openBrowser, loginHint)
      if (!hasText(tokens.idToken) || !hasText(tokens.refreshToken)) {
        return yield* new BadAnswer({ message: 'The provider did not return an ID token and a refresh token' })
      }
      // A sign-in can end without the calendars: every request would then fail with a 403 that says nothing
      // useful. A provider that does not list what it allowed is taken at its word.
      if (tokens.scope !== undefined && !adapter.canUseCalendars(tokens.scope)) {
        return yield* new SignInFailed({ message: NO_CALENDAR_ACCESS })
      }
      const { idToken, refreshToken } = tokens
      const claims = yield* Effect.try({
        try: () => readIdTokenClaims(idToken),
        catch: (error) => new BadAnswer({ message: errorMessage(error) }),
      })
      return { email: adapter.emailFromClaims(claims), tokens, refreshToken }
    })

  /** Keeps a finished sign-in, and reads the account's contacts if the user allowed that. */
  const signedIn = (account: Account, tokens: TokenSet, refreshToken: string): Effect.Effect<void, AccountError> =>
    Effect.gen(function* () {
      yield* store.save(account, refreshToken)
      accessTokens.set(account.id, { token: tokens.accessToken, expiresAt: tokens.expiresAt })
      if (suggestsContacts() && providers[account.provider].canReadContacts(tokens.scope ?? '')) {
        // The first read says at once if something is missing, such as the People API in the user's project.
        yield* loadContacts(account)
      }
    })

  // One background fetch at a time per calendar and range; the window asks again while one is running.
  const refreshing = new Set<string>()
  /**
   * Fetches a range that was just answered from the store, and tells the window if it changed. A failure
   * is left alone: the stored events stay on screen, and the next read tries again.
   */
  const refreshInBackground = (
    sourceId: string,
    range: TimeRange,
    fetch: Effect.Effect<CalendarEvent[], AccountError>,
  ): Effect.Effect<void> =>
    Effect.suspend(() => {
      const key = `${sourceId}|${range.start.getTime()}|${range.end.getTime()}`
      if (refreshing.has(key)) return Effect.void
      refreshing.add(key)
      return fetch.pipe(
        Effect.flatMap((events) =>
          Effect.sync(() => {
            if (stored.write(sourceId, range, events, Date.now())) onEventsChanged()
          }),
        ),
        // Stored events stay on screen; the next read tries again.
        Effect.catchCause(() => Effect.void),
        Effect.ensuring(
          Effect.sync(() => {
            refreshing.delete(key)
          }),
        ),
        Effect.forkDetach,
        Effect.asVoid,
      )
    })

  const calendarEvents = (
    account: Account,
    calendar: RemoteCalendar,
    range: TimeRange,
  ): Effect.Effect<CalendarEvent[], AccountError> => {
    const sourceId = calendarSourceId(account.id, calendar.id)
    // The token is fetched with the events, so stored events can be shown without a connection.
    const fetch = reach(account, (token) =>
      providers[account.provider].fetchEvents(token, calendar, sourceId, range),
    ).pipe(Effect.map((fetched) => fetched.events))
    return Effect.suspend(() => {
      const held = stored.read(sourceId, range)
      if (held !== null) {
        const stale = Date.now() - held.fetchedAt >= staleAfterMs
        return (stale ? refreshInBackground(sourceId, range, fetch) : Effect.void).pipe(Effect.as(held.events))
      }
      return fetch.pipe(
        Effect.tap((fresh) =>
          Effect.sync(() => {
            stored.write(sourceId, range, fresh, Date.now())
          }),
        ),
        Effect.catchCause((cause) => {
          // Not reachable, and the range is not held in full: show the part that is, if any.
          const partial = stored.readAny(sourceId, range)
          return partial.fetchedAt === null ? Effect.failCause(cause) : Effect.succeed(partial.events)
        }),
      )
    })
  }

  const accountEvents = (account: Account, range: TimeRange): Effect.Effect<EventsResult, AccountError> =>
    Effect.gen(function* () {
      const calendars = yield* calendarsOf(account)
      const outcomes = yield* settleEach(calendars, (calendar) => calendarEvents(account, calendar, range))

      const events: CalendarEvent[] = []
      const errors: SourceError[] = []
      for (const outcome of outcomes) {
        if (outcome.ok) events.push(...outcome.value)
        else
          errors.push({ sourceId: calendarSourceId(account.id, outcome.item.id), message: errorMessage(outcome.error) })
      }
      return { events, errors }
    })

  /**
   * Runs `run` for every calendar, and tells the window if any stored event changed. One calendar after the
   * other: this runs behind the user's own requests and need not be fast.
   */
  const everyCalendar = (
    run: (account: Account, calendar: RemoteCalendar) => Effect.Effect<boolean>,
  ): Effect.Effect<void, StoreFailed> =>
    Effect.gen(function* () {
      let changed = false
      for (const account of yield* store.list()) {
        const calendars = yield* calendarsOf(account).pipe(Effect.catchCause(() => Effect.succeed([])))
        for (const calendar of calendars) if (yield* run(account, calendar)) changed = true
      }
      if (changed) onEventsChanged()
    })

  return {
    /** Refetches every calendar list. A failing account still appears, with its last known calendars. */
    list: async () =>
      Effect.runPromise(
        Effect.gen(function* () {
          const outcomes = yield* settleEach(yield* store.list(), fetchCalendarList)

          const withCalendars: AccountWithCalendars[] = []
          const errors: SourceError[] = []
          for (const outcome of outcomes) {
            const account = outcome.item
            const needsSignIn = signedOut.has(account.id)
            // A signed-out account gets its own banner with a button; an error line would say it twice.
            if (!outcome.ok && !needsSignIn) errors.push({ sourceId: account.id, message: errorMessage(outcome.error) })
            const own = outcome.ok
              ? outcome.value
              : (calendarLists.get(account.id) ?? stored.calendars(account.id) ?? [])
            const calendars = [...own, ...peopleOf(account)]
            withCalendars.push({
              ...account,
              calendars: calendars.map((c) => ({ ...c, id: calendarSourceId(account.id, c.id) })),
              ...(needsSignIn ? { needsSignIn } : {}),
              ...(stored.contactsFetchedAt(account.id) === null ? {} : { contacts: true as const }),
            })
          }
          return { accounts: withCalendars, errors }
        }),
      ),

    add: async (provider) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const { email, tokens, refreshToken } = yield* signInTo(provider)
          const account: Account = { id: `${provider}:${email}`, provider, email }
          yield* signedIn(account, tokens, refreshToken)
          return account
        }),
      ),

    reconnect: async (id) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const account = yield* accountWith(id, 'That account is no longer in MyCal.')
          const { email, tokens, refreshToken } = yield* signInTo(account.provider, account.email)
          // The browser may be signed in to another account; its token must not land under this one.
          if (email !== account.email) {
            yield* new SignInFailed({ message: `You signed in as ${email}. Sign in as ${account.email}.` })
          }
          yield* signedIn(account, tokens, refreshToken)
          signedOut.delete(account.id)
          onAccountsChanged()
        }),
      ),

    setContactSuggestions(enabled: boolean): void {
      stored.saveSetting(CONTACT_SUGGESTIONS, enabled ? 'on' : 'off')
      if (!enabled) stored.clearContacts()
    },

    refreshContacts: async () =>
      Effect.runPromise(
        Effect.gen(function* () {
          if (!suggestsContacts()) return
          const due = (yield* store.list()).filter((account) => {
            const fetchedAt = stored.contactsFetchedAt(account.id)
            return fetchedAt !== null && Date.now() - fetchedAt >= CONTACTS_EVERY_MS
          })
          // A failure leaves the contacts read before; the next day tries again.
          yield* settleEach(due, loadContacts)
        }),
      ),

    searchContacts: (text: string) =>
      suggestsContacts() && text.trim() !== '' ? stored.searchContacts(text.trim(), MAX_SUGGESTIONS) : [],

    remove: async (id) =>
      Effect.runPromise(
        Effect.gen(function* () {
          signedOut.delete(id)
          accessTokens.delete(id)
          calendarLists.delete(id)
          setSync(id, null)
          people = people.filter((person) => person.accountId !== id)
          keepPeople()
          yield* store.remove(id)
          stored.forget(id)
        }),
      ),

    createEvent: async (sourceId, fields, id) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const { account, calendar } = yield* locate(sourceId)
          if (!calendar.writable) return yield* readOnly(calendar)
          return yield* changing(account, [sourceId], (token) =>
            providers[account.provider].createEvent(token, calendar, sourceId, fields, id),
          )
        }),
      ),

    importEvent: async (sourceId, event, keepUid) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const { account, calendar } = yield* locate(sourceId)
          if (!calendar.writable) return yield* readOnly(calendar)
          return yield* changing(account, [sourceId], (token) =>
            providers[account.provider].importEvent(token, calendar.id, event, keepUid),
          )
        }),
      ),

    updateEvent: async (change, series) =>
      Effect.runPromise(
        locate(change.sourceId).pipe(
          Effect.flatMap(({ account, calendar }) =>
            changing(account, [change.sourceId], (token) =>
              providers[account.provider].updateEvent(token, calendar.id, change, series),
            ),
          ),
        ),
      ),

    repeatOf: async (sourceId, eventId) =>
      Effect.runPromise(
        locate(sourceId).pipe(
          Effect.flatMap(({ account, calendar }) =>
            reach(account, (token) => providers[account.provider].fetchRepeat(token, calendar.id, eventId)),
          ),
        ),
      ),

    setWorkingLocation: async (sourceId, eventId, change) =>
      Effect.runPromise(
        locate(sourceId).pipe(
          Effect.flatMap(({ account, calendar }) =>
            changing(account, [sourceId], (token) =>
              providers[account.provider].setWorkingLocation(token, calendar.id, eventId, change),
            ),
          ),
        ),
      ),

    respond: async (sourceId, eventId, reply, scope, note) =>
      Effect.runPromise(
        locate(sourceId).pipe(
          Effect.flatMap(({ account, calendar }) =>
            changing(account, [sourceId], (token) =>
              providers[account.provider].respond(token, calendar.id, eventId, reply, scope, note),
            ),
          ),
        ),
      ),

    moveEvent: async (sourceId, eventId, targetSourceId) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const from = yield* locate(sourceId)
          const to = yield* locate(targetSourceId)
          if (from.account.id !== to.account.id) {
            return yield* new InvalidInput({ message: 'Events can only move between calendars of one account.' })
          }
          if (!to.calendar.writable) return yield* readOnly(to.calendar)
          return yield* changing(from.account, [sourceId, targetSourceId], (token) =>
            providers[from.account.provider].moveEvent(token, from.calendar.id, eventId, to.calendar.id),
          )
        }),
      ),

    lookUpPerson: async (address, saved) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const email = address.trim().toLowerCase()
          if (!/^[^\s@]+@[^\s@]+$/u.test(email)) {
            return yield* new InvalidInput({ message: `"${address.trim()}" is not a mail address.` })
          }
          const known = people.find((person) => person.email === email)
          if (known) {
            // Looked up before; saving it now is all that can change.
            return yield* Effect.sync(() => {
              known.saved ||= saved
              keepPeople()
            })
          }
          const now = Date.now()
          const today = { start: new Date(now), end: new Date(now + DAY_MS) }
          // The first account that can see the calendar is the one to use.
          for (const account of yield* store.list()) {
            const person: Person = { accountId: account.id, email, saved }
            const own = yield* calendarsOf(account)
            if (account.email === email || own.some((calendar) => calendar.id === email)) {
              return yield* new InvalidInput({ message: `${email} is one of your own calendars.` })
            }
            const visible = yield* accessTokenFor(account).pipe(
              Effect.flatMap((token) =>
                providers[account.provider].fetchEvents(
                  token,
                  personCalendar(person),
                  calendarSourceId(account.id, email),
                  today,
                ),
              ),
              Effect.as(true),
              // Not visible through this account; another one may be in the same organization.
              Effect.catchTag('ApiError', (error) =>
                error.status === 403 || error.status === 404 ? Effect.succeed(false) : Effect.fail(error),
              ),
            )
            if (visible) return yield* addPerson(person)
          }
          return yield* new InvalidInput({
            message: `MyCal found no calendar for ${email}. It does not exist, or none of your accounts may see when that person is busy.`,
          })
        }),
      ),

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

    setCalendarColor: async (sourceId, color) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const { account, calendar } = yield* locate(sourceId)
          if (calendar.person) {
            // Another person's calendar is not in the account's list at Google; its color lives here.
            people = people.map((person) =>
              person.accountId === account.id && person.email === calendar.id ? { ...person, color } : person,
            )
            keepPeople()
            return
          }
          yield* reach(account, (token) => providers[account.provider].setCalendarColor(token, calendar.id, color))
          calendarLists.set(
            account.id,
            (calendarLists.get(account.id) ?? []).map((c) => (c.id === calendar.id ? { ...c, color } : c)),
          )
        }),
      ),

    deleteEvent: async (sourceId, eventId, scope, notifyGuests) =>
      Effect.runPromise(
        locate(sourceId).pipe(
          Effect.flatMap(({ account, calendar }) =>
            changing(account, [sourceId], (token) =>
              providers[account.provider].deleteEvent(token, calendar.id, eventId, scope, notifyGuests),
            ),
          ),
        ),
      ),

    syncStatus: () => sync,

    storedEvents: async (range) =>
      Effect.runPromise(
        store
          .list()
          .pipe(
            Effect.map((accounts) =>
              accounts.flatMap((account) =>
                (calendarLists.get(account.id) ?? stored.calendars(account.id) ?? []).flatMap(
                  (calendar) => stored.readAny(calendarSourceId(account.id, calendar.id), range).events,
                ),
              ),
            ),
          ),
      ),

    refreshEvents: async (sourceId, range) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const { account, calendar } = yield* locate(sourceId)
          const { events: fresh } = yield* reach(account, (token) =>
            providers[account.provider].fetchEvents(token, calendar, sourceId, range),
          )
          if (stored.write(sourceId, range, fresh, Date.now())) onEventsChanged()
          return fresh
        }),
      ),

    fillStore: async (now = new Date()) => {
      const range = {
        start: new Date(now.getFullYear(), now.getMonth() - FILL.monthsBack, 1),
        end: new Date(now.getFullYear(), now.getMonth() + FILL.monthsAhead + 1, 1),
      }
      return Effect.runPromise(
        everyCalendar((account, calendar) => {
          const sourceId = calendarSourceId(account.id, calendar.id)
          const held = stored.read(sourceId, range)
          if (held !== null && now.getTime() - held.fetchedAt < FILL.everyMs) return Effect.succeed(false)
          // Not reachable now; the next fill tries again.
          return fetchInFull(account, calendar, range).pipe(Effect.catchCause(() => Effect.succeed(false)))
        }),
      )
    },

    syncChanges: async () =>
      Effect.runPromise(
        // Not reachable now: the next sync tries again with the same token.
        everyCalendar((account, calendar) =>
          syncCalendar(account, calendar).pipe(Effect.catchCause(() => Effect.succeed(false))),
        ),
      ),

    events: async (range) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const outcomes = yield* settleEach(yield* store.list(), (account) => accountEvents(account, range))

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
        }),
      ),
  }
}
