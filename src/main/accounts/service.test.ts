import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError, Offline } from '../../shared/errors'
import type { Account, CalendarEvent, SyncStatus } from '../../shared/types'
import type { Providers } from '../providers'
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
): { service: AccountService; statuses: SyncStatus[] } {
  const accounts: AccountStore = {
    list: () => Effect.succeed(signedIn),
    getRefreshToken: () => Effect.succeed('refresh-token'),
    save: vi.fn<AccountStore['save']>(() => Effect.void),
    remove: vi.fn<AccountStore['remove']>(() => Effect.void),
  }
  const statuses: SyncStatus[] = []
  const service = createAccountService(accounts, {
    providers,
    openBrowser: vi.fn<(url: string) => Promise<void>>(),
    events,
    staleAfterMs: 60_000,
    onEventsChanged: vi.fn<() => void>(),
    onAccountsChanged: vi.fn<() => void>(),
    onSyncStatus: (status) => {
      statuses.push(status)
    },
  })
  return { service, statuses }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('account service without a connection', () => {
  it('starts with the calendars and events it stored, and says it is offline', async () => {
    const events = openEventStore(':memory:')
    const online = start(google(true), events)
    expect((await Effect.runPromise(online.service.list())).accounts[0]?.calendars).toHaveLength(1)
    expect((await Effect.runPromise(online.service.events(week))).events).toHaveLength(1)

    const offline = start(google(false), events)
    const listed = await Effect.runPromise(offline.service.list())
    expect(listed.accounts[0]?.calendars.map((c) => c.title)).toEqual(['Work'])
    expect(listed.errors).toHaveLength(1)
    expect((await Effect.runPromise(offline.service.events(week))).events.map((e) => e.title)).toEqual(['Standup'])
    expect(offline.service.syncStatus()).toMatchObject({ state: 'offline', message: 'No connection to Google' })
    expect(offline.statuses.at(-1)?.state).toBe('offline')
  })

  it('shows the part of a range it holds when the rest cannot be fetched', async () => {
    const events = openEventStore(':memory:')
    await Effect.runPromise(start(google(true), events).service.events(week))

    const wider = { start: week.start, end: new Date('2026-11-30T00:00:00Z') }
    const result = await Effect.runPromise(start(google(false), events).service.events(wider))
    expect(result.events.map((e) => e.title)).toEqual(['Standup'])
    expect(result.errors).toEqual([])
  })

  it('reports an error for a calendar it holds nothing of', async () => {
    const result = await Effect.runPromise(start(google(false), openEventStore(':memory:')).service.events(week))
    expect(result.events).toEqual([])
    expect(result.errors).toHaveLength(1)
  })

  it('fills the store around today, so days never looked at are there without a connection', async () => {
    const events = openEventStore(':memory:')
    const today = new Date('2026-11-18T12:00:00Z')
    await Effect.runPromise(start(google(true), events).service.fillStore(today))

    const nextSummer = { start: new Date('2027-07-01T00:00:00Z'), end: new Date('2027-07-08T00:00:00Z') }
    const result = await Effect.runPromise(start(google(false), events).service.events(nextSummer))
    expect(result.errors).toEqual([])
    // Further out than the fill reaches, there is nothing to show.
    const farOut = { start: new Date('2028-07-01T00:00:00Z'), end: new Date('2028-07-08T00:00:00Z') }
    expect((await Effect.runPromise(start(google(false), events).service.events(farOut))).errors).toHaveLength(1)
  })
})

const titles = async (service: AccountService): Promise<string[]> =>
  (await Effect.runPromise(service.storedEvents(week))).map((event) => event.title)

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
  async function filled(changes: EventChanges | null): Promise<{
    service: AccountService
    fetches: () => number
  }> {
    const providers = google(true)
    let fetches = 0
    providers.google.fetchEvents = (): ReturnType<ProviderAdapter['fetchEvents']> =>
      Effect.sync(() => {
        fetches += 1
        return { events: fetches === 1 ? [standup] : [lunch], syncToken: `token-${fetches}` }
      })
    providers.google.fetchChanges = (): ReturnType<ProviderAdapter['fetchChanges']> => Effect.succeed(changes)
    const { service } = start(providers, openEventStore(':memory:'))
    await Effect.runPromise(service.fillStore(today))
    return { service, fetches: () => fetches }
  }
  it('stores what changed and what went, without fetching everything again', async () => {
    const changed = await filled({ changed: [renamed, lunch], removed: [], syncToken: 'next' })
    await Effect.runPromise(changed.service.syncChanges())
    expect(await titles(changed.service)).toEqual(['Daily sync', 'Lunch'])

    const removed = await filled({ changed: [], removed: ['standup'], syncToken: 'next' })
    await Effect.runPromise(removed.service.syncChanges())
    expect(await titles(removed.service)).toEqual([])
    expect(removed.fetches()).toBe(1)
  })

  it('fetches everything again when the token is too old, or when something unknown went', async () => {
    const expired = await filled(null)
    await Effect.runPromise(expired.service.syncChanges())
    expect(await titles(expired.service)).toEqual(['Lunch'])

    // A deleted series comes as one ID, while its occurrences are stored under their own.
    const series = await filled({ changed: [], removed: ['some-series'], syncToken: 'next' })
    await Effect.runPromise(series.service.syncChanges())
    expect(await titles(series.service)).toEqual(['Lunch'])
    expect(series.fetches()).toBe(2)
  })
})

