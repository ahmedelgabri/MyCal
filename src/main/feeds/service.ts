import { randomUUID } from 'node:crypto'

import { startMs } from '../../shared/event-time'
import type { CalendarEvent, CalendarFeed, EventsResult, FeedPreview } from '../../shared/types'
import type { Codec } from '../accounts/store'
import type { TimeRange } from '../providers/types'
import { errorMessage, settle } from '../settle'
import type { EventStore, FeedRow, StoredFeed } from '../store/event-store'
import { parseFeed, type ParsedFeed } from './ics'

const FETCH_TIMEOUT_MS = 30_000
const YEAR_MS = 365 * 24 * 60 * 60 * 1000
/** A feed larger than this is not a calendar a person keeps. */
const MAX_BYTES = 25 * 1024 * 1024
const GONE = 'That calendar is no longer in MyCal.'

export interface FeedService {
  list: () => Promise<CalendarFeed[]>
  /** Fetches the link, and adds it as a calendar if it gives one. `title` empty takes the feed's own name. */
  add: (link: string, title: string) => Promise<CalendarFeed>
  /** Fetches the link and says what calendar it gives, without adding it. */
  preview: (link: string) => Promise<FeedPreview>
  remove: (sourceId: string) => void
  setColor: (sourceId: string, color: string) => void
  /** Gives a calendar the user's own name for it. */
  rename: (sourceId: string, title: string) => void
  events: (range: TimeRange) => EventsResult
  /** Fetches every feed again and calls `onEventsChanged` if any of them changed. */
  refresh: () => Promise<void>
}

interface Deps {
  store: EventStore
  /** Encrypts the links: a feed's link is all one needs to read the calendar. */
  codec: Codec
  /** Whether a link may be fetched: https, and plain http only where a test serves it locally. */
  allowsUrl: (url: URL) => boolean
  onEventsChanged: () => void
  /** Called when a feed starts or stops failing, so the sidebar can say so. */
  onFeedsChanged: () => void
}

