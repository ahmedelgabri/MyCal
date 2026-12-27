import { afterEach, describe, expect, it, vi } from '@effect/vitest'
import { Effect, Fiber, type Scope } from 'effect'
import { TestClock } from 'effect/testing'

import { EMAIL_ICLOUD, PASSWORD_ICLOUD, icsEvent, startFakeICloud } from '../../../e2e/fake-icloud'
import { ApiError, Offline, type StoreFailed } from '../../shared/errors'
import type { Account, CalendarEvent, SyncStatus } from '../../shared/types'
import { makeNotifier } from '../notifier'
import type { Providers } from '../providers'
import { createGoogle, GOOGLE_ENDPOINTS } from '../providers/google'
import type { EventChanges, ProviderAdapter } from '../providers/types'
import { openEventStore, type EventStore } from '../store/event-store'
import { createAccountService, type AccountService } from './service'
import type { AccountStore } from './store'

const account: Account = { id: 'google:me@example.com', provider: 'google', email: 'me@example.com' }
const week = { start: new Date('2026-11-16T00:00:00Z'), end: new Date('2026-11-23T00:00:00Z') }
const standup: CalendarEvent = {
  id: 'standup',
  sourceId: `${account.id}/work`,
  title: 'Standup',
  start: '2026-11-18T09:00:00.000Z',
  end: '2026-11-18T09:30:00.000Z',
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
}

/** A Google that answers, or one that cannot be reached: then `fetch` throws a TypeError, and requests fail as offline. */
function google(reachable: boolean): Providers {
  const answer = <T>(value: T): Effect.Effect<T, Offline> =>
    reachable ? Effect.succeed(value) : Effect.fail(new Offline({ message: 'fetch failed' }))
  // The service gets its access token with a real request to the token address.
  vi.stubGlobal('fetch', async () => {
    if (!reachable) throw new TypeError('fetch failed')
    return Response.json({ access_token: 'token', expires_in: 3600 })
  })
  const adapter: Partial<ProviderAdapter> = {
    oauthClient: () =>
      Effect.succeed({ authorizeUrl: '', tokenUrl: 'https://token.invalid', clientId: 'id', scopes: [] }),
    listCalendars: () => answer([{ id: 'work', title: 'Work', writable: true }]),
    fetchEvents: () => answer({ events: [standup] }),
  }
  return { google: adapter as ProviderAdapter }
}

/** MyCal as it starts: nothing in memory, only what is on disk in `events`. */
function start(
  providers: Providers,
  events: EventStore,
  signedIn: Account[] = [account],
  options: Pick<Parameters<typeof createAccountService>[1], 'icloud'> = {},
): Effect.Effect<{ service: AccountService; statuses: SyncStatus[] }, StoreFailed> {
  let registered = signedIn
  const accounts: AccountStore = {
    list: () => Effect.succeed(registered),
    getSecret: () => Effect.succeed('refresh-token'),
    save: (saved) =>
      Effect.sync(() => {
        registered = [...registered.filter(({ id }) => id !== saved.id), saved]
      }),
    keepSecret: () => Effect.void,
    remove: vi.fn<AccountStore['remove']>((id) =>
      Effect.sync(() => {
        registered = registered.filter((stored) => stored.id !== id)
      }),
    ),
  }
  const statuses: SyncStatus[] = []
  return createAccountService(accounts, {
    ...options,
    providers,
    openBrowser: () => Effect.void,
    events,
    staleAfterMs: 60_000,
    onEventsChanged: vi.fn<() => void>(),
    onAccountsChanged: vi.fn<() => void>(),
    onSyncStatus: (status) => {
      statuses.push(status)
    },
  }).pipe(Effect.map((service) => ({ service, statuses })))
}

