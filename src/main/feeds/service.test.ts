import { afterEach, describe, expect, it, vi } from 'vitest'

import { openEventStore } from '../store/event-store'
import { createFeedService } from './service'

const plain = {
  encrypt: async (text: string): Promise<string> => text,
  decrypt: async (text: string): Promise<{ plain: string; stale: boolean }> => ({ plain: text, stale: false }),
}

const service = (): ReturnType<typeof createFeedService> =>
  createFeedService({
    store: openEventStore(':memory:'),
    codec: plain,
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
