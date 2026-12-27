import { Cause, Clock, Deferred, Effect, Match, Ref, Schema, Semaphore } from 'effect'
import { constFalse, constTrue } from 'effect/Function'

import {
  ApiError,
  BadAnswer,
  InvalidInput,
  Offline,
  SignedOutError,
  SignInExpiredError,
  SignInFailed,
  NotSupported,
  UnknownAccount,
  type DesktopFailed,
  type KeychainFailed,
  type MissingClient,
  type StoreFailed,
} from '../../shared/errors'
import { NO_CALENDAR_ACCESS } from '../../shared/messages'
import { accountOf, isGoogleSource, isICloudSource } from '../../shared/sources'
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
  EventKey,
  ImportedEvent,
  EventsResult,
  InviteReply,
  Provider,
  RoomRef,
  RoomSuggestion,
  SourceError,
  SyncStatus,
  WorkingLocationChange,
} from '../../shared/types'
import type { Written, BlockWrite, WriteAnswer } from '../engine/io'
import type { BlockFacts, OriginalFacts, Unknown } from '../engine/reads'
import type { BlockTag } from '../engine/tag'
import { readIdTokenClaims, refreshTokens, signIn, type TokenError, type TokenSet } from '../oauth/oauth'
import type { PendingWrite } from '../pending-writes'
import type { Providers } from '../providers'
import type { ICloudClient, OrdinaryMutation } from '../providers/icloud/client'
import type { ICloudError } from '../providers/icloud/dav'
import { ICloudWriteNotApplied } from '../providers/icloud/ids'
import type {
  FetchedEvents,
  ProviderAdapter,
  RemoteCalendar,
  RequestError,
  SeriesMove,
  TimeRange,
} from '../providers/types'
import { errorMessage, settleEach } from '../settle'
import type { EventStore } from '../store/event-store'
import type { AccountStore } from './store'

interface CachedAccessToken {
  token: string
  expiresAt: number
}

const reminderKey = (minutes: number[] = []): string => minutes.toSorted((a, b) => a - b).join()

/** Refresh a little early so a token never expires mid-request. */
const EXPIRY_MARGIN_MS = 60_000

/** How far around today the store is filled, and how old a stored copy may get before it is filled again. */
const FILL = { monthsBack: 3, monthsAhead: 12, everyMs: 6 * 60 * 60 * 1000 }
export const retainedRange = (day: Date): TimeRange => ({
  start: new Date(day.getFullYear(), day.getMonth() - FILL.monthsBack, 1),
  end: new Date(day.getFullYear(), day.getMonth() + FILL.monthsAhead + 1, 1),
})

/** How often an iCloud calendar is asked for changes while the window has the focus. */
const WATCHED_POLL_MS = 60_000

const nearRange = (day: Date): TimeRange => ({
  start: new Date(day.getFullYear(), day.getMonth(), day.getDate() - 1),
  end: new Date(day.getFullYear(), day.getMonth(), day.getDate() + 2),
})

const calendarSourceId = (accountId: string, calendarId: string): string => `${accountId}/${calendarId}`

export interface AccountService {
  /** With `cachedOnly`, reads stored calendar lists from SQLite without hitting the network. */
  list: (cachedOnly?: boolean) => Effect.Effect<AccountsResult, StoreFailed>
  add: (provider: Provider) => Effect.Effect<Account, SignInError>
  connectICloud: (email: string, password: string, reconnectId?: string) => Effect.Effect<Account, SignInError>
  /** Signs in again to an account whose sign-in the provider no longer accepts. */
  reconnect: (id: string) => Effect.Effect<void, SignInError>
  remove: (id: string) => Effect.Effect<void, StoreFailed>
  /** With `id`, the event gets that ID; see ProviderAdapter.createEvent. */
  createEvent: (
    sourceId: string,
    fields: EventFields,
    id?: string,
    block?: boolean,
  ) => Effect.Effect<CalendarEvent, AccountFailure>
  /** True when iCloud itself answered that it applied the write; false when only a read showed its result. */
  sendICloudWrite: (
    write: PendingWrite,
    keep: (write: PendingWrite) => Effect.Effect<void>,
  ) => Effect.Effect<boolean, AccountFailure>
  blockRevision: (sourceId: string, eventId: string) => Effect.Effect<string, AccountFailure>
  /** Every calendar of every account, as source IDs, as last fetched or stored. */
  sourceIds: () => Effect.Effect<string[], StoreFailed>
  /** For the block engine (`engine/io.ts`). None of these fail: what cannot be read is unknown. */
  blockFacts: (key: EventKey) => Effect.Effect<BlockFacts>
  originalFacts: (key: EventKey) => Effect.Effect<OriginalFacts>
  writeBlock: (key: EventKey, write: BlockWrite, etag: string) => Effect.Effect<WriteAnswer>
  /** Makes a block with the ID `blockId` gives; never overwrites one that is there. */
  createBlock: (sourceId: string, uid: string, fields: EventFields, tag: BlockTag) => Effect.Effect<WriteAnswer>
  importEvent: (sourceId: string, event: ImportedEvent, keepUid: boolean) => Effect.Effect<void, AccountFailure>
  /** `series` keeps where a whole series moves to; see ProviderAdapter.updateEvent. */
  updateEvent: (
    change: EventChange,
    series?: { kept?: SeriesMove; keep: (move: SeriesMove) => Effect.Effect<void> },
  ) => Effect.Effect<void, AccountFailure>
  setCalendarColor: (sourceId: string, color: string) => Effect.Effect<void, AccountFailure>
  /**
   * True when the account itself confirmed a delete held to the event with `uid`: see
   * ProviderAdapter.deleteEvent and ICloudClient.delete.
   */
  deleteEvent: (
    sourceId: string,
    eventId: string,
    scope: EditScope,
    notifyGuests?: boolean,
    revision?: string,
    uid?: string,
  ) => Effect.Effect<boolean, AccountFailure>
  moveEvent: (
    sourceId: string,
    eventId: string,
    targetSourceId: string,
    revision?: string,
  ) => Effect.Effect<void, AccountFailure>
  setWorkingLocation: (
    sourceId: string,
    eventId: string,
    change: WorkingLocationChange | null,
  ) => Effect.Effect<void, AccountFailure>
  respond: (
    sourceId: string,
    eventId: string,
    reply: InviteReply,
    scope: EditScope,
    note?: string,
    revision?: string,
  ) => Effect.Effect<void, AccountFailure>
  /** One failing account or calendar must not hide the others' events, so errors are returned per source. */
  events: (range: TimeRange) => Effect.Effect<EventsResult, StoreFailed>
  /** Reads the contacts again for every account that allows it and was last read a day or more ago. */
  refreshContacts: () => Effect.Effect<void, StoreFailed>
  /** Matching contacts from accounts that granted access. */
  searchContacts: (text: string) => Effect.Effect<Contact[], StoreFailed>
  /**
   * Of these addresses, the ones whose calendar a Google account may see, at least when they are busy, as
   * `lookUpPerson` would find; never the user's own. Each answer is kept until MyCal quits.
   */
  seeablePeople: (emails: readonly string[]) => Effect.Effect<ReadonlySet<string>, StoreFailed>
  /**
   * Looks up another person's calendar by its address, through the first account that may see it, and
   * shows it with the user's own. `saved` keeps it for the next start.
   */
  lookUpPerson: (address: string, saved: boolean) => Effect.Effect<void, AccountFailure>
  /**
   * Rooms for an event on this Google calendar whose name has the text: the room calendars the user added
   * in Google Calendar, each with whether it is free for the whole span. Nothing for other calendars.
   */
  searchRooms: (
    sourceId: string,
    text: string,
    span: { start: string; end: string },
  ) => Effect.Effect<RoomSuggestion[], AccountError | InvalidInput>
  removePerson: (sourceId: string) => Effect.Effect<void, StoreFailed>
  /** Keeps a person's calendar that was only looked up. */
  savePerson: (sourceId: string) => Effect.Effect<void, StoreFailed>
  /** How an event repeats, read from its series at the account. */
  repeatOf: (sourceId: string, eventId: string) => Effect.Effect<CurrentRepeat, AccountFailure>
  /** Whether the accounts were reachable the last time MyCal tried. */
  syncStatus: () => SyncStatus
  /**
   * Asks every calendar that was filled what changed since, and stores it. One small request per
   * calendar, so it can run every minute.
   */
  syncChanges: (force?: boolean, watched?: boolean) => Effect.Effect<void, StoreFailed>
  /** The events the store holds for a range, without asking the accounts. */
  storedEvents: (range: TimeRange | 'all') => Effect.Effect<CalendarEvent[], StoreFailed>
  /** Fetches one calendar's events for a range now, stores them and returns them. */
  refreshEvents: (sourceId: string, range: TimeRange) => Effect.Effect<CalendarEvent[], AccountFailure>
  /**
   * Fills the store around today, from 3 months back to 12 months ahead, for every calendar whose stored
   * copy of that span is missing or older than 6 hours. After it, moving through the calendar draws from
   * the store, also without a connection.
   */
  fillStore: (now?: Date) => Effect.Effect<void, StoreFailed>
}

