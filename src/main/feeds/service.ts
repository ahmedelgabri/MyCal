import { randomUUID } from 'node:crypto'

import { Cache, Cause, Clock, Duration, Effect, Exit, Fiber, type Scope } from 'effect'

import {
  ApiError,
  BadAnswer,
  InvalidInput,
  Offline,
  TimedOut,
  type KeychainFailed,
  type StoreFailed,
} from '../../shared/errors'
import { startMs } from '../../shared/event-time'
import type { CalendarEvent, CalendarFeed, EventsResult, FeedPreview } from '../../shared/types'
import type { Codec } from '../accounts/store'
import { readCappedText, type TimeRange } from '../providers/types'
import { errorMessage } from '../settle'
import type { EventStore, FeedRow, StoredFeed } from '../store/event-store'
import type { ParsedFeed } from './ics'

const FETCH_TIMEOUT_MS = 30_000
const YEAR_MS = 365 * 24 * 60 * 60 * 1000
/** A feed larger than this is not a calendar a person keeps. */
const MAX_BYTES = 25 * 1024 * 1024
const MAX_REDIRECTS = 5
const GONE = 'That calendar is no longer in MyCal.'

export interface FeedService {
  list: () => Effect.Effect<CalendarFeed[], StoreFailed>
  /** Fetches the link, and adds it as a calendar if it gives one. `title` empty takes the feed's own name. */
  add: (
    link: string,
    title: string,
  ) => Effect.Effect<CalendarFeed, InvalidInput | FetchError | KeychainFailed | StoreFailed>
  /** Fetches the link and says what calendar it gives, without adding it. */
  preview: (link: string) => Effect.Effect<FeedPreview, InvalidInput | FetchError>
  remove: (sourceId: string) => Effect.Effect<void, StoreFailed>
  setColor: (sourceId: string, color: string) => Effect.Effect<void, InvalidInput | StoreFailed>
  /** Gives a calendar the user's own name for it. */
  rename: (sourceId: string, title: string) => Effect.Effect<void, InvalidInput | StoreFailed>
  events: (range: TimeRange) => Effect.Effect<EventsResult, StoreFailed>
  /** Fetches every feed again and calls `onEventsChanged` if any of them changed. */
  refresh: () => Effect.Effect<void, StoreFailed>
}

interface Deps {
  store: EventStore
  /** Encrypts the links: a feed's link is all one needs to read the calendar. */
  codec: Codec
  onEventsChanged: () => void
  /** Called when a feed starts or stops failing, so the sidebar can say so. */
  onFeedsChanged: () => void
}

/**
 * Calendar apps hand out feed links as `webcal://`, which means https. A feed's link carries the calendar;
 * over plain http anyone on the way could read it.
 */