const memoryStore = openEventStore(':memory:')

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('account service without a connection', () => {
  it.effect('starts with the calendars and events it stored, and says it is offline', () =>
    Effect.gen(function* () {
      const events = yield* memoryStore
      const online = yield* start(google(true), events)
      expect((yield* online.service.list()).accounts[0]?.calendars).toHaveLength(1)
      expect((yield* online.service.events(week)).events).toHaveLength(1)

      const offline = yield* start(google(false), events)
      const listed = yield* offline.service.list()
      expect(listed.accounts[0]?.calendars.map((c) => c.title)).toEqual(['Work'])
      expect(listed.errors).toHaveLength(1)
      expect((yield* offline.service.events(week)).events.map((e) => e.title)).toEqual(['Standup'])
      expect(offline.service.syncStatus()).toMatchObject({ state: 'offline', message: 'No connection to Google' })
      expect(offline.statuses.at(-1)?.state).toBe('offline')
    }),
  )

  it.effect('fills the store around today, so days never looked at are there without a connection', () =>
    Effect.gen(function* () {
      const events = yield* memoryStore
      const today = new Date('2026-11-18T12:00:00Z')
      yield* (yield* start(google(true), events)).service.fillStore(today)

      const nextSummer = { start: new Date('2027-07-01T00:00:00Z'), end: new Date('2027-07-08T00:00:00Z') }
      const result = yield* (yield* start(google(false), events)).service.events(nextSummer)
      expect(result.errors).toEqual([])
      // Further out than the fill reaches, there is nothing to show.
      const farOut = { start: new Date('2028-07-01T00:00:00Z'), end: new Date('2028-07-08T00:00:00Z') }
      expect((yield* (yield* start(google(false), events)).service.events(farOut)).errors).toHaveLength(1)
    }),
  )
})

/** A service whose only account kind is iCloud, with the stand-in it asks. */
const withICloud = Effect.gen(function* () {
  // The events of these tests are around the real time, so the service's clock starts there too.
  yield* TestClock.setTime(Date.now())
  const fake = yield* Effect.acquireRelease(Effect.promise(startFakeICloud), (dav) => Effect.promise(dav.close))
  const { service } = yield* start({ google: {} as ProviderAdapter }, yield* memoryStore, [], {
    icloud: { send: fake.fetchDAV },
  })
  return { fake, service }
})

it.effect('polls iCloud on the next sync after reconnect without waiting out the previous backoff', () =>
  Effect.gen(function* () {
    const { fake, service } = yield* withICloud
    const { id } = yield* service.connectICloud(EMAIL_ICLOUD, PASSWORD_ICLOUD)
    fake.state.mode = 'revoked'
    yield* service.syncChanges(true)
    expect((yield* service.list()).accounts[0]?.needsSignIn).toBe(true)

    fake.state.mode = 'ok'
    const range = { start: new Date(Date.now() - 60_000), end: new Date(Date.now() + 60_000) }
    fake.set(
      'external.ics',
      icsEvent('new-uid', 'New after reconnect', range.start.toISOString(), range.end.toISOString()),
    )
    yield* service.connectICloud(EMAIL_ICLOUD, PASSWORD_ICLOUD, id)
    yield* service.syncChanges()
    expect((yield* service.storedEvents(range)).map(({ title }) => title)).toEqual(['New after reconnect'])
  }),
)

const titles = (service: AccountService): Effect.Effect<string[], StoreFailed> =>
  service.storedEvents(week).pipe(Effect.map((events) => events.map((event) => event.title)))

