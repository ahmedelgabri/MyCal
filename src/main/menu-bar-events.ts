import { Cache, Clock, Duration, Effect, Exit, type Scope } from 'effect'

import type { StoreFailed } from '../shared/errors'
import { copyKey, startMs, startsIn, timeMs } from '../shared/event-time'
import { MenuBarPrefsSchema, type CalendarEvent, type MenuBarPrefs } from '../shared/types'
import type { Desktop, MenuBarDay, MenuBarView } from './desktop'
import { makeJsonFile } from './json-file'
import type { TimeRange } from './providers/types'
import { reported } from './services'
import { orElseLogged } from './settle'

const DEFAULT_PREFS: MenuBarPrefs = { hidden: [], allDay: false, use24Hour: true, days: 1 }
/** The menu bar is shared with other apps: a long title is cut. */
const TITLE_CHARS = 24
const MINUTE_MS = 60_000
const timeFormat24 = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: false })
const timeFormat12 = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: true })

interface Deps {
  /** Where the choices are kept, so they also hold when MyCal starts at login without a window. */
  file: string
  desktop: Desktop
  /** The events MyCal holds for a range, from every calendar, without asking the accounts. */
  heldEvents: (range: TimeRange) => Effect.Effect<CalendarEvent[], StoreFailed>
  /** The user picked an event in the menu: bring the window up and have it show the event. */
  openEvent: (event: CalendarEvent) => void
}

export interface MenuBarEvents {
  setPrefs: (prefs: MenuBarPrefs) => Effect.Effect<void>
  /**
   * What the menu bar shows now: the next event of today and its title; none when no event is left. With
   * a filter, the events of the calendars it lets through.
   */
  view: (filter?: CalendarFilter) => Effect.Effect<MenuBarView, StoreFailed>
  /** The held events may have changed: show them again. */
  refresh: Effect.Effect<void>
}

/** Calendars by source ID: `only` some of them, in place of all, and none of those in `skip`. */
export interface CalendarFilter {
  only?: ReadonlySet<string> | undefined
  skip?: ReadonlySet<string> | undefined
}

export const passes =
  ({ only, skip }: CalendarFilter) =>
  (event: CalendarEvent): boolean =>
    (only === undefined || only.has(event.sourceId)) && skip?.has(event.sourceId) !== true

const shortTitle = (title: string): string =>
  title.length > TITLE_CHARS ? `${title.slice(0, TITLE_CHARS - 1).trimEnd()}…` : title

/** The day `at` days after the one around `now`, in this Mac's time zone. */
function dayAfter(now: number, at: number): TimeRange {
  const today = new Date(now)
  const midnight = (days: number): Date => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)
  return { start: midnight(at), end: midnight(at + 1) }
}

const DAY_FORMAT: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' }
const headingOf = (at: number, day: Date): string =>
  at === 0 ? 'Today' : at === 1 ? 'Tomorrow' : day.toLocaleDateString(undefined, DAY_FORMAT)

/**
 * The events a list outside the window shows, all-day ones first, then by start: no declined event, no
 * working location and no block, which stands for an event that is there by itself. A meeting in several
 * calendars is there once.
 */
export function listed(events: CalendarEvent[]): CalendarEvent[] {
  const kept = events
    .filter(
      (event) => event.response !== 'declined' && event.workingLocation === undefined && event.blockOf === undefined,
    )
    .toSorted((a, b) => Number(b.allDay) - Number(a.allDay) || startMs(a) - startMs(b))
  return [
    ...new Map(
      kept.map((event) => [event.uid === undefined ? `${event.sourceId}/${event.id}` : copyKey(event), event]),
    ).values(),
  ]
}

/**
 * What the menu bar shows at `now`: the title and start of the next event of today, and in its menu the
 * events of the days `prefs` asks for, all-day ones first, each day under a heading when there are
 * several. Today has the events that have not ended; a later day those that start in it, and the all-day
 * ones that last into it. A meeting in several calendars is there once.
 */