/** Calendar apps hand out feed links as `webcal://`, which means https. */
export function feedUrl(link: string, allowsUrl: (url: URL) => boolean): URL {
  const text = link.trim().replace(/^webcal:\/\//iu, 'https://')
  if (!URL.canParse(text)) throw new Error('That is not a link.')
  const url = new URL(text)
  if (!allowsUrl(url)) throw new Error('MyCal only reads calendars from https links.')
  return url
}

async function fetchFeed(url: URL): Promise<string> {
  const res = await fetch(url, { headers: { Accept: 'text/calendar' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`The link answered ${res.status}.`)
  const text = await res.text()
  if (text.length > MAX_BYTES) throw new Error('The calendar at that link is too large.')
  return text
}

export function createFeedService({ store, codec, allowsUrl, onEventsChanged, onFeedsChanged }: Deps): FeedService {
  // Reading a feed's text takes a moment for a large calendar, so each text is read once, until a fetch changes it.
  const parsed = new Map<string, { fetchedAt: number; feed: ParsedFeed }>()
  const errors = new Map<string, string>()

  function parsedOf({ sourceId, fetchedAt }: FeedRow): ParsedFeed {
    const known = parsed.get(sourceId)
    if (known?.fetchedAt === fetchedAt) return known.feed
    const feed = parseFeed(store.feedText(sourceId))
    parsed.set(sourceId, { fetchedAt, feed })
    return feed
  }

  /** A feed's link. One encrypted with a key from before is encrypted again with today's. */
  async function linkOf(feed: FeedRow): Promise<URL> {
    const { plain, stale } = await codec.decrypt(feed.secretUrl)
    if (stale) store.updateFeed(feed.sourceId, { secretUrl: await codec.encrypt(plain) })
    return new URL(plain)
  }

  async function shown(feed: FeedRow): Promise<CalendarFeed> {
    const own = { id: feed.sourceId, title: feed.title, ...(feed.color === null ? {} : { color: feed.color }) }
    try {
      const { host } = await linkOf(feed)
      const error = errors.get(feed.sourceId)
      return { ...own, host, ...(error === undefined ? {} : { error }) }
    } catch (error) {
      return { ...own, host: 'link', error: `MyCal cannot read this calendar's link: ${errorMessage(error)}` }
    }
  }

  /** Fetches one feed. Returns true if its text changed. A failure keeps the text from before. */
  async function fetchAgain(feed: FeedRow): Promise<boolean> {
    try {
      const text = await fetchFeed(await linkOf(feed))
      // Not a calendar, such as a sign-in page: keep what is there and say so.
      parseFeed(text)
      errors.delete(feed.sourceId)
      if (text === store.feedText(feed.sourceId)) return false
      // Only the text: the user may have renamed or removed the calendar while it was fetched.
      return store.updateFeed(feed.sourceId, { text, fetchedAt: Date.now() })
    } catch (error) {
      const offline = error instanceof TypeError
      errors.set(feed.sourceId, offline ? "No connection to the calendar's link." : errorMessage(error))
      return false
    }
  }

  // The links are decrypted once, not for every time the sidebar asks.
  let listed: CalendarFeed[] = []
  const relist = async (): Promise<void> => {
    listed = await Promise.all(store.feeds().map(async (feed) => shown(feed)))
  }
  const ready = relist()

  return {
    async list() {
      await ready
      return listed
    },

    async add(link, title) {
      const url = feedUrl(link, allowsUrl)
      const text = await fetchFeed(url)
      // Read before it is kept, also when the user gave a name: a text that is no calendar is refused here.
      const calendar = parseFeed(text)
      const feed: StoredFeed = {
        sourceId: `ics:${randomUUID()}`,
        title: title.trim() || (calendar.name ?? url.host),
        color: null,
        secretUrl: await codec.encrypt(url.toString()),
        text,
        fetchedAt: Date.now(),
      }
      store.saveFeed(feed)
      await relist()
      return shown(feed)
    },

    async preview(link) {
      const url = feedUrl(link, allowsUrl)
      const feed = parseFeed(await fetchFeed(url))
      const now = new Date()
      const coming = feed
        .eventsIn('ics:preview', { start: now, end: new Date(now.getTime() + YEAR_MS) })
        .toSorted((a, b) => startMs(a) - startMs(b))
      const [first] = coming
      return { title: feed.name ?? url.host, events: coming.length, ...(first && { next: first.start }) }
    },

    remove(sourceId) {
      store.removeFeed(sourceId)
      parsed.delete(sourceId)
      errors.delete(sourceId)
      listed = listed.filter((feed) => feed.id !== sourceId)
    },

    setColor(sourceId, color) {
      if (!store.updateFeed(sourceId, { color })) throw new Error(GONE)
      listed = listed.map((f) => (f.id === sourceId ? { ...f, color } : f))
    },

    rename(sourceId, title) {
      const name = title.trim()
      if (name === '') throw new Error('A calendar needs a name.')
      if (!store.updateFeed(sourceId, { title: name })) throw new Error(GONE)
      listed = listed.map((f) => (f.id === sourceId ? { ...f, title: name } : f))
    },

    events(range) {
      const events: CalendarEvent[] = []
      for (const feed of store.feeds()) {
        // One calendar MyCal cannot read leaves the others shown.
        try {
          events.push(...parsedOf(feed).eventsIn(feed.sourceId, range))
        } catch (error) {
          errors.set(feed.sourceId, errorMessage(error))
        }
      }
      return {
        events,
        errors: [...errors].map(([sourceId, message]) => ({ sourceId, message })),
      }
    },

    async refresh() {
      const failing = JSON.stringify([...errors])
      const outcomes = await settle(store.feeds(), fetchAgain)
      await relist()
      if (JSON.stringify([...errors]) !== failing) onFeedsChanged()
      if (outcomes.some((outcome) => outcome.ok && outcome.value)) onEventsChanged()
    },
  }
}