describe('a signed-out account', () => {
  it('is marked, keeps showing what MyCal holds, and comes back after a new sign-in', async () => {
    const events = openEventStore(':memory:')
    await Effect.runPromise(start(google(true), events).service.events(week))

    // After a restart the access token is gone, and Google refuses the refresh token.
    const providers = google(true)
    vi.stubGlobal('fetch', async () => Response.json({ error: 'invalid_grant' }, { status: 400 }))
    const { service } = start(providers, events)
    const listed = await Effect.runPromise(service.list())
    expect(listed.accounts[0]).toMatchObject({ email: account.email, needsSignIn: true })
    expect(listed.errors).toEqual([])
    expect((await Effect.runPromise(service.events(week))).events.map((e) => e.title)).toEqual(['Standup'])
  })
})

describe('removing an account', () => {
  it('forgets the people looked up through it', async () => {
    const events = openEventStore(':memory:')
    events.saveSetting(
      'people',
      JSON.stringify([
        { accountId: account.id, email: 'ann@example.com' },
        { accountId: 'google:other@example.com', email: 'bob@example.com' },
      ]),
    )
    const { service } = start(google(true), events)

    await Effect.runPromise(service.remove(account.id))

    expect(events.setting('people')).toBe(
      JSON.stringify([{ accountId: 'google:other@example.com', email: 'bob@example.com' }]),
    )
  })
})

describe('access tokens', () => {
  it('asks for one new token when several calendars of an account need one at once', async () => {
    const providers = google(true)
    providers.google.listCalendars = (): ReturnType<ProviderAdapter['listCalendars']> =>
      Effect.succeed(['work', 'home', 'team'].map((id) => ({ id, title: id, writable: true })))
    let asked = 0
    vi.stubGlobal('fetch', async () => {
      asked += 1
      // A token that ends at once: each use needs a new one, as after it ran out.
      return Response.json({ access_token: 'token', expires_in: 0 })
    })
    const { service } = start(providers, openEventStore(':memory:'))

    await Effect.runPromise(service.events(week))

    // One for the list of calendars, one for the three calendars' events.
    expect(asked).toBe(2)
  })
})

const other: Account = { id: 'google:other@example.com', provider: 'google', email: 'other@example.com' }

/** A Google where the calendars of `failing` answer with an error, and the others answer a moment later. */
function failsFor(failing: Account): Providers {
  const providers = google(true)
  providers.google.fetchEvents = (_token, _calendar, sourceId): ReturnType<ProviderAdapter['fetchEvents']> =>
    sourceId.startsWith(`${failing.id}/`)
      ? Effect.fail(new ApiError({ status: 500, message: 'Backend Error' }))
      : Effect.sleep(10).pipe(Effect.as({ events: [] }))
  return providers
}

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
  it('gets a new token and tries once more when Google took the old one back', async () => {
    const { service } = start(tookTokenBack(), openEventStore(':memory:'))
    const fields = { title: 'Standup', start: standup.start, end: standup.end, allDay: false, busy: true }

    await expect(Effect.runPromise(service.createEvent(standup.sourceId, fields))).resolves.toEqual(standup)
  })

  it('keeps showing its error when another account answers after it', async () => {
    const { service } = start(failsFor(account), openEventStore(':memory:'), [account, other])

    await Effect.runPromise(service.events(week))

    expect(service.syncStatus()).toMatchObject({ state: 'error', message: 'Backend Error' })
  })
})