export interface AccountServiceDeps {
  providers: Providers
  /** For tests: the stand-in to ask, how often, and the longest wait after failed polls. */
  icloud?: { send: typeof fetch; pollMs?: number; maxBackoffMs?: number }
  openBrowser: (url: string) => Effect.Effect<void, DesktopFailed>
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

const colorSetting = (accountId: string): string => `icloud-colors:${accountId}`

/** The last read of a whole iCloud calendar: when, and how many of its events MyCal could not read. */
const SnapshotSchema = Schema.Struct({ at: Schema.Number, unreadable: Schema.Number })
type Snapshot = typeof SnapshotSchema.Type
const NO_SNAPSHOT: Snapshot = { at: 0, unreadable: 0 }
const snapshotSetting = (sourceId: string): string => `icloud-snapshot:${sourceId}`
/** The colors the user gave an account's iCloud calendars, by calendar ID. */
const ColorsSchema = Schema.Record(Schema.String, Schema.String)
const unreadableText = (count: number): string =>
  `MyCal could not read ${count === 1 ? '1 event' : `${count} events`} on this iCloud calendar. ${count === 1 ? 'It' : 'They'} may be out of date or missing.`
/** How long a Workspace's list of rooms is kept before it is asked for again: rooms change seldom. */
const ROOM_LIST_MS = 60 * 60 * 1000
const CONTACTS_EVERY_MS = 24 * 60 * 60 * 1000
export const MAX_SUGGESTIONS = 8
/** The end of a Google room calendar's address: the rooms a Workspace books through Google Calendar. */
const ROOM_CALENDARS = '@resource.calendar.google.com'

/** Another person's calendar that the user saved, as the event store keeps it. */
const SavedPersonSchema = Schema.Struct({
  accountId: Schema.String,
  email: Schema.String,
  color: Schema.optionalKey(Schema.String),
})
/** Another person's calendar, read through one of the user's accounts. */
type Person = typeof SavedPersonSchema.Type & { saved: boolean }

/** The name under which the event store keeps the people whose calendars the user saved. */
const PEOPLE = 'people'
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

const noICloudOperation = (): Effect.Effect<never, NotSupported> =>
  Effect.fail(new NotSupported({ message: 'This operation is not supported on iCloud calendars.' }))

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

/** What a request to an account can fail with, or what MyCal refuses before asking. */
export type AccountFailure = AccountError | InvalidInput

/** What a sign-in in the browser can fail with. */
type SignInError = AccountError | TokenError | SignInFailed

/** How a request Google or iCloud answered with an error reads to the engine, by its status. */
const apiAnswer = ({ status, message }: ApiError): WriteAnswer => {
  if (status === 404 || status === 410) return { kind: 'missing' }
  if (status === 409 || status === 412) return { kind: 'conflict' }
  if (status === 429) return { kind: 'later', reason: message }
  if (status === 0 || status === 408 || status >= 500) return { kind: 'unclear', reason: message }
  return { kind: 'refused', reason: message }
}

/** The request may have gone out before the connection dropped, or its answer could not be read. */
const unclear = ({ message }: { message: string }): WriteAnswer => ({ kind: 'unclear', reason: message })
/** Nothing was sent, and the same request would be refused again. */
const refused = ({ message }: { message: string }): WriteAnswer => ({ kind: 'refused', reason: message })
/** Nothing was sent: no account, no sign-in, no store. */
const notNow = ({ message }: { message: string }): WriteAnswer => ({ kind: 'later', reason: message })

/** How a refused or failed request reads to the engine. Each kind of failure is named, so a new one must be placed. */
const answerOf = (error: AccountFailure): WriteAnswer =>
  Match.value(error).pipe(
    Match.withReturnType<WriteAnswer>(),
    Match.tagsExhaustive({
      ApiError: apiAnswer,
      Offline: unclear,
      BadAnswer: unclear,
      NotSupported: refused,
      InvalidInput: refused,
      NotFound: notNow,
      NotAGuest: notNow,
      SignedOutError: notNow,
      MissingClient: notNow,
      StoreFailed: notNow,
      KeychainFailed: notNow,
      UnknownAccount: notNow,
    }),
  )

/**
 * Whether a failed read is only "not now". An account that stays signed out, or any other failure, gets a
 * result and backs off: it shows in the sync line and does not hold the pass's deletes.
 */
const notNowRead = (error: AccountFailure): boolean =>
  Match.value(error).pipe(
    Match.withReturnType<boolean>(),
    Match.tagsExhaustive({
      ApiError: ({ status }) => status === 0 || status === 429 || status >= 500,
      Offline: constTrue,
      BadAnswer: constFalse,
      NotSupported: constFalse,
      InvalidInput: constFalse,
      NotFound: constFalse,
      NotAGuest: constFalse,
      SignedOutError: constFalse,
      MissingClient: constFalse,
      StoreFailed: constFalse,
      KeychainFailed: constFalse,
      UnknownAccount: constFalse,
    }),
  )

/** How a failed read reads to the engine: unknown, never "deleted" (Google's 410 is read in its adapter). */
const engineMiss = (error: AccountFailure): Unknown => ({
  kind: 'unknown',
  reason: errorMessage(error),
  ...(notNowRead(error) ? { transient: true } : {}),
})

/** Starts with the people whose calendars the user saved. */
export const createAccountService = (
  store: AccountStore,
  deps: AccountServiceDeps,
): Effect.Effect<AccountService, StoreFailed> =>
  deps.events
    .jsonSetting(PEOPLE, Schema.Array(SavedPersonSchema))
    .pipe(Effect.map((savedPeople) => accountService(store, deps, savedPeople ?? [])))

function accountService(
  store: AccountStore,
  {
    providers,
    icloud,
    openBrowser,
    events: eventStore,
    staleAfterMs,
    onEventsChanged,
    onSyncStatus,
    onAccountsChanged,
  }: AccountServiceDeps,
  savedPeople: readonly (typeof SavedPersonSchema.Type)[],
): AccountService {
  // Accounts removed while MyCal runs. A sync that was running for one goes on and may still store what
  // it fetched; what it stores is taken away again, so nothing of the account stays.
  const removed = new Set<string>()
  const keptFor = <A>(accountId: string, write: Effect.Effect<A, StoreFailed>): Effect.Effect<A, StoreFailed> =>
    write.pipe(Effect.tap(() => (removed.has(accountId) ? eventStore.forget(accountId) : Effect.void)))
  const stored: EventStore = {
    ...eventStore,
    write: (sourceId, ...rest) => keptFor(accountOf(sourceId), eventStore.write(sourceId, ...rest)),
    applyICloudDelta: (sourceId, ...rest) =>
      keptFor(accountOf(sourceId), eventStore.applyICloudDelta(sourceId, ...rest)),
    applyChanges: (sourceId, ...rest) => keptFor(accountOf(sourceId), eventStore.applyChanges(sourceId, ...rest)),
    saveSyncToken: (sourceId, ...rest) => keptFor(accountOf(sourceId), eventStore.saveSyncToken(sourceId, ...rest)),
    saveCalendars: (accountId, calendars) => keptFor(accountId, eventStore.saveCalendars(accountId, calendars)),
    saveContacts: (accountId, ...rest) => keptFor(accountId, eventStore.saveContacts(accountId, ...rest)),
  }
  const accessTokens = new Map<string, CachedAccessToken>()
  const icloudSessions = new Map<string, ICloudClient>()
  const icloudRequests = new Map<string, Semaphore.Semaphore>()
  const dueICloud = new Map<string, { next: number; failures: number; at?: number }>()
  const polling = new Set<string>()
  const pollMs = icloud?.pollMs ?? 5 * 60_000
  const maxBackoffMs = icloud?.maxBackoffMs ?? Number.POSITIVE_INFINITY
  // When each iCloud calendar was last read in full, and how many of its events MyCal could not read then.
  // Kept in the store, so a restart neither reads every calendar in full again nor loses the warning.
  const snapshots = new Map<string, Snapshot>()
  const snapshotOf = (sourceId: string): Effect.Effect<Snapshot, StoreFailed> => {
    const known = snapshots.get(sourceId)
    if (known) return Effect.succeed(known)
    return stored.jsonSetting(snapshotSetting(sourceId), SnapshotSchema).pipe(
      Effect.map((read) => {
        const saved = read ?? NO_SNAPSHOT
        snapshots.set(sourceId, saved)
        return saved
      }),
    )
  }
  const saveSnapshot = (sourceId: string, snapshot: Snapshot): Effect.Effect<void, StoreFailed> =>
    Effect.suspend(() => {
      snapshots.set(sourceId, snapshot)
      return stored.saveSetting(snapshotSetting(sourceId), JSON.stringify(snapshot))
    })
  // A reconnect reads in full again: what was read under the old password may be from another state.
  const snapshotsFrom = new Map<string, number>()
  const resetICloudPoll = (accountId: string): Effect.Effect<void> =>
    Clock.currentTimeMillis.pipe(
      Effect.map((now) => {
        snapshotsFrom.set(accountId, now)
        for (const sourceId of dueICloud.keys()) if (sourceId.startsWith(`${accountId}/`)) dueICloud.delete(sourceId)
      }),
    )
  // Serialize iCloud requests with cache commits and disconnect so a late reply cannot restore stale data.
  const exclusive = <A, E>(accountId: string, effect: Effect.Effect<A, E>): Effect.Effect<A, E> => {
    if (!isICloudSource(accountId)) return effect
    let gate = icloudRequests.get(accountId)
    if (!gate) {
      gate = Semaphore.makeUnsafe(1)
      icloudRequests.set(accountId, gate)
    }
    return Semaphore.withPermits(gate, 1, effect)
  }

  const icloudColors = (id: string): Effect.Effect<Record<string, string>, StoreFailed> =>
    stored.jsonSetting(colorSetting(id), ColorsSchema).pipe(Effect.map((colors) => colors ?? {}))
  // Calendar lists change rarely; events reuse the last list instead of fetching it each time.
  const calendarLists = new Map<string, RemoteCalendar[]>()

  // Accounts whose sign-in the provider no longer accepts. Asking again would only be refused again.
  const signedOut = new Set<string>()
  /** Whether an account may see a person's calendar, by address, as Google answered until MyCal quits. */
  const seeable = new Map<string, boolean>()

  // The calendars of an account load at once; when the token has run out, they share one request for a new one.
  const tokenRequests = new Map<string, Deferred.Deferred<string, TokenFailure>>()

  const accessTokenFor = (account: Account): Effect.Effect<string, TokenFailure> =>
    Effect.clockWith((clock) => {
      const cached = accessTokens.get(account.id)
      if (cached && cached.expiresAt - EXPIRY_MARGIN_MS > clock.currentTimeMillisUnsafe()) {
        return Effect.succeed(cached.token)
      }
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

  const newAccessToken = Effect.fn('accounts.newAccessToken')(function* (
    account: Account,
  ): Effect.fn.Return<string, TokenFailure> {
    const client = yield* providers.google.oauthClient()
    const tokens = yield* refreshTokens(client, yield* store.getSecret(account.id)).pipe(
      Effect.catchTag('SignInExpiredError', () =>
        Effect.suspend(() => {
          signedOut.add(account.id)
          onAccountsChanged()
          return Effect.fail(signInAgain(account))
        }),
      ),
    )
    // Google may send a new refresh token with an access token; keep the newest one. The account may have
    // been removed while Google answered: it stays removed.
    if (hasText(tokens.refreshToken)) yield* store.keepSecret(account.id, tokens.refreshToken)

    accessTokens.set(account.id, { token: tokens.accessToken, expiresAt: tokens.expiresAt })
    return tokens.accessToken
  })

  // Each account's last answer. What MyCal shows is the worst of them, so one account that answers does
  // not hide another that fails.
  const answers = new Map<string, Omit<SyncStatus, 'lastSuccess'>>()
  let sync: SyncStatus = { state: 'ok', lastSuccess: null, message: '' }
  const setSync = (accountId: string, answer: Omit<SyncStatus, 'lastSuccess'> | null): Effect.Effect<void> =>
    Clock.currentTimeMillis.pipe(
      Effect.map((now) => {
        // A request that was running for a removed account can still end after the removal.
        if (answer === null || removed.has(accountId)) answers.delete(accountId)
        else answers.set(accountId, answer)
        const all = [...answers.values()]
        const worst = all.find(({ state }) => state === 'error') ??
          all.find(({ state }) => state === 'offline') ?? { state: 'ok', message: '' }
        const lastSuccess = answer?.state === 'ok' ? now : sync.lastSuccess
        const changed = worst.state !== sync.state || worst.message !== sync.message
        sync = { ...worst, lastSuccess }
        if (changed) onSyncStatus(sync)
      }),
    )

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
  const noteReach = <A, E>(account: Account, request: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    request.pipe(
      Effect.tap(() => setSync(account.id, { state: 'ok', message: '' })),
      Effect.tapCause((cause) => {
        const error = Cause.squash(cause)
        if (account.provider === 'icloud' && error instanceof UnknownAccount) return Effect.void
        const offline = error instanceof Offline
        return setSync(account.id, {
          state: offline ? 'offline' : 'error',
          message: offline
            ? `No connection to ${account.provider === 'icloud' ? 'iCloud' : 'Google'}`
            : errorMessage(error),
        })
      }),
    )

  const reach = <A, E>(
    account: Account,
    request: (token: string) => Effect.Effect<A, E>,
  ): Effect.Effect<A, E | TokenFailure> => noteReach(account, withToken(account, request))

  // Load iCloud CalDAV, ical.js, timezones-ical-library and xmldom lazily so Google-only starts never parse them.
  const startICloud = (email: string, password: string, expected?: string): Effect.Effect<ICloudClient, ICloudError> =>
    Effect.tryPromise(async () => import('../providers/icloud/client')).pipe(
      Effect.orDie,
      Effect.flatMap(({ openICloud }) => openICloud({ email, password }, expected, icloud?.send)),
    )

  const withICloud = <A>(
    account: Account,
    run: (client: ICloudClient) => Effect.Effect<A, ICloudError>,
  ): Effect.Effect<A, AccountError> =>
    noteReach(
      account,
      Effect.gen(function* () {
        if (signedOut.has(account.id)) return yield* signInAgain(account)
        let session = icloudSessions.get(account.id)
        if (!session) {
          const password = yield* store.getSecret(account.id)
          session = yield* startICloud(account.email, password, account.id.slice('icloud:'.length))
          icloudSessions.set(account.id, session)
        }
        return yield* run(session)
      }).pipe(
        Effect.catchTag('ApiError', (error): Effect.Effect<never, ApiError | SignedOutError> => {
          if (error.status !== 401) return Effect.fail(error)
          icloudSessions.delete(account.id)
          signedOut.add(account.id)
          onAccountsChanged()
          return Effect.fail(signInAgain(account))
        }),
      ),
    ).pipe(Effect.withSpan('accounts.withICloud'))

  const useCalendar = <A>(
    account: Account,
    google: (token: string) => Effect.Effect<A, RequestError>,
    apple: (client: ICloudClient) => Effect.Effect<A, ICloudError>,
  ): Effect.Effect<A, AccountError> =>
    account.provider === 'icloud' ? withICloud(account, apple) : reach(account, google)

  const saveCalendarList = Effect.fn('accounts.saveCalendarList')(function* (
    account: Account,
    calendars: RemoteCalendar[],
  ): Effect.fn.Return<void, StoreFailed> {
    // Google need not report an event change when its calendar's default alerts change.
    const previous = account.provider === 'google' ? yield* knownCalendars(account) : null
    if (previous) {
      const defaults = new Map(previous.map((c) => [c.id, reminderKey(c.defaultReminders)]))
      const changed = calendars.filter(
        (c) => defaults.has(c.id) && defaults.get(c.id) !== reminderKey(c.defaultReminders),
      )
      for (const { id } of changed) yield* stored.invalidate(calendarSourceId(account.id, id), true)
    }
    yield* stored.saveCalendars(account.id, calendars)
    calendarLists.set(account.id, calendars)
  })

  const fetchCalendarList = (account: Account): Effect.Effect<RemoteCalendar[], AccountError> =>
    exclusive(
      account.id,
      useCalendar(
        account,
        (token) => providers.google.listCalendars(token),
        (client) => client.list,
      ).pipe(Effect.tap((calendars) => saveCalendarList(account, calendars))),
    )

  // Other people's calendars the user looked up. Those not saved are gone when MyCal quits.
  let people: Person[] = savedPeople.map((person) => ({
    ...person,
    saved: true,
  }))
  const keepPeople = (): Effect.Effect<void, StoreFailed> =>
    Effect.suspend(() => {
      const saved = people.filter((person) => person.saved).map(({ saved: _saved, ...person }) => person)
      return stored.saveSetting(PEOPLE, JSON.stringify(saved))
    })
  const personCalendar = ({ email, saved, color }: Person): RemoteCalendar => ({
    id: email,
    title: email,
    writable: false,
    person: { saved },
    ...(color === undefined ? {} : { color }),
  })
  const addPerson = (person: Person): Effect.Effect<void, StoreFailed> =>
    Effect.suspend(() => {
      people.push(person)
      return keepPeople()
    })
  /** The people looked up through an account, as calendars after the account's own. */
  const peopleOf = (account: Account): RemoteCalendar[] =>
    people.filter((person) => person.accountId === account.id).map(personCalendar)

  /** The account's calendars as fetched since MyCal started, else as last stored. */
  const knownCalendars = (account: Account): Effect.Effect<RemoteCalendar[] | null, StoreFailed> =>
    Effect.suspend(() => {
      const fetched = calendarLists.get(account.id)
      return fetched ? Effect.succeed(fetched) : stored.calendars(account.id)
    })

  const updateCalendar = Effect.fn('accounts.updateCalendar')(function* (
    account: Account,
    id: string,
    patch: Pick<RemoteCalendar, 'color' | 'defaultReminders'>,
  ) {
    const current = yield* knownCalendars(account)
    if (!current) return
    const updated = current.map((c) => (c.id === id ? { ...c, ...patch } : c))
    calendarLists.set(account.id, updated)
    yield* stored.saveCalendars(account.id, updated)
  })

  /** The account's calendars: as fetched since MyCal started, else as last stored, else fetched now. */
  const calendarsOf = (account: Account): Effect.Effect<RemoteCalendar[], AccountError> =>
    knownCalendars(account).pipe(
      Effect.flatMap((known) => (known ? Effect.succeed(known) : fetchCalendarList(account))),
      Effect.map((own) => [...own, ...peopleOf(account)]),
    )

  const accountWith = (id: string, unknown: string): Effect.Effect<Account, StoreFailed | UnknownAccount> =>
    store.list().pipe(
      Effect.flatMap((accounts) => {
        const account = accounts.find((a) => a.id === id)
        return account ? Effect.succeed(account) : Effect.fail(new UnknownAccount({ id, message: unknown }))
      }),
    )

  /** Source IDs are `<account id>/<calendar id>`; account IDs never contain a slash. */
  const locate = Effect.fn('accounts.locate')(function* (
    sourceId: string,
  ): Effect.fn.Return<{ account: Account; calendar: RemoteCalendar }, AccountError | InvalidInput> {
    const slash = sourceId.indexOf('/')
    if (slash <= 0) return yield* new InvalidInput({ message: 'Invalid calendar source ID.' })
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

  const invalidate = (sourceIds: string[]): Effect.Effect<void, StoreFailed> =>
    Effect.forEach(sourceIds, (sourceId) => stored.invalidate(sourceId, isICloudSource(sourceId)), { discard: true })

  /**
   * Runs a change made in MyCal. Afterwards the stored events of those calendars are out of date, also
   * when the account refused the change half way, so the next read fetches them again.
   */
  const whileChanging = <A>(
    account: Account,
    sourceIds: string[],
    run: Effect.Effect<A, AccountError>,
  ): Effect.Effect<A, AccountError> =>
    exclusive(
      account.id,
      Effect.suspend(() => {
        const changed = invalidate(sourceIds).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              if (account.provider !== 'icloud') return
              for (const id of sourceIds) dueICloud.delete(id)
              onEventsChanged()
            }),
          ),
        )
        return run.pipe(
          Effect.tap(() => changed),
          Effect.tapError((error) =>
            error instanceof Offline ||
            (account.provider === 'icloud' &&
              (error instanceof SignedOutError ||
                error instanceof ICloudWriteNotApplied ||
                (error instanceof ApiError && error.status === 429)))
              ? Effect.void
              : changed,
          ),
        )
      }),
    )

  const changing = <A>(
    account: Account,
    sourceIds: string[],
    google: (token: string) => Effect.Effect<A, RequestError>,
    apple: (client: ICloudClient) => Effect.Effect<A, ICloudError>,
  ): Effect.Effect<A, AccountError> => whileChanging(account, sourceIds, useCalendar(account, google, apple))

  /** Runs a change that adds an event to a calendar, if MyCal may write to that calendar. */
  const adding = Effect.fn('accounts.adding')(function* <A>(
    sourceId: string,
    add: (provider: ProviderAdapter, token: string, calendar: RemoteCalendar) => Effect.Effect<A, RequestError>,
    apple: (client: ICloudClient, calendar: RemoteCalendar) => Effect.Effect<A, ICloudError>,
  ): Effect.fn.Return<A, AccountFailure> {
    const { account, calendar } = yield* locate(sourceId)
    if (!calendar.writable) return yield* readOnly(calendar)
    return yield* changing(
      account,
      [sourceId],
      (token) => add(providers.google, token, calendar),
      (client) => apple(client, calendar),
    )
  })

  const storeRange = Effect.fn('accounts.storeRange')(function* (
    sourceId: string,
    range: TimeRange,
    fresh: FetchedEvents,
    token?: string | null,
    snapshot: boolean = false,
  ): Effect.fn.Return<boolean, StoreFailed> {
    const now = yield* Clock.currentTimeMillis
    const changed = yield* stored.write(sourceId, range, fresh.events, now, token, fresh.unreadable)
    // Only a read of the whole kept range says how many events cannot be read; a view's range is a part.
    if (!isICloudSource(sourceId) || !(snapshot || token !== undefined)) return changed
    const old = yield* snapshotOf(sourceId)
    const unreadable = fresh.unreadable?.length ?? 0
    yield* saveSnapshot(sourceId, { at: token === undefined || token === null ? old.at : now, unreadable })
    return changed || old.unreadable !== unreadable
  })

  const fetchRange = (
    account: Account,
    calendar: RemoteCalendar,
    sourceId: string,
    range: TimeRange,
  ): Effect.Effect<FetchedEvents, AccountError> =>
    useCalendar(
      account,
      (token) => providers.google.fetchEvents(token, calendar, sourceId, range),
      (client) => client.read(calendar.id, sourceId, range),
    )

  /**
   * Fetches a calendar's whole range, stores it and keeps the sync token that comes with it. Returns
   * true if that changed any stored event.
   */
  const fetchInFull = (
    account: Account,
    calendar: RemoteCalendar,
    range: TimeRange,
    saveToken = true,
  ): Effect.Effect<boolean, AccountError> => {
    const sourceId = calendarSourceId(account.id, calendar.id)
    return exclusive(
      account.id,
      fetchRange(account, calendar, sourceId, range).pipe(
        Effect.flatMap((fresh) =>
          storeRange(sourceId, range, fresh, undefined, saveToken).pipe(
            Effect.tap(() =>
              !saveToken || account.provider === 'icloud'
                ? Effect.void
                : stored.saveSyncToken(sourceId, range, fresh.syncToken ?? null),
            ),
          ),
        ),
      ),
    )
  }

  /** Stores what changed on one calendar since its last sync. Returns true if any stored event changed. */
  const syncCalendar = Effect.fn('accounts.syncCalendar')(function* (
    account: Account,
    calendar: RemoteCalendar,
  ): Effect.fn.Return<boolean, AccountError> {
    const sourceId = calendarSourceId(account.id, calendar.id)
    const last = yield* stored.syncToken(sourceId)
    // No token yet: the fill gets the first one.
    if (!last) return false
    const changes = yield* reach(account, (token) =>
      providers.google.fetchChanges(token, calendar, sourceId, last.token),
    )
    const defaults = changes?.defaultReminders
    if (
      !calendar.person &&
      defaults !== undefined &&
      reminderKey(defaults) !== reminderKey(calendar.defaultReminders)
    ) {
      // Cached events contain the resolved times. Only remember the new defaults once the refresh succeeds.
      const updated = { defaultReminders: defaults }
      const changed = yield* fetchInFull(account, { ...calendar, ...updated }, last.range)
      yield* updateCalendar(account, calendar.id, updated)
      return changed
    }
    const applied = changes ? yield* stored.applyChanges(sourceId, changes.changed, changes.removed) : null
    // The token is too old, or something went that MyCal cannot find: start over.
    if (!changes || !applied || applied.unknown) return yield* fetchInFull(account, calendar, last.range)
    yield* stored.saveSyncToken(sourceId, last.range, changes.syncToken)
    return applied.changed
  })

  const syncICloud = (
    account: Account,
    calendar: RemoteCalendar,
    today: Date,
    force: boolean,
  ): Effect.Effect<boolean, AccountError> => {
    const sourceId = calendarSourceId(account.id, calendar.id)
    const range = retainedRange(today)
    return exclusive(
      account.id,
      Effect.gen(function* () {
        const last = (yield* snapshotOf(sourceId)).at
        const expired =
          (yield* Clock.currentTimeMillis) - last >= FILL.everyMs || last < (snapshotsFrom.get(account.id) ?? 0)
        const cursor = force || expired ? null : yield* stored.syncToken(sourceId)
        if (
          cursor?.range.start.getTime() === range.start.getTime() &&
          cursor.range.end.getTime() === range.end.getTime()
        ) {
          const delta = yield* withICloud(account, (client) => client.sync(calendar.id, sourceId, range, cursor.token))
          if (delta !== null) {
            return yield* stored.applyICloudDelta(sourceId, range, delta, yield* Clock.currentTimeMillis)
          }
        }
        const snapshot = yield* withICloud(account, (client) =>
          Effect.gen(function* () {
            // Read the token first so changes between discovery and the snapshot also arrive in the next delta.
            const token = yield* client.syncToken(calendar.id)
            const readRange = token === null && !force ? nearRange(today) : range
            const fresh = yield* client.read(calendar.id, sourceId, readRange)
            return { token, fresh, readRange }
          }),
        )
        return yield* storeRange(sourceId, snapshot.readRange, snapshot.fresh, snapshot.token)
      }),
    ).pipe(Effect.withSpan('accounts.syncICloud'))
  }

  const pollICloud = Effect.fn('accounts.pollICloud')(function* (
    account: Account,
    calendar: RemoteCalendar,
    force: boolean = false,
    watched: boolean = false,
  ): Effect.fn.Return<boolean, AccountError> {
    const id = calendarSourceId(account.id, calendar.id)
    const last = dueICloud.get(id)
    const now = yield* Clock.currentTimeMillis
    // While the user looks at the window, a calendar that answered last time is asked sooner. The longer
    // wait after a failure stays.
    const due = watched && last?.at !== undefined ? Math.min(last.next, last.at + WATCHED_POLL_MS) : last?.next
    if (!force && (polling.has(id) || (due !== undefined && due > now))) return false
    if (!force) polling.add(id)
    const today = new Date(now)
    const range = force ? retainedRange(today) : nearRange(today)
    const fetch =
      calendar.syncCollection === true
        ? syncICloud(account, calendar, today, force)
        : fetchInFull(account, calendar, range, force)
    return yield* fetch.pipe(
      Effect.tapError((error) =>
        Clock.currentTimeMillis.pipe(
          Effect.map((at) => {
            const disconnected = error instanceof Offline || error instanceof SignedOutError
            const failures = disconnected ? 0 : Math.min(3, (last?.failures ?? 0) + 1)
            const wait = disconnected ? Math.min(pollMs, 60_000) : Math.min(pollMs * 2 ** failures, maxBackoffMs)
            dueICloud.set(id, { next: at + wait, failures })
          }),
        ),
      ),
      Effect.tap(() =>
        Clock.currentTimeMillis.pipe(
          Effect.map((at) => {
            dueICloud.set(id, { next: at + pollMs, failures: 0, at })
          }),
        ),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (!force) polling.delete(id)
        }),
      ),
    )
  })

