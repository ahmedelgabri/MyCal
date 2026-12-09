import { afterEach, describe, expect, it, vi } from '@effect/vitest'
import { Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'

import { KeychainFailed, TimedOut } from '../../shared/errors'
import type { Codec } from '../accounts/store'
import { openEventStore, type EventStore } from '../store/event-store'
import { makeFeedService, fetchFeed } from './service'

const memoryStore = openEventStore(':memory:')

const plain: Codec = {
  encrypt: (text) => Effect.succeed(text),
  decrypt: (text) => Effect.succeed({ plain: text, stale: false }),
}

const service = (store: EventStore, codec: Codec = plain): ReturnType<typeof makeFeedService> =>
  makeFeedService({
    store,
    codec,
    onEventsChanged: vi.fn<() => void>(),
    onFeedsChanged: vi.fn<() => void>(),
  })

describe('adding a calendar from a link', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.effect('refuses a link that gives a web page, also when the user gave it a name', () =>
    Effect.gen(function* () {
      vi.stubGlobal('fetch', async () => new Response('<html>Sign in</html>', { status: 200 }))
      const feeds = yield* service(yield* memoryStore)
      const refused = yield* Effect.flip(feeds.add('https://calendars.example/office', 'Office'))
      expect(refused.message).toContain('does not give a calendar')
      expect(yield* feeds.list()).toEqual([])
    }),
  )
})

/** A server that takes the request and never answers. Keeps each request's signal, to see it ended. */
function silentServer(): AbortSignal[] {
  const signals: AbortSignal[] = []
  vi.stubGlobal('fetch', async (_url: URL, init: RequestInit) => {
    if (init.signal) signals.push(init.signal)
    // @effect-diagnostics-next-line newPromise:off
    return new Promise<Response>(() => {
      // No answer.
    })
  })
  return signals
}

describe('fetching a link', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.effect('gives up on a link that has not answered after 30 seconds, and ends the request', () =>
    Effect.gen(function* () {
      const signals = silentServer()
      const fetching = yield* Effect.forkChild(Effect.flip(fetchFeed(new URL('https://calendars.example/slow'))), {
        startImmediately: true,
      })
      yield* TestClock.adjust('30 seconds')
      const failure = yield* Fiber.join(fetching)
      expect(failure).toBeInstanceOf(TimedOut)
      expect(failure.message).toBe('The link did not answer within 30 seconds.')
      expect(signals.map((signal) => signal.aborted)).toEqual([true])
    }),
  )

  it.effect('follows https redirects and refuses a redirect to plain http', () =>
    Effect.gen(function* () {
      vi.stubGlobal('fetch', async (url: URL) =>
        url.pathname === '/moved'
          ? new Response(null, { status: 302, headers: { location: 'https://calendars.example/final' } })
          : url.pathname === '/downgrade'
            ? new Response(null, { status: 302, headers: { location: 'http://calendars.example/plain' } })
            : new Response(calendarText('Redirected')),
      )
      expect(yield* fetchFeed(new URL('https://calendars.example/moved'))).toContain('Redirected')
      const refused = yield* Effect.flip(fetchFeed(new URL('https://calendars.example/downgrade')))
      expect(refused.message).toContain('https links')
    }),
  )
})

const calendarText = (name: string): string =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', `X-WR-CALNAME:${name}`, 'END:VCALENDAR'].join('\r\n')

describe('a refresh that is still fetching', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.effect('does not bring back a calendar removed meanwhile, nor undo a new name', () =>
    Effect.gen(function* () {
      vi.stubGlobal('fetch', async () => new Response(calendarText('Office')))
      const feeds = yield* service(yield* memoryStore)
      const kept = yield* feeds.add('https://calendars.example/kept', '')
      const gone = yield* feeds.add('https://calendars.example/gone', '')

      const answers = Promise.withResolvers<Response>()
      vi.stubGlobal('fetch', async () => (await answers.promise).clone())
      const refreshing = yield* Effect.forkChild(feeds.refresh(), { startImmediately: true })
      yield* feeds.rename(kept.id, 'Team')
      yield* feeds.remove(gone.id)
      answers.resolve(new Response(calendarText('Office, changed')))
      yield* Fiber.join(refreshing)

      expect((yield* feeds.list()).map((feed) => [feed.id, feed.title])).toEqual([[kept.id, 'Team']])
    }),
  )
})

const stored = (sourceId: string, link: string, text: string): Parameters<EventStore['saveFeed']>[0] => ({
  sourceId,
  title: sourceId,
  color: null,
  secretUrl: link,
  text,
  fetchedAt: 1,
})

const meeting = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:m1',
  'SUMMARY:Meeting',
  'DTSTART:20261123T090000Z',
  'DTEND:20261123T100000Z',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n')
const week = { start: new Date('2026-11-23T00:00:00Z'), end: new Date('2026-11-30T00:00:00Z') }

/** Decrypts every link but the one stored as "broken". */
const refusesBroken: Codec = {
  ...plain,
  decrypt: (text) =>
    text === 'broken'
      ? Effect.fail(new KeychainFailed({ message: 'The Keychain said no' }))
      : Effect.succeed({ plain: text, stale: false }),
}

describe('links that MyCal cannot read', () => {
  it.effect('shows the other calendars when one link cannot be decrypted, and says which', () =>
    Effect.gen(function* () {
      const store = yield* memoryStore
      yield* store.saveFeed(stored('ics:good', 'https://calendars.example/good', meeting))
      yield* store.saveFeed(stored('ics:bad', 'broken', meeting))
      const feeds = yield* (yield* service(store, refusesBroken)).list()

      expect(feeds.map((feed) => [feed.id, feed.host])).toEqual([
        ['ics:good', 'calendars.example'],
        ['ics:bad', 'link'],
      ])
      expect(feeds[1]?.error).toContain('The Keychain said no')
    }),
  )

  it.effect('encrypts a link again when the key has changed', () =>
    Effect.gen(function* () {
      const store = yield* memoryStore
      yield* store.saveFeed(stored('ics:old', 'https://calendars.example/old', meeting))
      const codec: Codec = {
        encrypt: (text) => Effect.succeed(`v2:${text}`),
        decrypt: (text) => Effect.succeed({ plain: text.replace(/^v2:/u, ''), stale: !text.startsWith('v2:') }),
      }

      yield* (yield* service(store, codec)).list()

      expect((yield* store.feeds())[0]?.secretUrl).toBe('v2:https://calendars.example/old')
    }),
  )

  it.effect('shows the events of the other calendars when one saved text is no calendar', () =>
    Effect.gen(function* () {
      const store = yield* memoryStore
      yield* store.saveFeed(stored('ics:good', 'https://calendars.example/good', meeting))
      yield* store.saveFeed(stored('ics:bad', 'https://calendars.example/bad', '<html>Sign in</html>'))

      const { events, errors } = yield* (yield* service(store)).events(week)

      expect(events.map((event) => event.title)).toEqual(['Meeting'])
      expect(errors.map((error) => error.sourceId)).toEqual(['ics:bad'])
    }),
  )
})