describe('account service sync', () => {
  const today = new Date('2026-11-18T12:00:00Z')
  const renamed = { ...standup, title: 'Daily sync' }
  const lunch = {
    ...standup,
    id: 'lunch',
    title: 'Lunch',
    start: '2026-11-18T12:00:00.000Z',
    end: '2026-11-18T13:00:00.000Z',
  }

  /** A filled store, and a Google that answers the next sync with `changes`. */
  const filled = (
    changes: EventChanges | null,
  ): Effect.Effect<{ service: AccountService; fetches: () => number }, StoreFailed, Scope.Scope> =>
    Effect.gen(function* () {
      const providers = google(true)
      let fetches = 0
      providers.google.fetchEvents = (): ReturnType<ProviderAdapter['fetchEvents']> =>
        Effect.sync(() => {
          fetches += 1
          return { events: fetches === 1 ? [standup] : [lunch], syncToken: `token-${fetches}` }
        })
      providers.google.fetchChanges = (): ReturnType<ProviderAdapter['fetchChanges']> => Effect.succeed(changes)
      const { service } = yield* start(providers, yield* memoryStore)
      yield* service.fillStore(today)
      return { service, fetches: () => fetches }
    })

  it.effect('updates Google default alerts for cached events without replacing explicit alerts', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(week.start.getTime())
      const provider = createGoogle(GOOGLE_ENDPOINTS, () => Effect.succeed({ id: 'id', secret: 'secret' }))
      const times = { start: { dateTime: standup.start }, end: { dateTime: standup.end } }
      const overrides = [150, 30].map((minutes) => ({ method: 'popup', minutes }))
      const defaultReminders: { method: string; minutes: number }[] = []
      let fullReads = 0
      vi.stubGlobal('fetch', async (url: string) => {
        const { pathname, searchParams } = new URL(url)
        if (pathname.endsWith('/token')) return Response.json({ access_token: 'token', expires_in: 3600 })
        if (pathname.endsWith('/calendarList'))
          return Response.json({ items: [{ id: 'work', summary: 'Work', defaultReminders }] })
        const page = {
          nextSyncToken: 'next',
          ...(searchParams.get('fields')?.includes('defaultReminders') === true ? { defaultReminders } : {}),
        }
        if (searchParams.has('syncToken')) return Response.json({ ...page, items: [] })
        fullReads += 1
        return Response.json({
          ...page,
          items: [
            {
              ...times,
              id: 'default',
              hangoutLink: 'https://meet.google.com/abc-defg-hij',
              reminders: { useDefault: true },
            },
            {
              ...times,
              id: 'custom',
              reminders: { useDefault: false, overrides },
            },
          ],
        })
      })
      const { service } = yield* start({ google: provider }, yield* memoryStore)
      yield* service.fillStore(today)
      defaultReminders.push(
        { method: 'popup', minutes: 120 },
        { method: 'email', minutes: 90 },
        { method: 'popup', minutes: 60 },
      )
      yield* service.syncChanges()
      defaultReminders.reverse()
      yield* service.syncChanges()

      const shown: string[] = []
      const notifier = yield* makeNotifier({
        upcoming: service.storedEvents,
        reread: (event) => Effect.succeed(event),
        enabled: () => true,
        callMinutes: 1,
        show: ({ event, minutes }) =>
          Effect.sync(() => {
            shown.push(`${event.id}:${minutes}`)
          }),
      })
      for (const minutes of [150, 120, 60, 30, 1]) {
        const due = Date.parse(standup.start) - minutes * 60_000
        yield* TestClock.setTime(due - 60_000)
        yield* notifier.plan
        yield* TestClock.setTime(due)
      }
      expect(shown).toEqual(['custom:150', 'default:120', 'default:60', 'custom:30', 'default:1'])
      expect(fullReads).toBe(2)

      const inherited = service.storedEvents(week).pipe(Effect.map((events) => events.find((e) => e.id === 'default')))
      defaultReminders.length = 0
      yield* service.syncChanges()
      expect(yield* inherited).toBeDefined()
      expect(yield* inherited).not.toHaveProperty('reminders')

      defaultReminders.push({ method: 'popup', minutes: 15 })
      yield* service.list()
      yield* service.fillStore(today)
      expect(yield* inherited).toMatchObject({ reminders: [15] })
    }),
  )

  it.effect('stores what changed and what went, without fetching everything again', () =>
    Effect.gen(function* () {
      const changed = yield* filled({ changed: [renamed, lunch], removed: [], syncToken: 'next' })
      yield* changed.service.syncChanges()
      expect(yield* titles(changed.service)).toEqual(['Daily sync', 'Lunch'])

      const removed = yield* filled({ changed: [], removed: ['standup'], syncToken: 'next' })
      yield* removed.service.syncChanges()
      expect(yield* titles(removed.service)).toEqual([])
      expect(removed.fetches()).toBe(1)
    }),
  )

  it.effect('fetches everything again when the token is too old, or when something unknown went', () =>
    Effect.gen(function* () {
      const expired = yield* filled(null)
      yield* expired.service.syncChanges()
      expect(yield* titles(expired.service)).toEqual(['Lunch'])

      // A deleted series comes as one ID, while its occurrences are stored under their own.
      const series = yield* filled({ changed: [], removed: ['some-series'], syncToken: 'next' })
      yield* series.service.syncChanges()
      expect(yield* titles(series.service)).toEqual(['Lunch'])
      expect(series.fetches()).toBe(2)
    }),
  )
})

describe('a signed-out account', () => {
  it.effect('is marked, keeps showing what MyCal holds, and comes back after a new sign-in', () =>
    Effect.gen(function* () {
      const events = yield* memoryStore
      yield* (yield* start(google(true), events)).service.events(week)

      // After a restart the access token is gone, and Google refuses the refresh token.
      const providers = google(true)
      vi.stubGlobal('fetch', async () => Response.json({ error: 'invalid_grant' }, { status: 400 }))
      const { service } = yield* start(providers, events)
      const listed = yield* service.list()
      expect(listed.accounts[0]).toMatchObject({ email: account.email, needsSignIn: true })
      expect(listed.errors).toEqual([])
      expect((yield* service.events(week)).events.map((e) => e.title)).toEqual(['Standup'])
    }),
  )
})

