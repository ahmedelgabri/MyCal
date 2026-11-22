import { afterEach, describe, expect, it, vi } from '@effect/vitest'
import { Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'

import type { Codec } from '../accounts/store'
import { TimedOut } from '../errors'
import { openEventStore, type EventStore } from '../store/event-store'
import { createFeedService, fetchFeed } from './service'

const plain = {
  encrypt: async (text: string): Promise<string> => text,
  decrypt: async (text: string): Promise<{ plain: string; stale: boolean }> => ({ plain: text, stale: false }),
}

const service = (
  store: EventStore = openEventStore(':memory:'),
  codec: Codec = plain,
): ReturnType<typeof createFeedService> =>
  createFeedService({
    store,
    codec,
    allowsUrl: (url) => url.protocol === 'https:',
    onEventsChanged: vi.fn<() => void>(),
    onFeedsChanged: vi.fn<() => void>(),
  })

describe('adding a calendar from a link', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('refuses a link that gives a web page, also when the user gave it a name', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html>Sign in</html>', { status: 200 }))
    const feeds = service()
    await expect(feeds.add('https://calendars.example/office', 'Office')).rejects.toThrow('does not give a calendar')
    expect(await feeds.list()).toEqual([])
  })
})

/** A server that takes the request and never answers. Keeps each request's signal, to see it ended. */
function silentServer(): AbortSignal[] {
  const signals: AbortSignal[] = []
  vi.stubGlobal('fetch', async (_url: URL, init: RequestInit) => {
    if (init.signal) signals.push(init.signal)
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
      expect(yield* Fiber.join(fetching)).toBeInstanceOf(TimedOut)
      expect(signals.map((signal) => signal.aborted)).toEqual([true])
    }),
  )
})

const calendarText = (name: string): string =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', `X-WR-CALNAME:${name}`, 'END:VCALENDAR'].join('\r\n')

describe('a refresh that is still fetching', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('does not bring back a calendar removed meanwhile, nor undo a new name', async () => {
    vi.stubGlobal('fetch', async () => new Response(calendarText('Office')))
    const feeds = service()
    const kept = await feeds.add('https://calendars.example/kept', '')
    const gone = await feeds.add('https://calendars.example/gone', '')

    const answers = Promise.withResolvers<Response>()
    vi.stubGlobal('fetch', async () => (await answers.promise).clone())
    const refreshing = feeds.refresh()
    feeds.rename(kept.id, 'Team')
    feeds.remove(gone.id)
    answers.resolve(new Response(calendarText('Office, changed')))
    await refreshing

    expect((await feeds.list()).map((feed) => [feed.id, feed.title])).toEqual([[kept.id, 'Team']])
  })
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
  decrypt: async (text) => {
    if (text === 'broken') throw new Error('The Keychain said no')
    return { plain: text, stale: false }
  },
}

describe('links that MyCal cannot read', () => {
  it('shows the other calendars when one link cannot be decrypted, and says which', async () => {
    const store = openEventStore(':memory:')
    store.saveFeed(stored('ics:good', 'https://calendars.example/good', meeting))
    store.saveFeed(stored('ics:bad', 'broken', meeting))
    const feeds = await service(store, refusesBroken).list()

    expect(feeds.map((feed) => [feed.id, feed.host])).toEqual([
      ['ics:good', 'calendars.example'],
      ['ics:bad', 'link'],
    ])
    expect(feeds[1]?.error).toContain('The Keychain said no')
  })

  it('encrypts a link again when the key has changed', async () => {
    const store = openEventStore(':memory:')
    store.saveFeed(stored('ics:old', 'https://calendars.example/old', meeting))
    const codec: Codec = {
      encrypt: async (text) => `v2:${text}`,
      decrypt: async (text) => ({ plain: text.replace(/^v2:/u, ''), stale: !text.startsWith('v2:') }),
    }

    await service(store, codec).list()

    expect(store.feeds()[0]?.secretUrl).toBe('v2:https://calendars.example/old')
  })

  it('shows the events of the other calendars when one saved text is no calendar', () => {
    const store = openEventStore(':memory:')
    store.saveFeed(stored('ics:good', 'https://calendars.example/good', meeting))
    store.saveFeed(stored('ics:bad', 'https://calendars.example/bad', '<html>Sign in</html>'))

    const { events, errors } = service(store).events(week)

    expect(events.map((event) => event.title)).toEqual(['Meeting'])
    expect(errors.map((error) => error.sourceId)).toEqual(['ics:bad'])
  })
})