  /** Each account's Workspace rooms, or null when Google refused the list, and when it was read. */
  const roomLists = new Map<string, { rooms: RoomRef[] | null; at: number }>()
  const workspaceRooms = Effect.fn('accounts.workspaceRooms')(function* (
    account: Account,
  ): Effect.fn.Return<RoomRef[] | null> {
    const kept = roomLists.get(account.id)
    if (kept && (yield* Clock.currentTimeMillis) - kept.at < ROOM_LIST_MS) return kept.rooms
    const rooms = yield* accessTokenFor(account).pipe(
      Effect.flatMap((token) => providers.google.listRooms(token)),
      // A list that cannot be read now is no list; the rooms the user added are offered instead.
      // oxlint-disable-next-line mycal/logged-ignore -- Google refuses the list to an account outside a Workspace.
      Effect.orElseSucceed(() => null),
    )
    roomLists.set(account.id, { rooms, at: yield* Clock.currentTimeMillis })
    return rooms
  })

  const loadContacts = (account: Account, token: string): Effect.Effect<void, RequestError | StoreFailed> =>
    providers.google.fetchContacts(token).pipe(
      Effect.zip(Clock.currentTimeMillis),
      Effect.flatMap(([contacts, now]) => stored.saveContacts(account.id, contacts, now)),
    )

