import { Clock, Effect, type Scope } from 'effect'

import { copyKey, startMs, startsIn, timeMs } from '../shared/event-time'
import { MenuBarPrefsSchema, type CalendarEvent, type MenuBarPrefs } from '../shared/types'
import type { Desktop, MenuBarView } from './desktop'
import { makeJsonFile } from './json-file'
import type { TimeRange } from './providers/types'
import { reported } from './services'

const DEFAULT_PREFS: MenuBarPrefs = { hidden: [], allDay: false, use24Hour: true }
/** The menu bar is shared with other apps: a long title is cut. */
const TITLE_CHARS = 24
const MINUTE_MS = 60_000

interface Deps {
  /** Where the choices are kept, so they also hold when MyCal starts at login without a window. */
  file: string
  desktop: Desktop
  /** The events MyCal holds for a range, from every calendar, without asking the accounts. */
  heldEvents: (range: TimeRange) => Effect.Effect<CalendarEvent[], unknown>
  /** The user picked an event in the menu: bring the window up and have it show the event. */
  openEvent: (event: CalendarEvent) => void
}

export interface MenuBarEvents {
  setPrefs: (prefs: MenuBarPrefs) => Effect.Effect<void>
  /**
   * What the menu bar shows now: the next event of today and its title; none when no event is left. With
   * `only`, the events of those calendars, in place of the ones the menu bar shows.
   */
  view: (only?: ReadonlySet<string>) => Effect.Effect<MenuBarView, unknown>
  /** The held events may have changed: show them again. */
  refresh: Effect.Effect<void>
}

const shortTitle = (title: string): string =>
  title.length > TITLE_CHARS ? `${title.slice(0, TITLE_CHARS - 1).trimEnd()}…` : title

/** Today, in this Mac's time zone, around `now`. */
function dayOf(now: number): TimeRange {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  return { start, end: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1) }
}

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
 * events of today that have not ended, all-day ones first. A meeting in several calendars is there once.
 */
export function menuBarView(
  events: CalendarEvent[],
  now: number,
  prefs: MenuBarPrefs,
  time: (ms: number) => string,
): MenuBarView {
  const today = dayOf(now)
  const once = listed(
    events.filter(
      (event) =>
        !prefs.hidden.includes(event.sourceId) &&
        (prefs.allDay || !event.allDay) &&
        timeMs(event.end) > now &&
        startMs(event) < today.end.getTime(),
    ),
  )
  const next = once.find((event) => !event.allDay && startMs(event) > now)
  return {
    title: next ? `${shortTitle(next.title)} ${startsIn(startMs(next) - now)}` : '',
    ...(next ? { next } : {}),
    items: once.map((event) => ({
      event,
      label: event.allDay ? event.title : `${time(startMs(event))} ${event.title}`,
    })),
  }
}

/** Shows the next event in the menu bar, and today's in its menu, again at each minute. Ends with `Scope`. */
export const makeMenuBarEvents = ({
  file,
  desktop,
  heldEvents,
  openEvent,
}: Deps): Effect.Effect<MenuBarEvents, never, Scope.Scope> =>
  Effect.gen(function* () {
    const saved = makeJsonFile(file, MenuBarPrefsSchema, DEFAULT_PREFS)
    let prefs = yield* saved.read.pipe(Effect.orElseSucceed(() => DEFAULT_PREFS))

    const view = (only?: ReadonlySet<string>): Effect.Effect<MenuBarView, unknown> =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const held = yield* heldEvents(dayOf(now))
        const time = new Intl.DateTimeFormat(undefined, {
          hour: 'numeric',
          minute: '2-digit',
          hour12: !prefs.use24Hour,
        })
        const format = (ms: number): string => time.format(ms)
        if (only === undefined) return menuBarView(held, now, prefs, format)
        return menuBarView(
          held.filter((event) => only.has(event.sourceId)),
          now,
          { ...prefs, hidden: [] },
          format,
        )
      })
    // The held events could not be read; what shows stays until the next minute.
    const refresh = reported(
      view().pipe(Effect.flatMap((shown) => Effect.sync(() => desktop.showInMenuBar(shown, openEvent)))),
      { defectsOnly: true },
    )
    const untilNextMinute = Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) => Effect.sleep(MINUTE_MS - (now % MINUTE_MS))),
    )
    yield* Effect.forkScoped(refresh.pipe(Effect.andThen(untilNextMinute), Effect.forever))

    return {
      view,
      refresh,
      setPrefs: (next) =>
        Effect.gen(function* () {
          prefs = next
          yield* Effect.forkDetach(refresh)
          // The choices still hold until MyCal quits; the window sends them again at its next start.
          yield* Effect.forkDetach(Effect.ignore(saved.update(() => next)))
        }),
    }
  })