const feedUrl = (link: string): Effect.Effect<URL, InvalidInput> =>
  Effect.suspend(() => {
    const text = link.trim().replace(/^webcal:\/\//iu, 'https://')
    if (!URL.canParse(text)) return Effect.fail(new InvalidInput({ message: 'That is not a link.' }))
    const url = new URL(text)
    if (url.protocol !== 'https:')
      return Effect.fail(new InvalidInput({ message: 'MyCal only reads calendars from https links.' }))
    if (url.username !== '' || url.password !== '')
      return Effect.fail(new InvalidInput({ message: 'MyCal does not accept credentials in a calendar link.' }))
    return Effect.succeed(url)
  })

/** What fetching a feed can fail with. */
export type FetchError = ApiError | Offline | BadAnswer | TimedOut

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

interface HttpValidators {
  etag?: string
  lastModified?: string
}

type ConditionalResult = { modified: false } | { modified: true; text: string; validators: HttpValidators }

/**
 * Fetches a feed with optional HTTP conditional headers (`If-None-Match` / `If-Modified-Since`).
 * Follows redirects manually so every hop stays on https, and streams with a byte limit.
 */
const fetchFeedConditional = (url: URL, validators?: HttpValidators): Effect.Effect<ConditionalResult, FetchError> => {
  const step = Effect.fn('feeds.fetchStep')(function* (
    target: URL,
    redirects: number,
  ): Effect.fn.Return<ConditionalResult, FetchError> {
    if (redirects > MAX_REDIRECTS)
      return yield* new BadAnswer({ message: 'The calendar link redirected too many times.' })
    const headers: Record<string, string> = { Accept: 'text/calendar' }
    if (validators?.etag !== undefined) headers['If-None-Match'] = validators.etag
    if (validators?.lastModified !== undefined) headers['If-Modified-Since'] = validators.lastModified
    const res = yield* Effect.tryPromise({
      try: async (signal) => fetch(target, { headers, redirect: 'manual', signal }),
      catch: (error) => new Offline({ message: errorMessage(error) }),
    })
    if (res.status === 304) {
      // oxlint-disable-next-line mycal/logged-ignore -- Releasing a 304 body has no effect if it fails.
      yield* Effect.ignore(Effect.tryPromise(async () => res.body?.cancel()))
      return { modified: false }
    }
    if (REDIRECT_STATUSES.has(res.status)) {
      // oxlint-disable-next-line mycal/logged-ignore -- Releasing a redirect body has no effect if it fails.
      yield* Effect.ignore(Effect.tryPromise(async () => res.body?.cancel()))
      const location = res.headers.get('location')
      if (location === null || !URL.canParse(location, target)) {
        return yield* new BadAnswer({ message: 'The calendar link redirected to an invalid address.' })
      }
      const next = yield* feedUrl(new URL(location, target).toString()).pipe(
        Effect.mapError((error) => new BadAnswer({ message: error.message })),
      )
      return yield* step(next, redirects + 1)
    }
    if (!res.ok) {
      // oxlint-disable-next-line mycal/logged-ignore -- Releasing an error body has no effect if it fails.
      yield* Effect.ignore(Effect.tryPromise(async () => res.body?.cancel()))
      return yield* new ApiError({ status: res.status, message: `The link answered ${res.status}.` })
    }
    const text = yield* readCappedText(res, {
      maxBytes: MAX_BYTES,
      tooLarge: () => new BadAnswer({ message: 'The calendar at that link is too large.' }),
      interrupted: (error) => new Offline({ message: errorMessage(error) }),
    })
    const etag = res.headers.get('etag') ?? undefined
    const lastModified = res.headers.get('last-modified') ?? undefined
    return {
      modified: true,
      text,
      validators: { ...(etag === undefined ? {} : { etag }), ...(lastModified === undefined ? {} : { lastModified }) },
    }
  })
  return step(url, 0).pipe(
    Effect.timeoutOrElse({
      duration: FETCH_TIMEOUT_MS,
      orElse: () =>
        Effect.fail(new TimedOut({ message: `The link did not answer within ${FETCH_TIMEOUT_MS / 1000} seconds.` })),
    }),
    Effect.withSpan('feeds.fetchFeed'),
  )
}

/**
 * The text at a feed's link. Follows redirects manually so every hop stays on https, and streams with a
 * byte limit so oversized responses stop early.
 */
export const fetchFeed = (url: URL): Effect.Effect<string, FetchError> =>
  fetchFeedConditional(url).pipe(
    Effect.flatMap((result) =>
      result.modified
        ? Effect.succeed(result.text)
        : Effect.fail(new BadAnswer({ message: 'Unexpected 304 response.' })),
    ),
  )

/** Reads a feed's text, loading ical.js lazily so starts with no feeds never parse it. */
const readFeed = (text: string): Effect.Effect<ParsedFeed, BadAnswer> =>
  Effect.tryPromise(async () => import('./ics')).pipe(
    Effect.orDie,
    Effect.flatMap(({ parseFeed }) =>
      Effect.try({ try: () => parseFeed(text), catch: (error) => new BadAnswer({ message: errorMessage(error) }) }),
    ),
  )

const NO_CONNECTION = "No connection to the calendar's link."

/** A feed's link. One encrypted with a key from before is encrypted again with today's. */
const linkOf =
  (store: EventStore, { encrypt, decrypt }: Codec) =>
  (sourceId: string, secretUrl: string): Effect.Effect<URL, KeychainFailed | StoreFailed> =>
    Effect.gen(function* () {
      const { plain, stale } = yield* decrypt(secretUrl)
      if (stale) yield* store.updateFeed(sourceId, { secretUrl: yield* encrypt(plain) })
      return new URL(plain)
    }).pipe(Effect.withSpan('feeds.linkOf'))

const urlCacheKey = (sourceId: string, secretUrl: string): string => `${sourceId}\0${secretUrl}`
const parseCacheKey = (sourceId: string, fetchedAt: number): string => `${sourceId}\0${fetchedAt}`
const cacheSuccess = <A, E>(exit: Exit.Exit<A, E>): Duration.Duration =>
  Exit.isSuccess(exit) ? Duration.infinity : Duration.zero

/** Fails when the calendar a change was for is gone. */
const stillThere = (found: boolean): Effect.Effect<void, InvalidInput> =>
  found ? Effect.void : Effect.fail(new InvalidInput({ message: GONE }))

/** The links are read for the first list at once, in a fiber that ends with `Scope`. */
export const makeFeedService = Effect.fn('feeds.makeFeedService')(function* ({
  store,
  codec,
  onEventsChanged,
  onFeedsChanged,
}: Deps): Effect.fn.Return<FeedService, never, Scope.Scope> {
  const decryptUrl = linkOf(store, codec)
  // Cache decrypted URLs by encrypted blob so refreshes and relists avoid duplicate Keychain IPCs.
  const urlCache = yield* Cache.makeWith(
    (key: string) => {
      const cut = key.indexOf('\0')
      return decryptUrl(key.slice(0, cut), key.slice(cut + 1))
    },
    { capacity: 256, timeToLive: cacheSuccess },
  )
  const urlOf = (feed: FeedRow): Effect.Effect<URL, KeychainFailed | StoreFailed> =>
    Cache.get(urlCache, urlCacheKey(feed.sourceId, feed.secretUrl))
  // Reading a feed's text takes a moment for a large calendar: Cache coalesces concurrent parses safely.
  const parsedCache = yield* Cache.makeWith(
    (key: string) => {
      const sourceId = key.slice(0, key.indexOf('\0'))
      return store.feedText(sourceId).pipe(Effect.flatMap((text) => readFeed(text)))
    },
    { capacity: 64, timeToLive: cacheSuccess },
  )
  const httpValidators = new Map<string, HttpValidators>()
  const errors = new Map<string, string>()
  const removed = new Set<string>()

  const parsedOf = ({ sourceId, fetchedAt }: FeedRow): Effect.Effect<ParsedFeed, BadAnswer | StoreFailed> =>
    Cache.get(parsedCache, parseCacheKey(sourceId, fetchedAt))

  // A link that cannot be read, for whatever reason, leaves the calendar listed with what went wrong.
  const shown = (feed: FeedRow): Effect.Effect<CalendarFeed> => {
    const own = { id: feed.sourceId, title: feed.title, ...(feed.color === null ? {} : { color: feed.color }) }
    return urlOf(feed).pipe(
      Effect.map(({ host }): CalendarFeed => {
        const error = errors.get(feed.sourceId)
        return { ...own, host, ...(error === undefined ? {} : { error }) }
      }),
      Effect.catchCause((cause) =>
        Effect.succeed({
          ...own,
          host: 'link',
          error: `MyCal cannot read this calendar's link: ${errorMessage(Cause.squash(cause))}`,
        }),
      ),
    )
  }

  /** Fetches one feed. Returns true if its text changed. A failure keeps the text from before. */
  const fetchAgain = (feed: FeedRow): Effect.Effect<boolean> =>
    Effect.gen(function* () {
      const result = yield* fetchFeedConditional(yield* urlOf(feed), httpValidators.get(feed.sourceId))
      if (removed.has(feed.sourceId)) return false
      if (!result.modified) {
        errors.delete(feed.sourceId)
        return false
      }
      const { text, validators } = result
      httpValidators.set(feed.sourceId, validators)
      const previous = yield* store.feedText(feed.sourceId)
      if (text === previous && (yield* Cache.has(parsedCache, parseCacheKey(feed.sourceId, feed.fetchedAt)))) {
        errors.delete(feed.sourceId)
        return false
      }
      // Not a calendar, such as a sign-in page: keep what is there and say so.
      const calendar = yield* readFeed(text)
      if (removed.has(feed.sourceId)) return false
      errors.delete(feed.sourceId)
      if (text === previous) {
        yield* Cache.set(parsedCache, parseCacheKey(feed.sourceId, feed.fetchedAt), calendar)
        return false
      }
      // Only the text: the user may have renamed or removed the calendar while it was fetched.
      const fetchedAt = yield* Clock.currentTimeMillis
      const updated = yield* store.updateFeed(feed.sourceId, { text, fetchedAt })
      if (updated) yield* Cache.set(parsedCache, parseCacheKey(feed.sourceId, fetchedAt), calendar)
      return updated
    }).pipe(
      Effect.catchCause((cause) => {
        if (!removed.has(feed.sourceId)) {
          const error = Cause.squash(cause)
          errors.set(feed.sourceId, error instanceof Offline ? NO_CONNECTION : errorMessage(error))
        }
        return Effect.succeed(false)
      }),
      Effect.withSpan('feeds.fetchAgain'),
    )

  /** One calendar MyCal cannot read leaves the others shown. */
  const eventsOf = (feed: FeedRow, range: TimeRange): Effect.Effect<CalendarEvent[]> =>
    parsedOf(feed).pipe(
      Effect.map((calendar) => calendar.eventsIn(feed.sourceId, range)),
      Effect.catchCause((cause) => {
        errors.set(feed.sourceId, errorMessage(Cause.squash(cause)))
        return Effect.succeed([])
      }),
    )

  // The links are decrypted once, not for every time the sidebar asks.
  let listed: CalendarFeed[] = []
  const relist = store.feeds().pipe(
    Effect.flatMap((feeds) => Effect.forEach(feeds, shown, { concurrency: 'unbounded' })),
    Effect.flatMap((feeds) =>
      Effect.sync(() => {
        listed = feeds
      }),
    ),
  )
  const ready = yield* Effect.forkScoped(relist)

  return {
    list: () =>
      Fiber.join(ready).pipe(
        Effect.catch(() => relist),
        Effect.map(() => listed),
      ),

    add: Effect.fn('feeds.add')(function* (link, title) {
      const url = yield* feedUrl(link)
      const result = yield* fetchFeedConditional(url)
      if (!result.modified) return yield* new BadAnswer({ message: 'Unexpected 304 response.' })
      const { text, validators } = result
      // Read before it is kept, also when the user gave a name: a text that is no calendar is refused here.
      const calendar = yield* readFeed(text)
      const fetchedAt = yield* Clock.currentTimeMillis
      const secretUrl = yield* codec.encrypt(url.toString())
      const feed: StoredFeed = {
        sourceId: `ics:${randomUUID()}`,
        title: title.trim() || (calendar.name ?? url.host),
        color: null,
        secretUrl,
        text,
        fetchedAt,
      }
      yield* store.saveFeed(feed)
      yield* Cache.set(urlCache, urlCacheKey(feed.sourceId, secretUrl), url)
      httpValidators.set(feed.sourceId, validators)
      yield* Cache.set(parsedCache, parseCacheKey(feed.sourceId, fetchedAt), calendar)
      yield* relist
      return yield* shown(feed)
    }),

    preview: Effect.fn('feeds.preview')(function* (link) {
      const url = yield* feedUrl(link)
      const feed = yield* readFeed(yield* fetchFeed(url))
      const now = new Date(yield* Clock.currentTimeMillis)
      const coming = feed
        .eventsIn('ics:preview', { start: now, end: new Date(now.getTime() + YEAR_MS) })
        .toSorted((a, b) => startMs(a) - startMs(b))
      const [first] = coming
      return { title: feed.name ?? url.host, events: coming.length, ...(first && { next: first.start }) }
    }),

    remove: (sourceId) =>
      Effect.sync(() => {
        removed.add(sourceId)
      }).pipe(
        Effect.andThen(store.removeFeed(sourceId)),
        Effect.andThen(
          Effect.sync(() => {
            httpValidators.delete(sourceId)
            errors.delete(sourceId)
            listed = listed.filter((feed) => feed.id !== sourceId)
          }),
        ),
      ),

    setColor: (sourceId, color) =>
      store.updateFeed(sourceId, { color }).pipe(
        Effect.flatMap((found) => stillThere(found)),
        Effect.tap(() =>
          Effect.sync(() => {
            listed = listed.map((f) => (f.id === sourceId ? { ...f, color } : f))
          }),
        ),
      ),

    rename: (sourceId, title) =>
      Effect.suspend(() => {
        const name = title.trim()
        if (name === '') return Effect.fail(new InvalidInput({ message: 'A calendar needs a name.' }))
        return store.updateFeed(sourceId, { title: name }).pipe(
          Effect.flatMap((found) => stillThere(found)),
          Effect.tap(() =>
            Effect.sync(() => {
              listed = listed.map((f) => (f.id === sourceId ? { ...f, title: name } : f))
            }),
          ),
        )
      }),

    events: (range) =>
      store.feeds().pipe(
        Effect.flatMap((feeds) => Effect.forEach(feeds, (feed) => eventsOf(feed, range), { concurrency: 'unbounded' })),
        Effect.map((events) => ({
          events: events.flat(),
          errors: [...errors].map(([sourceId, message]) => ({ sourceId, message })),
        })),
      ),

    refresh: Effect.fn('feeds.refresh')(function* () {
      const failing = JSON.stringify([...errors])
      const changed = yield* Effect.forEach(yield* store.feeds(), fetchAgain, { concurrency: 'unbounded' })
      yield* relist
      if (JSON.stringify([...errors]) !== failing) onFeedsChanged()
      if (changed.some(Boolean)) onEventsChanged()
    }),
  }
})