describe('removing an account', () => {
  it.effect('forgets the people looked up through it', () =>
    Effect.gen(function* () {
      const events = yield* memoryStore
      yield* events.saveSetting(
        'people',
        JSON.stringify([
          { accountId: account.id, email: 'ann@example.com' },
          { accountId: 'google:other@example.com', email: 'bob@example.com' },
        ]),
      )
      const { service } = yield* start(google(true), events)

      yield* service.remove(account.id)

      expect(yield* events.setting('people')).toBe(
        JSON.stringify([{ accountId: 'google:other@example.com', email: 'bob@example.com' }]),
      )
    }),
  )

  it.effect('starts with no people when the saved ones cannot be read', () =>
    Effect.gen(function* () {
      const events = yield* memoryStore
      yield* events.saveSetting('people', '[{"accountId": 1}')
      const { service } = yield* start(google(true), events)

      yield* service.remove(account.id)

      expect(yield* events.setting('people')).toBe('[]')
    }),
  )
})

/** The service after its account was removed during a sync, which only then ended with `answer`. */
const removedDuringSync = (
  events: EventStore,
  answer: ReturnType<ProviderAdapter['fetchEvents']>,
): Effect.Effect<AccountService, StoreFailed> =>
  Effect.gen(function* () {
    const providers = google(true)
    const asked = Promise.withResolvers<void>()
    const removed = Promise.withResolvers<void>()
    providers.google.fetchEvents = (): ReturnType<ProviderAdapter['fetchEvents']> =>
      Effect.promise(async () => {
        asked.resolve()
        await removed.promise
      }).pipe(Effect.andThen(answer))
    const { service } = yield* start(providers, events)

    const syncing = yield* Effect.forkChild(Effect.ignore(service.events(week)))
    yield* Effect.promise(async () => asked.promise)
    yield* service.remove(account.id)
    removed.resolve()
    yield* Fiber.join(syncing)
    return service
  })

describe('removing an account while it syncs', () => {
  it.live('keeps nothing of it that the sync fetched after the removal', () =>
    Effect.gen(function* () {
      const events = yield* memoryStore
      yield* removedDuringSync(events, Effect.succeed({ events: [standup] }))

      expect(yield* events.readAny(standup.sourceId, week)).toEqual({ events: [], fetchedAt: null })
      expect(yield* events.calendars(account.id)).toBeNull()
    }),
  )

  it.live('says nothing of a connection that the sync lost', () =>
    Effect.gen(function* () {
      const service = yield* removedDuringSync(
        yield* memoryStore,
        Effect.fail(new Offline({ message: 'fetch failed' })),
      )

      expect(service.syncStatus()).toMatchObject({ state: 'ok', message: '' })
    }),
  )
})

/** A Google that took the access token back: it refuses the first write with a 401, and takes the next. */
function tookTokenBack(): Providers {
  const providers = google(true)
  let refused = false
  providers.google.createEvent = (): ReturnType<ProviderAdapter['createEvent']> =>
    Effect.suspend(() => {
      if (refused) return Effect.succeed(standup)
      refused = true
      return Effect.fail(new ApiError({ status: 401, message: 'Invalid Credentials' }))
    })
  return providers
}

describe('an account that refuses', () => {
  it.effect('gets a new token and tries once more when Google took the old one back', () =>
    Effect.gen(function* () {
      const { service } = yield* start(tookTokenBack(), yield* memoryStore)
      const fields = { title: 'Standup', start: standup.start, end: standup.end, allDay: false, busy: true }

      expect(yield* service.createEvent(standup.sourceId, fields)).toEqual(standup)
    }),
  )
})

describe('people whose calendar an account may see', () => {
  it.effect('asks Google about each address once, never about the own, and keeps no answer it did not get', () =>
    Effect.gen(function* () {
      const providers = google(true)
      const asked: string[][] = []
      let reachable = false
      providers.google.freeAt = (_token, ids) =>
        Effect.suspend(() => {
          asked.push([...ids])
          return reachable
            ? Effect.succeed(new Map(ids.filter((id) => id === 'ada@example.com').map((id) => [id, true] as const)))
            : Effect.fail(new Offline({ message: 'fetch failed' }))
        })
      const { service } = yield* start(providers, yield* memoryStore)
      const people = ['Ada@example.com', 'bob@example.com', 'me@example.com']

      // Not asked: nobody is kept as one whose calendar cannot be seen.
      expect([...(yield* service.seeablePeople(people))]).toEqual([])
      reachable = true
      expect([...(yield* service.seeablePeople(people))]).toEqual(['ada@example.com'])
      expect([...(yield* service.seeablePeople(people))]).toEqual(['ada@example.com'])
      expect(asked).toEqual([
        ['ada@example.com', 'bob@example.com'],
        ['ada@example.com', 'bob@example.com'],
      ])
    }),
  )
})
