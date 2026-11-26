import { Clock, Effect, type Scope } from 'effect'

import { copyKey, startMs, timeMs } from '../shared/event-time'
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
  /** The held events may have changed: show them again. */
  refresh: Effect.Effect<void>
}

/** "in 5 min", "in 1 h", "in 2 h 15 min". */
function startsIn(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE_MS))
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `in ${rest} min`
  return rest === 0 ? `in ${hours} h` : `in ${hours} h ${rest} min`
}

const shortTitle = (title: string): string =>
  title.length > TITLE_CHARS ? `${title.slice(0, TITLE_CHARS - 1).trimEnd()}…` : title

/** Today, in this Mac's time zone, around `now`. */
function dayOf(now: number): TimeRange {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  return { start, end: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1) }
}

const isShown =
  (prefs: MenuBarPrefs) =>
  (event: CalendarEvent): boolean =>
    !prefs.hidden.includes(event.sourceId) &&
    event.response !== 'declined' &&
    event.workingLocation === undefined &&
    // A block stands for an event that is there by itself.
    event.blockOf === undefined &&
    (prefs.allDay || !event.allDay)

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
  const left = events
    .filter(isShown(prefs))
    .filter((event) => timeMs(event.end) > now && startMs(event) < today.end.getTime())
    .toSorted((a, b) => Number(b.allDay) - Number(a.allDay) || startMs(a) - startMs(b))
  const once = [
    ...new Map(
      left.map((event) => [event.uid === undefined ? `${event.sourceId}/${event.id}` : copyKey(event), event]),
    ).values(),
  ]
  const next = once.find((event) => !event.allDay && startMs(event) > now)
  return {
    title: next ? `${shortTitle(next.title)} ${startsIn(startMs(next) - now)}` : '',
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

    // The held events could not be read; what shows stays until the next minute.
    const refresh = reported(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const events = yield* heldEvents(dayOf(now))
        const time = new Intl.DateTimeFormat(undefined, {
          hour: 'numeric',
          minute: '2-digit',
          hour12: !prefs.use24Hour,
        })
        desktop.showInMenuBar(
          menuBarView(events, now, prefs, (ms) => time.format(ms)),
          openEvent,
        )
      }),
      { defectsOnly: true },
    )
    const untilNextMinute = Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) => Effect.sleep(MINUTE_MS - (now % MINUTE_MS))),
    )
    yield* Effect.forkScoped(refresh.pipe(Effect.andThen(untilNextMinute), Effect.forever))

    return {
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