function menuBarView(
  events: CalendarEvent[],
  now: number,
  prefs: MenuBarPrefs,
  time: (ms: number) => string,
): MenuBarView {
  const once = listed(events.filter((event) => (prefs.allDay || !event.allDay) && timeMs(event.end) > now))
  const days = Array.from({ length: prefs.days }, (_, at): MenuBarDay => {
    const { start, end } = dayAfter(now, at)
    const from = at === 0 ? now : start.getTime()
    const items = once
      .filter((event) =>
        event.allDay || at === 0
          ? startMs(event) < end.getTime() && timeMs(event.end) > from
          : startMs(event) >= from && startMs(event) < end.getTime(),
      )
      .map((event) => ({ event, label: event.allDay ? event.title : `${time(startMs(event))} ${event.title}` }))
    return { ...(prefs.days > 1 ? { heading: headingOf(at, start) } : {}), items }
  })
  const today = dayAfter(now, 0)
  const next = once.find((event) => !event.allDay && startMs(event) > now && startMs(event) < today.end.getTime())
  return {
    title: next ? `${shortTitle(next.title)} ${startsIn(startMs(next) - now, 'menuBar')}` : '',
    ...(next ? { next } : {}),
    days: days.filter((day) => day.items.length > 0),
  }
}

/** Shows the next event in the menu bar, and today's in its menu, again at each minute. Ends with `Scope`. */
export const makeMenuBarEvents = Effect.fn('menubarevents.makeMenuBarEvents')(function* ({
  file,
  desktop,
  heldEvents,
  openEvent,
}: Deps): Effect.fn.Return<MenuBarEvents, never, Scope.Scope> {
  const saved = makeJsonFile(file, MenuBarPrefsSchema, DEFAULT_PREFS)
  let prefs = yield* saved.read.pipe(orElseLogged('Not read: the menu bar settings', () => DEFAULT_PREFS))
  // Cached across minute ticks so the 60s countdown updates without re-reading SQLite, EventKit and feeds.
  const heldCache = yield* Cache.makeWith(
    (key: string) => {
      const [start, end] = key.split('|').map(Number)
      return heldEvents({ start: new Date(start ?? 0), end: new Date(end ?? 0) })
    },
    { capacity: 4, timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero) },
  )

  const readHeld = (start: Date, end: Date): Effect.Effect<CalendarEvent[], StoreFailed> =>
    Cache.get(heldCache, `${start.getTime()}|${end.getTime()}`)

  const view = Effect.fn('menubarevents.view')(function* (
    filter: CalendarFilter = {},
  ): Effect.fn.Return<MenuBarView, StoreFailed> {
    const now = yield* Clock.currentTimeMillis
    const held = yield* readHeld(dayAfter(now, 0).start, dayAfter(now, prefs.days - 1).end)
    const time = prefs.use24Hour ? timeFormat24 : timeFormat12
    const format = (ms: number): string => time.format(ms)
    // The calendars the menu bar hides are skipped, but a request that names its own shows those.
    const shown: CalendarFilter =
      filter.only === undefined ? { skip: new Set([...prefs.hidden, ...(filter.skip ?? [])]) } : filter
    return menuBarView(held.filter(passes(shown)), now, prefs, format)
  })
  // The held events could not be read; what shows stays until the next minute.
  const draw = reported(
    view().pipe(Effect.flatMap((shown) => Effect.sync(() => desktop.showInMenuBar(shown, openEvent)))),
    { defectsOnly: true },
  )
  const refresh = Cache.invalidateAll(heldCache).pipe(Effect.andThen(draw))
  const untilNextMinute = Clock.currentTimeMillis.pipe(
    Effect.flatMap((now) => Effect.sleep(MINUTE_MS - (now % MINUTE_MS))),
  )
  yield* Effect.forkScoped(draw.pipe(Effect.andThen(untilNextMinute), Effect.forever))

  return {
    view,
    refresh,
    setPrefs: Effect.fn('menubarevents.setPrefs')(function* (next) {
      prefs = next
      yield* Cache.invalidateAll(heldCache)
      yield* Effect.forkDetach(draw)
      // The choices still hold until MyCal quits; the window sends them again at its next start.
      yield* Effect.forkDetach(
        saved.update(() => next).pipe(Effect.ignore({ log: 'Warn', message: 'Not saved: the menu bar settings' })),
      )
    }),
  }
})