  const signInTo = Effect.fn('accounts.signInTo')(function* (
    provider: Provider,
    loginHint?: string,
  ): Effect.fn.Return<
    { email: string; tokens: TokenSet; refreshToken: string },
    AccountError | TokenError | SignInFailed
  > {
    if (provider !== 'google')
      return yield* new SignInFailed({
        message: 'Use an Apple Account and an app-specific password to connect to iCloud.',
      })
    const adapter = providers.google
    const client = yield* adapter.oauthClient()
    const tokens = yield* signIn(client, openBrowser, loginHint)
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
  const signedIn = Effect.fn('accounts.signedIn')(function* (
    account: Account,
    tokens: TokenSet,
    refreshToken: string,
  ): Effect.fn.Return<void, AccountError> {
    removed.delete(account.id)
    yield* store.save(account, refreshToken)
    accessTokens.set(account.id, { token: tokens.accessToken, expiresAt: tokens.expiresAt })
    roomLists.delete(account.id)
    if (!providers.google.canReadContacts(tokens.scope ?? '')) return yield* stored.clearContacts(account.id)
    // A token failure must still fail sign-in, even when it has the same tag as a People API error.
    const token = yield* accessTokenFor(account)
    yield* loadContacts(account, token).pipe(
      Effect.catchTag(['ApiError', 'Offline', 'BadAnswer'], (error) =>
        Effect.logWarning(`Google contacts: ${errorMessage(error)}`).pipe(
          Effect.andThen(stored.saveContacts(account.id, [], 0)),
        ),
      ),
    )
  })

  const tellIfChanged = (changed: boolean): Effect.Effect<void> =>
    Effect.sync(() => {
      if (changed) onEventsChanged()
    })

  /**
   * Sends one write of a block, alone on its account, and gives the answer as the engine reads it. Once it
   * is done, the stored events get the block as it is now, and lose the IDs in `gone`: the engine
   * counts on a delete taking the stored copy with it.
   */
  const blockWrite = (
    sourceId: string,
    gone: string[],
    send: (account: Account, calendar: RemoteCalendar) => Effect.Effect<Written, AccountFailure>,
  ): Effect.Effect<WriteAnswer> =>
    locate(sourceId).pipe(
      Effect.flatMap(({ account, calendar }) => exclusive(account.id, send(account, calendar))),
      Effect.tap(({ answer, fresh }) =>
        answer.kind === 'done'
          ? stored
              .applyChanges(sourceId, fresh ? [fresh] : [], gone)
              .pipe(Effect.flatMap(({ changed }) => tellIfChanged(changed)))
          : Effect.void,
      ),
      Effect.map(({ answer }) => answer),
      Effect.catch((error) => Effect.succeed(answerOf(error))),
    )

  // One background fetch at a time per calendar and range; the window asks again while one is running.
  const refreshing = new Set<string>()
  /** Last successful incremental or full refresh per calendar so stale revalidation uses sync tokens without looping. */
  const lastRefreshed = Ref.makeUnsafe<ReadonlyMap<string, number>>(new Map())
  const markRefreshed = (sourceId: string): Effect.Effect<void> =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) => Ref.update(lastRefreshed, (map) => new Map([...map, [sourceId, now]]))),
    )

  /**
   * Refreshes a stale cached range in the background: prefers incremental sync when a sync token already
   * covers `range`, falling back to a full range fetch otherwise.
   */
  const revalidateStale = Effect.fn('accounts.revalidateStale')(function* (
    account: Account,
    calendar: RemoteCalendar,
    sourceId: string,
    range: TimeRange,
  ): Effect.fn.Return<boolean, AccountError> {
    const token = yield* stored.syncToken(sourceId)
    const covered =
      token !== null &&
      token.range.start.getTime() <= range.start.getTime() &&
      token.range.end.getTime() >= range.end.getTime()
    if (account.provider === 'icloud' && calendar.syncCollection === true && covered) {
      const changed = yield* pollICloud(account, calendar, false, true)
      yield* markRefreshed(sourceId)
      return changed
    }
    if (account.provider === 'google' && covered) {
      const changed = yield* syncCalendar(account, calendar)
      yield* markRefreshed(sourceId)
      return changed
    }
    const changed = yield* fetchInFull(account, calendar, range, false)
    yield* markRefreshed(sourceId)
    return changed
  })

  /**
   * Fetches a range that was just answered from the store, and tells the window if it changed. A failure
   * is left alone: the stored events stay on screen, and the next read tries again.
   */
  const refreshInBackground = (
    sourceId: string,
    range: TimeRange,
    fetch: Effect.Effect<boolean, AccountError>,
  ): Effect.Effect<void> =>
    Effect.suspend(() => {
      const key = `${sourceId}|${range.start.getTime()}|${range.end.getTime()}`
      if (refreshing.has(key)) return Effect.void
      refreshing.add(key)
      return fetch.pipe(
        Effect.flatMap(tellIfChanged),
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
    const fetch = exclusive(
      account.id,
      fetchRange(account, calendar, sourceId, range).pipe(
        Effect.flatMap((fresh) =>
          storeRange(sourceId, range, fresh).pipe(
            Effect.flatMap(() =>
              (fresh.unreadable?.length ?? 0) === 0
                ? Effect.succeed(fresh.events)
                : stored.read(sourceId, range).pipe(Effect.map((held) => held?.events ?? fresh.events)),
            ),
          ),
        ),
      ),
    )
    return stored.read(sourceId, range).pipe(
      Effect.zip(Clock.currentTimeMillis),
      Effect.zip(Ref.get(lastRefreshed)),
      Effect.flatMap(([[held, now], refreshed]) => {
        if (held !== null) {
          const freshAt = Math.max(held.fetchedAt, refreshed.get(sourceId) ?? 0)
          const stale = now - freshAt >= staleAfterMs
          return (
            stale
              ? refreshInBackground(sourceId, range, revalidateStale(account, calendar, sourceId, range))
              : Effect.void
          ).pipe(Effect.as(held.events))
        }
        return fetch.pipe(
          // Not reachable, and the range is not held in full: show the part that is, if any.
          Effect.catchCause((cause) =>
            stored
              .readAny(sourceId, range)
              .pipe(
                Effect.flatMap((partial) =>
                  partial.fetchedAt === null ? Effect.failCause(cause) : Effect.succeed(partial.events),
                ),
              ),
          ),
        )
      }),
    )
  }

  const accountEvents = Effect.fn('accounts.accountEvents')(function* (
    account: Account,
    range: TimeRange,
  ): Effect.fn.Return<EventsResult, AccountError> {
    const calendars = yield* calendarsOf(account)
    const outcomes = yield* settleEach(calendars, (calendar) => calendarEvents(account, calendar, range))

    const events: CalendarEvent[] = []
    const errors: SourceError[] = []
    for (const outcome of outcomes) {
      const sourceId = calendarSourceId(account.id, outcome.item.id)
      if (outcome.ok) events.push(...outcome.value)
      else errors.push({ sourceId, message: errorMessage(outcome.error) })
      const count = account.provider === 'icloud' ? (yield* snapshotOf(sourceId)).unreadable : 0
      if (count > 0) errors.push({ sourceId, readWarning: true, message: unreadableText(count) })
    }
    return { events, errors }
  })

  /**
   * Runs `run` across every account in parallel and up to 4 calendars per account concurrently (iCloud still
   * serializes per account via `exclusive`), and tells the window once if any stored event changed.
   */
  const everyCalendar = Effect.fn('accounts.everyCalendar')(function* (
    run: (account: Account, calendar: RemoteCalendar) => Effect.Effect<boolean, StoreFailed>,
  ): Effect.fn.Return<void, StoreFailed> {
    const accounts = yield* store.list()
    const results = yield* Effect.forEach(
      accounts,
      (account) =>
        calendarsOf(account).pipe(
          Effect.catchCause(() => Effect.succeed([])),
          Effect.flatMap((calendars) =>
            Effect.forEach(calendars, (calendar) => run(account, calendar), { concurrency: 4 }),
          ),
          Effect.map((flags) => flags.some(Boolean)),
        ),
      { concurrency: 'unbounded' },
    )
    if (results.some(Boolean)) onEventsChanged()
  })

  const accountWithCalendars = Effect.fn('accounts.accountWithCalendars')(function* (
    account: Account,
    own: RemoteCalendar[],
  ): Effect.fn.Return<AccountWithCalendars, StoreFailed> {
    const needsSignIn = signedOut.has(account.id)
    const colors = account.provider === 'icloud' ? yield* icloudColors(account.id) : {}
    const calendars = [...own, ...peopleOf(account)].map((calendar) => ({
      ...calendar,
      color: colors[calendar.id] ?? calendar.color,
    }))
    return {
      ...account,
      calendars: calendars.map((c) => ({ ...c, id: calendarSourceId(account.id, c.id) })),
      ...(needsSignIn ? { needsSignIn } : {}),
    }
  })

  return {
    /** Refetches every calendar list, or returns what is stored locally when `cachedOnly` is true. */
    list: Effect.fn('accounts.list')(function* (cachedOnly = false) {
      if (cachedOnly) {
        const listed = yield* store.list()
        const accounts = yield* Effect.forEach(listed, (account) =>
          knownCalendars(account).pipe(Effect.flatMap((own) => accountWithCalendars(account, own ?? []))),
        )
        return { accounts, errors: [] }
      }
      const outcomes = yield* settleEach(yield* store.list(), fetchCalendarList)

      const withCalendars: AccountWithCalendars[] = []
      const errors: SourceError[] = []
      for (const outcome of outcomes) {
        const account = outcome.item
        const needsSignIn = signedOut.has(account.id)
        // A signed-out account gets its own banner with a button; an error line would say it twice.
        if (!outcome.ok && !needsSignIn) errors.push({ sourceId: account.id, message: errorMessage(outcome.error) })
        const own = outcome.ok ? outcome.value : ((yield* knownCalendars(account)) ?? [])
        withCalendars.push(yield* accountWithCalendars(account, own))
      }
      return { accounts: withCalendars, errors }
    }),

    add: Effect.fn('accounts.add')(function* (provider) {
      const { email, tokens, refreshToken } = yield* signInTo(provider)
      const account: Account = { id: `${provider}:${email}`, provider, email }
      yield* signedIn(account, tokens, refreshToken)
      return account
    }),

    connectICloud: Effect.fn('accounts.connectICloud')(function* (value, submittedPassword, reconnectId) {
      const email = value.trim()
      const password = submittedPassword.trim().replace(/^([a-z]{4})([a-z]{4})([a-z]{4})([a-z]{4})$/iu, '$1-$2-$3-$4')
      if (email.length > 254 || !/^[^\s:@]+@[^\s:@]+$/u.test(email) || !/^[a-z]{4}(?:-[a-z]{4}){3}$/iu.test(password)) {
        return yield* new SignInFailed({
          message: 'Enter the Apple Account email and a MyCal app-specific password.',
        })
      }
      const prior =
        reconnectId === undefined ? undefined : yield* accountWith(reconnectId, 'That account is no longer in MyCal.')
      if (prior && prior.provider !== 'icloud')
        return yield* new SignInFailed({ message: 'This is not an iCloud account.' })
      const client = yield* startICloud(email, password, prior?.id.slice('icloud:'.length))
      const calendars = yield* client.verify
      const account: Account = { id: `icloud:${client.principalId}`, provider: 'icloud', email }
      yield* exclusive(
        account.id,
        Effect.gen(function* () {
          if (prior) yield* accountWith(prior.id, 'That account is no longer in MyCal.')
          removed.delete(account.id)
          yield* store.save(account, password)
          yield* stored.saveCalendars(account.id, calendars)
          calendarLists.set(account.id, calendars)
          icloudSessions.set(account.id, client)
          signedOut.delete(account.id)
          yield* resetICloudPoll(account.id)
          yield* setSync(account.id, { state: 'ok', message: '' })
          onAccountsChanged()
        }),
      )
      return account
    }),

    reconnect: Effect.fn('accounts.reconnect')(function* (id) {
      const account = yield* accountWith(id, 'That account is no longer in MyCal.')
      const { email, tokens, refreshToken } = yield* signInTo(account.provider, account.email)
      // The browser may be signed in to another account; its token must not land under this one.
      if (email !== account.email) {
        return yield* new SignInFailed({ message: `You signed in as ${email}. Sign in as ${account.email}.` })
      }
      yield* signedIn(account, tokens, refreshToken)
      signedOut.delete(account.id)
      onAccountsChanged()
    }),

    refreshContacts: Effect.fn('accounts.refreshContacts')(function* () {
      const due = yield* Effect.filter(
        (yield* store.list()).filter((account) => account.provider === 'google'),
        (account) =>
          stored
            .contactsFetchedAt(account.id)
            .pipe(
              Effect.zipWith(
                Clock.currentTimeMillis,
                (fetchedAt, now) => fetchedAt !== null && now - fetchedAt >= CONTACTS_EVERY_MS,
              ),
            ),
      )
      // A failure leaves the contacts read before; the next check tries again.
      yield* settleEach(due, (account) =>
        accessTokenFor(account).pipe(Effect.flatMap((token) => loadContacts(account, token))),
      )
    }),

    searchContacts: (text) =>
      text.trim() === '' ? Effect.succeed<Contact[]>([]) : stored.searchContacts(text.trim(), MAX_SUGGESTIONS),

    seeablePeople: Effect.fn('accounts.seeablePeople')(function* (emails) {
      const asked = [...new Set(emails.map((email) => email.toLowerCase()))]
      const accounts = (yield* store.list()).filter((account) => account.provider === 'google')
      const own = new Set(accounts.map((account) => account.email.toLowerCase()))
      let unknown = asked.filter((email) => !own.has(email) && !seeable.has(email))
      // Free or busy in the next hour: Google answers with an error for a calendar the account may not see.
      const now = yield* Clock.currentTimeMillis
      const span = { start: new Date(now).toISOString(), end: new Date(now + HOUR_MS).toISOString() }
      let everyAccountAnswered = true
      for (const account of accounts) {
        if (unknown.length === 0) break
        const asking = unknown
        const seen = yield* accessTokenFor(account).pipe(
          Effect.flatMap((token) => providers.google.freeAt(token, asking, span)),
          Effect.map((free) => new Set(free.keys())),
          // Not asked, as when offline: no answer to keep for anyone.
          // oxlint-disable-next-line mycal/logged-ignore -- Offline is expected, and the suggestions say nothing then.
          Effect.orElseSucceed(() => null),
        )
        if (seen === null) everyAccountAnswered = false
        for (const email of seen ?? []) seeable.set(email, true)
        unknown = unknown.filter((email) => seen?.has(email) !== true)
      }
      if (everyAccountAnswered) for (const email of unknown) seeable.set(email, false)
      return new Set(asked.filter((email) => !own.has(email) && seeable.get(email) === true))
    }),

    remove: (id) =>
      exclusive(
        id,
        Effect.gen(function* () {
          removed.add(id)
          signedOut.delete(id)
          accessTokens.delete(id)
          roomLists.delete(id)
          calendarLists.delete(id)
          icloudSessions.delete(id)
          yield* resetICloudPoll(id)
          yield* setSync(id, null)
          people = people.filter((person) => person.accountId !== id)
          yield* keepPeople()
          yield* store.remove(id)
          yield* stored.forget(id)
          if (isICloudSource(id)) yield* stored.saveSetting(colorSetting(id), '{}')
          onEventsChanged()
        }),
      ).pipe(Effect.withSpan('accounts.remove')),

    createEvent: (sourceId, fields, id, block) =>
      adding(
        sourceId,
        (provider, token, calendar) => provider.createEvent(token, calendar, sourceId, fields, id, block),
        (client, calendar) => client.create(calendar.id, sourceId, fields, undefined, false, block),
      ),

    sendICloudWrite: Effect.fn('accounts.sendICloudWrite')(function* (write, keep) {
      const journal = write.icloud
      const sourceId = write.kind === 'update' ? write.change.sourceId : write.sourceId
      const { account, calendar } = yield* locate(sourceId)
      if (journal === undefined || journal.failure !== undefined || account.provider !== 'icloud') {
        return yield* new NotSupported({ message: 'This change cannot be queued for iCloud.' })
      }
      const mutation: OrdinaryMutation = { ...write, uid: journal.uid }
      return yield* whileChanging(
        account,
        [sourceId],
        Effect.gen(function* () {
          const prepared = yield* withICloud(account, (client) =>
            client.prepareOrdinary(calendar.id, sourceId, mutation, journal.attempt),
          )
          if (prepared.attempt !== undefined) {
            yield* keep({ ...write, icloud: { ...journal, attempt: prepared.attempt } })
          }
          const fresh = yield* withICloud(account, () => prepared.run).pipe(
            Effect.tapError((error) => (error instanceof ICloudWriteNotApplied ? keep(write) : Effect.void)),
          )
          yield* stored.applyChanges(sourceId, fresh ? [fresh] : [], write.kind === 'delete' ? [write.id] : [])
          return prepared.sent.acknowledged
        }),
      )
    }),

    blockRevision: (sourceId, eventId) =>
      locate(sourceId).pipe(
        Effect.flatMap(({ account, calendar }) =>
          useCalendar(
            account,
            () => Effect.fail(new NotSupported({ message: 'Only iCloud blocks have a revision.' })),
            (client) => client.blockRevision(calendar.id, eventId),
          ),
        ),
      ),

    sourceIds: () =>
      store.list().pipe(
        Effect.flatMap((accounts) =>
          Effect.forEach(accounts, (account) =>
            knownCalendars(account).pipe(
              // With the people's calendars looked up through it: an event there can be blocked, so it is followed.
              Effect.map((calendars) =>
                [...(calendars ?? []), ...peopleOf(account)].map((calendar) =>
                  calendarSourceId(account.id, calendar.id),
                ),
              ),
            ),
          ),
        ),
        Effect.map((lists) => lists.flat()),
      ),

    blockFacts: ({ sourceId, id }) =>
      locate(sourceId).pipe(
        Effect.flatMap(({ account, calendar }): Effect.Effect<BlockFacts, AccountError> =>
          account.provider === 'icloud'
            ? withICloud(account, (client) => client.blockFacts(calendar.id, sourceId, id))
            : withToken(account, (token) => providers.google.blockFacts(token, calendar, sourceId, id)),
        ),
        Effect.catch((error) => Effect.succeed(engineMiss(error))),
      ),

    originalFacts: ({ sourceId, id }) =>
      locate(sourceId).pipe(
        Effect.flatMap(({ account, calendar }): Effect.Effect<OriginalFacts, AccountError> =>
          account.provider === 'icloud'
            ? withICloud(account, (client) => client.originalFacts(calendar.id, sourceId, id))
            : withToken(account, (token) => providers.google.originalFacts(token, calendar, sourceId, id)),
        ),
        Effect.catch((error) => Effect.succeed(engineMiss(error))),
      ),

    writeBlock: ({ sourceId, id }, write, etag) =>
      blockWrite(sourceId, write.kind === 'delete' ? [id] : [], (account, calendar) =>
        account.provider === 'icloud'
          ? withICloud(account, (client) => client.writeBlock(calendar.id, sourceId, id, write, etag))
          : withToken(account, (token) => providers.google.writeBlock(token, calendar, sourceId, id, write, etag)),
      ),

    createBlock: (sourceId, uid, fields, tag) =>
      blockWrite(sourceId, [], (account, calendar) =>
        account.provider === 'icloud'
          ? withICloud(account, (client) => client.createBlock(calendar.id, sourceId, uid, fields, tag))
          : withToken(account, (token) => providers.google.createBlock(token, calendar, sourceId, uid, fields, tag)),
      ),

    importEvent: (sourceId, event, keepUid) =>
      adding(
        sourceId,
        (provider, token, calendar) => provider.importEvent(token, calendar.id, event, keepUid),
        (client, calendar) => {
          const { guests: _guests, ...fields } = event
          return Effect.asVoid(client.create(calendar.id, sourceId, fields, event, keepUid))
        },
      ),

    updateEvent: (change, series) =>
      locate(change.sourceId).pipe(
        Effect.flatMap(({ account, calendar }) =>
          changing(
            account,
            [change.sourceId],
            (token) => providers.google.updateEvent(token, calendar.id, change, series),
            (client) => client.update(calendar.id, change),
          ),
        ),
      ),

    repeatOf: (sourceId, eventId) =>
      locate(sourceId).pipe(
        Effect.flatMap(({ account, calendar }) =>
          useCalendar(
            account,
            (token) => providers.google.fetchRepeat(token, calendar.id, eventId),
            (client) => client.repeat(calendar.id, eventId),
          ),
        ),
      ),

    setWorkingLocation: (sourceId, eventId, change) =>
      locate(sourceId).pipe(
        Effect.flatMap(({ account, calendar }) =>
          changing(
            account,
            [sourceId],
            (token) => providers.google.setWorkingLocation(token, calendar.id, eventId, change),
            noICloudOperation,
          ),
        ),
      ),

    respond: (sourceId, eventId, reply, scope, note, revision) =>
      locate(sourceId).pipe(
        Effect.flatMap(({ account, calendar }) =>
          changing(
            account,
            [sourceId],
            (token) => providers.google.respond(token, calendar.id, eventId, reply, scope, note),
            (client) => client.respond(calendar.id, eventId, reply, scope, note, revision),
          ),
        ),
      ),

    moveEvent: Effect.fn('accounts.moveEvent')(function* (sourceId, eventId, targetSourceId, revision) {
      const from = yield* locate(sourceId)
      const to = yield* locate(targetSourceId)
      if (from.account.id !== to.account.id) {
        return yield* new InvalidInput({ message: 'Events can only move between calendars of one account.' })
      }
      if (!to.calendar.writable) return yield* readOnly(to.calendar)
      return yield* changing(
        from.account,
        [sourceId, targetSourceId],
        (token) => providers.google.moveEvent(token, from.calendar.id, eventId, to.calendar.id),
        (client) => client.move(from.calendar.id, eventId, to.calendar.id, revision),
      )
    }),

    searchRooms: Effect.fn('accounts.searchRooms')(function* (sourceId, text, span) {
      if (!isGoogleSource(sourceId)) return []
      const { account } = yield* locate(sourceId)
      const typed = text.trim().toLowerCase()
      // The Workspace's own list when Google gives it; otherwise the room calendars the user added.
      const listed = yield* workspaceRooms(account)
      const known =
        listed ??
        (yield* calendarsOf(account))
          .filter((calendar) => calendar.id.endsWith(ROOM_CALENDARS))
          .map((calendar) => ({ email: calendar.id, name: calendar.title }))
      const rooms = known.filter((room) => room.name.toLowerCase().includes(typed)).slice(0, MAX_SUGGESTIONS)
      if (rooms.length === 0) return []
      // Without an answer about free or busy, the rooms are still worth offering.
      const free = yield* accessTokenFor(account).pipe(
        Effect.flatMap((token) =>
          providers.google.freeAt(
            token,
            rooms.map((room) => room.email),
            span,
          ),
        ),
        // oxlint-disable-next-line mycal/logged-ignore -- As above: without an answer, the rooms are offered all the same.
        Effect.orElseSucceed(() => new Map<string, boolean>()),
      )
      return rooms.map((room): RoomSuggestion => {
        const isFree = free.get(room.email)
        return isFree === undefined ? room : { ...room, free: isFree }
      })
    }),

    lookUpPerson: Effect.fn('accounts.lookUpPerson')(function* (address, saved) {
      const email = address.trim().toLowerCase()
      if (!/^[^\s@]+@[^\s@]+$/u.test(email)) {
        return yield* new InvalidInput({ message: `"${address.trim()}" is not a mail address.` })
      }
      const known = people.find((person) => person.email === email)
      if (known) {
        // Looked up before; saving it now is all that can change.
        known.saved ||= saved
        return yield* keepPeople()
      }
      const now = yield* Clock.currentTimeMillis
      const today = { start: new Date(now), end: new Date(now + DAY_MS) }
      // The first account that can see the calendar is the one to use.
      for (const account of yield* store.list()) {
        if (account.provider !== 'google') continue
        const person: Person = { accountId: account.id, email, saved }
        const own = yield* calendarsOf(account)
        if (account.email === email || own.some((calendar) => calendar.id === email)) {
          return yield* new InvalidInput({ message: `${email} is one of your own calendars.` })
        }
        const visible = yield* accessTokenFor(account).pipe(
          Effect.flatMap((token) =>
            providers.google.fetchEvents(token, personCalendar(person), calendarSourceId(account.id, email), today),
          ),
          Effect.as(true),
          // Not visible through this account; another one may be in the same organization.
          Effect.catchTags({
            ApiError: (error) =>
              error.status === 403 || error.status === 404 ? Effect.succeed(false) : Effect.fail(error),
            NotFound: () => Effect.succeed(false),
          }),
        )
        if (visible) return yield* addPerson(person)
      }
      return yield* new InvalidInput({
        message: `MyCal found no calendar for ${email}. It does not exist, or none of your accounts may see when that person is busy.`,
      })
    }),

    removePerson: (sourceId) =>
      Effect.suspend(() => {
        people = people.filter((person) => calendarSourceId(person.accountId, person.email) !== sourceId)
        return keepPeople().pipe(Effect.andThen(stored.forgetCalendar(sourceId)))
      }),

    savePerson: (sourceId) =>
      Effect.suspend(() => {
        people = people.map((person) =>
          calendarSourceId(person.accountId, person.email) === sourceId ? { ...person, saved: true } : person,
        )
        return keepPeople()
      }),

    setCalendarColor: Effect.fn('accounts.setCalendarColor')(function* (sourceId, color) {
      const { account, calendar } = yield* locate(sourceId)
      if (account.provider === 'icloud') {
        if (!/^#[a-f\d]{6}$/iu.test(color)) return yield* new InvalidInput({ message: 'Invalid calendar color.' })
        yield* exclusive(
          account.id,
          icloudColors(account.id).pipe(
            Effect.flatMap((colors) =>
              stored.saveSetting(colorSetting(account.id), JSON.stringify({ ...colors, [calendar.id]: color })),
            ),
          ),
        )
        return
      }
      if (calendar.person) {
        // Another person's calendar is not in the account's list at Google; its color lives here.
        people = people.map((person) =>
          person.accountId === account.id && person.email === calendar.id ? { ...person, color } : person,
        )
        yield* keepPeople()
        return
      }
      yield* useCalendar(
        account,
        (token) => providers.google.setCalendarColor(token, calendar.id, color),
        noICloudOperation,
      )
      yield* updateCalendar(account, calendar.id, { color })
    }),

    deleteEvent: (sourceId, eventId, scope, notifyGuests, revision, uid) =>
      locate(sourceId).pipe(
        Effect.flatMap(({ account, calendar }) =>
          changing(
            account,
            [sourceId],
            (token) => providers.google.deleteEvent(token, calendar.id, eventId, scope, notifyGuests, uid),
            (client) => client.delete(calendar.id, eventId, scope, notifyGuests, revision, uid),
          ),
        ),
      ),

    syncStatus: () => sync,

    storedEvents: Effect.fn('accounts.storedEvents')(function* (range) {
      const sourceIds: string[] = []
      for (const account of yield* store.list()) {
        for (const calendar of [...((yield* knownCalendars(account)) ?? []), ...peopleOf(account)]) {
          sourceIds.push(calendarSourceId(account.id, calendar.id))
        }
      }
      return yield* stored.readAnyMany(sourceIds, range)
    }),

    refreshEvents: Effect.fn('accounts.refreshEvents')(function* (sourceId, range) {
      const { account, calendar } = yield* locate(sourceId)
      return yield* exclusive(
        account.id,
        fetchRange(account, calendar, sourceId, range).pipe(
          Effect.tap((fresh) => storeRange(sourceId, range, fresh).pipe(Effect.flatMap(tellIfChanged))),
          Effect.map(({ events }) => events),
        ),
      )
    }),

    // Today is read when the fill runs: a timer runs the same effect again and again.
    fillStore: (at) =>
      Effect.clockWith((clock) => {
        const now = at ?? new Date(clock.currentTimeMillisUnsafe())
        const range = retainedRange(now)
        return everyCalendar((account, calendar) =>
          stored.fetchedAt(calendarSourceId(account.id, calendar.id), range).pipe(
            Effect.flatMap((fetchedAt) => {
              if (fetchedAt !== null && now.getTime() - fetchedAt < FILL.everyMs) return Effect.succeed(false)
              // Not reachable now; the next fill tries again.
              const fill =
                account.provider === 'icloud' && calendar.syncCollection === true
                  ? syncICloud(account, calendar, now, false)
                  : fetchInFull(account, calendar, range)
              return fill.pipe(Effect.catchCause(() => Effect.succeed(false)))
            }),
          ),
        )
      }),

    syncChanges: (force, watched) =>
      everyCalendar((account, calendar) =>
        (account.provider === 'icloud'
          ? pollICloud(account, calendar, force, watched)
          : syncCalendar(account, calendar)
        ).pipe(Effect.catchCause(() => Effect.succeed(false))),
      ),

    events: Effect.fn('accounts.events')(function* (range) {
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
  }
}
