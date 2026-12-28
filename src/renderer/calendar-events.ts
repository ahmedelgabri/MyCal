import { Effect, Option, type Scope } from 'effect'
import { Atom, type AtomRegistry } from 'effect/reactivity'

import { timeMs } from '../shared/event-time'
import type { CalendarEvent, EventsResult } from '../shared/types'
import type { RequestFailed } from './calendar-api'
import { drawable } from './colors'
import { nextFrame } from './dom-effects'
import { keepUnchanged, stackCopies } from './event-copies'
import { dateOf, dayText, yearDays } from './grid/days'
import { toDrawn, type DrawnEvent } from './grid/drawn'
import { keptAtom } from './registry'
import type { Settings } from './settings'
import { touchedDayRange } from './year-dots'

/** Days, from the first to the one after the last. */
export interface DayRange {
  from: number
  to: number
}

/**
 * How many days to each side of the ones in view a kind of view needs, since it draws them, and how many it
 * asks for. It asks for more, so a scroll through a few days asks once.
 */
const AROUND = { time: { needs: 7, asks: 14 }, month: { needs: 14, asks: 35 }, year: { needs: 0, asks: 0 } }

export type FeedKind = keyof typeof AROUND

/** The years asked for ahead, counted from the one in view, so a step to them has its dots at once. */
const YEARS_AHEAD = [1, -1, 2, -2]

/** How long after the first paint the days around the ones in view are asked for. */
const FILL_DELAY_MS = 150

/** What the sidebar says about the calendars: a new object when any of it changes. */
export interface CalendarLook {
  isVisible: (sourceId: string) => boolean
  colorOf: (sourceId: string) => string
  /** A calendar's place in the sidebar, for which copy of an event goes on top. */
  orderOf: (sourceId: string) => number
}

export interface FeedSources {
  /** The events between two instants, from every account, with what went wrong for an account. */
  loadEvents: (start: string, end: string) => Effect.Effect<EventsResult, RequestFailed>
  look: Atom.Atom<CalendarLook>
  settings: Atom.Atom<Settings>
  onLoaded: (result: EventsResult, start: Date, end: Date) => void
}

export interface EventFeed {
  /** What the grids draw. It follows the events loaded, Settings and the sidebar. */
  items: Atom.Atom<readonly DrawnEvent[]>
  /** The colors of the events of each day, for the year view. */
  dots: Atom.Atom<Map<string, string[]>>
  /** The days in view, after a scroll or a change of view. Asks for events only when it does not hold them. */
  show: (kind: FeedKind, days: DayRange) => void
  /** Asks for the days on screen again, and changes only what changed. */
  reload: () => void
  /** Takes no new answer for the days on screen for as long as the scope is open, then catches up. */
  holding: Effect.Effect<void, never, Scope.Scope>
}

const widen = ({ from, to }: DayRange, days: number): DayRange => ({ from: from - days, to: to + days })
const covers = (outer: DayRange | undefined, inner: DayRange): boolean =>
  outer !== undefined && outer.from <= inner.from && outer.to >= inner.to

/** A deduplicated dot contributor on one day of a cached year. */
interface YearDotEntry {
  sourceIndex: number
  color: string | undefined
  declined: boolean
}

/** Pre-indexed, per-day deduplicated year dots: avoids re-parsing 10k events on year switch or sidebar toggle. */
interface YearIndex {
  sources: string[]
  days: { key: string; entries: YearDotEntry[] }[]
}

const MAX_DOTS = 3

interface YearDayBucket {
  entries: YearDotEntry[]
  seenNonDeclined: Set<string>
  seenDeclined: Set<string>
}

function recordDayDot(byDay: Map<number, YearDayBucket>, day: number, dedupKey: string, entry: YearDotEntry): void {
  let bucket = byDay.get(day)
  if (!bucket) {
    bucket = { entries: [], seenNonDeclined: new Set(), seenDeclined: new Set() }
    byDay.set(day, bucket)
  }
  if (bucket.seenNonDeclined.has(dedupKey)) return
  if (entry.declined) {
    if (bucket.seenDeclined.has(dedupKey)) return
    bucket.seenDeclined.add(dedupKey)
  } else {
    bucket.seenNonDeclined.add(dedupKey)
  }
  bucket.entries.push(entry)
}

function indexYear(events: readonly CalendarEvent[], range?: DayRange): YearIndex {
  const sources: string[] = []
  const sourceIds = new Map<string, number>()
  const byDay = new Map<number, YearDayBucket>()
  const minDay = range ? range.from : -Infinity
  const maxDay = range ? range.to - 1 : Infinity

  for (const event of events) {
    // A working location is a label for the day, not an event: it has no dot.
    if (event.workingLocation) continue
    const [rawFrom, rawTo] = touchedDayRange(event.start, event.end)
    const from = rawFrom < minDay ? minDay : rawFrom
    const to = rawTo > maxDay ? maxDay : rawTo
    if (from > to) continue
    let sourceIndex = sourceIds.get(event.sourceId)
    if (sourceIndex === undefined) {
      sourceIndex = sources.length
      sources.push(event.sourceId)
      sourceIds.set(event.sourceId, sourceIndex)
    }
    const declined = event.response === 'declined'
    const color = event.color
    const dedupKey = color === undefined ? String(sourceIndex) : `${sourceIndex}|${color}`
    const entry: YearDotEntry = { sourceIndex, color, declined }
    for (let day = from; day <= to; day += 1) recordDayDot(byDay, day, dedupKey, entry)
  }

  const days: { key: string; entries: YearDotEntry[] }[] = []
  for (const [day, bucket] of byDay) {
    days.push({ key: dayText(day), entries: bucket.entries })
  }
  return { sources, days }
}

function resolveDayDots(
  entries: readonly YearDotEntry[],
  visible: readonly boolean[],
  sourceColors: readonly string[],
  showDeclined: boolean,
): string[] {
  const shown: string[] = []
  for (const entry of entries) {
    if (visible[entry.sourceIndex] !== true || (!showDeclined && entry.declined)) continue
    const color = entry.color === undefined ? (sourceColors[entry.sourceIndex] ?? '') : drawable(entry.color)
    if (shown.includes(color)) continue
    shown.push(color)
    if (shown.length === MAX_DOTS) break
  }
  return shown
}

function dotsFromIndex(index: YearIndex, look: CalendarLook, showDeclined: boolean): Map<string, string[]> {
  const result = new Map<string, string[]>()
  if (index.sources.length === 0 || index.days.length === 0) return result
  const visible = index.sources.map((id) => look.isVisible(id))
  const sourceColors = index.sources.map((id, i) => (visible[i] === true ? drawable(look.colorOf(id)) : ''))
  for (const { key, entries } of index.days) {
    const shown = resolveDayDots(entries, visible, sourceColors, showDeclined)
    if (shown.length > 0) result.set(key, shown)
  }
  return result
}

interface LoadedBatch extends Request {
  events: CalendarEvent[]
}

function eventsIn({ from, to }: DayRange, events: readonly CalendarEvent[]): CalendarEvent[] {
  const startMs = dateOf(from).getTime()
  const endMs = dateOf(to).getTime()
  return events.filter((event) => {
    const start = timeMs(event.start)
    const end = timeMs(event.end)
    return start < endMs && (end > startMs || (end === start && start >= startMs))
  })
}

interface InView {
  kind: FeedKind
  days: DayRange
}

/** A request for days. A later one has a higher number. */
interface Request {
  number: number
  days: DayRange
}

const NO_EVENTS: readonly DrawnEvent[] = []
const NO_DOTS = new Map<string, string[]>()

interface Deps {
  registry: AtomRegistry.AtomRegistry
  /** Runs a request, for as long as the calendar is there. */
  run: (request: Effect.Effect<void, RequestFailed>) => void
  /** Ends when the first events are on screen, and there is time to ask for the days around them. */
  painted?: Effect.Effect<void>
}

/**
 * Where the calendar's events come from: asked for, kept, and made into what the grids draw. The days in
 * view, the events loaded and the holds on them are atoms, and what is drawn follows from those.
 */
export function createEventFeed(
  { loadEvents, look, settings, onLoaded }: FeedSources,
  { registry, run, painted = nextFrame.pipe(Effect.andThen(Effect.sleep(FILL_DELAY_MS))) }: Deps,
): EventFeed {
  const inView = keptAtom<InView | null>(null)
  const loaded = keptAtom<LoadedBatch | null>(null)
  /** How many hold the events on screen: a pointer that is down on them, or a change that is being sent. */
  const holders = keptAtom(0)
  /** The years as last loaded, by their first day: their dots show until the year in view has its answer. */
  const years = keptAtom<ReadonlyMap<number, YearIndex>>(new Map())
  const showDeclined = Atom.map(settings, (now) => now.showDeclined)
  const showWorkingLocation = Atom.map(settings, (now) => now.showWorkingLocation)

  /** The days the events are made for. They stay the same while a scroll stays inside them. */
  const made = Atom.make((get): InView | null => {
    const now = get(inView)
    if (!now) return null
    const { kind, days } = now
    const before = Option.getOrNull(get.self<InView | null>())
    if (before?.kind === kind && covers(before.days, widen(days, AROUND[kind].needs))) return before
    return { kind, days: widen(days, AROUND[kind].asks) }
  })

  /** What the sidebar and Settings let through. */
  const passes = Atom.make((get) => {
    const { isVisible } = get(look)
    const declined = get(showDeclined)
    const locations = get(showWorkingLocation)
    return (event: CalendarEvent): boolean =>
      isVisible(event.sourceId) && (declined || event.response !== 'declined') && (locations || !event.workingLocation)
  })

  /** The events of those days that the sidebar and Settings let through. */
  const shown = Atom.make((get): CalendarEvent[] => {
    const now = get(made)
    const held = get(loaded)
    return now && held ? eventsIn(now.days, held.events).filter(get(passes)) : []
  })

  /** An event that did not change stays the same object, so it is not drawn again. */
  const items = Atom.make((get): readonly DrawnEvent[] => {
    const before = Option.getOrElse(get.self<readonly DrawnEvent[]>(), () => NO_EVENTS)
    // The year view draws dots and no events.
    if (get(made)?.kind === 'year') return before
    const { colorOf, orderOf } = get(look)
    const colorFor = (event: CalendarEvent): string => event.color ?? colorOf(event.sourceId)
    const next = keepUnchanged(
      before,
      stackCopies(get(shown), { colorOf: colorFor, orderOf }).map((item) => ({
        ...item,
        color: drawable(colorFor(item.event)),
      })),
      toDrawn,
    )
    return next.length === before.length && next.every((item, i) => item === before[i]) ? before : next
  })

  const currentYearIndex = Atom.make((get): YearIndex | null => {
    const now = get(made)
    if (now?.kind !== 'year') return null
    const cached = get(years).get(now.days.from)
    if (cached) return cached
    const held = get(loaded)
    return held && covers(held.days, now.days) ? indexYear(held.events, now.days) : null
  })

  const dots = Atom.make((get): Map<string, string[]> => {
    const index = get(currentYearIndex)
    return index ? dotsFromIndex(index, get(look), get(showDeclined)) : NO_DOTS
  })

  /*
   * Requests can overlap, and a slow old one can answer after a newer one. So an answer is taken only when it
   * is newer than the one held and has the days in view.
   */
  let last = 0
  let asked: Request | null = null
  /** The oldest request that is new enough: a reload raises it. */
  let freshFrom = 0
  /** Whether there may be changes that the holders kept from the screen. */
  let isBehind = false

  const load = ({ from, to }: DayRange): Effect.Effect<EventsResult, RequestFailed> =>
    loadEvents(dateOf(from).toISOString(), dateOf(to).toISOString())

  const keepYear = (days: DayRange, { events }: EventsResult): void => {
    const indexed = indexYear(events, days)
    registry.update(years, (now) => new Map(now).set(days.from, indexed))
  }

  const nextYear = (): DayRange | undefined => {
    const now = registry.get(inView)
    if (now?.kind !== 'year') return undefined
    const year = dateOf(now.days.from).getFullYear()
    return YEARS_AHEAD.map((step) => yearDays(year + step)).find(({ from }) => !registry.get(years).has(from))
  }
  let isLoadingAhead = false
  /** One year at a time, and always the one nearest to the year in view by then. */
  const loadAhead = Effect.suspend(() => {
    if (isLoadingAhead) return Effect.void
    isLoadingAhead = true
    return painted.pipe(
      Effect.andThen(
        Effect.gen(function* () {
          for (let days = nextYear(); days; days = nextYear()) keepYear(days, yield* load(days))
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          isLoadingAhead = false
        }),
      ),
    )
  })

  const ask = (days: DayRange): Effect.Effect<void, RequestFailed> =>
    Effect.suspend(() => {
      last += 1
      const request = { number: last, days }
      asked = request
      return load(days).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (asked === request) asked = null
          }),
        ),
        Effect.map((result) => {
          const now = registry.get(inView)
          const before = registry.get(loaded)
          if ((before && before.number > request.number) || !now || !covers(days, now.days)) return
          // An answer that comes during a change can have half of it, so the days on screen are asked for again
          // after. Days that a drag scrolls to are not on screen yet: they are taken.
          if (registry.get(holders) > 0 && covers(before?.days, widen(now.days, AROUND[now.kind].needs))) {
            isBehind = true
            return
          }
          Atom.batch(() => {
            if (now.kind === 'year') keepYear(days, result)
            registry.set(loaded, { ...request, events: result.events })
            onLoaded(result, dateOf(days.from), dateOf(days.to))
          })
          if (now.kind === 'year') run(loadAhead)
        }),
      )
    })

  const askAround = ({ kind, days }: InView): void => {
    run(ask(widen(days, AROUND[kind].asks)))
  }

  /** Asks for the days the view draws, unless they are here or on their way. */
  const fill = (): void => {
    const now = registry.get(inView)
    if (!now) return
    const needed = widen(now.days, AROUND[now.kind].needs)
    const has = (request: Request | null): boolean =>
      request !== null && request.number >= freshFrom && covers(request.days, needed)
    if (!has(registry.get(loaded)) && !has(asked)) askAround(now)
  }

  const reload = (): void => {
    const now = registry.get(inView)
    if (!now) return
    if (registry.get(holders) > 0) {
      isBehind = true
      return
    }
    freshFrom = last + 1
    askAround(now)
  }

  return {
    items,
    dots,
    show(kind, days) {
      const isFirst = registry.get(inView) === null
      registry.set(inView, { kind, days })
      if (isFirst && kind !== 'year') {
        // The days in view alone come first, so the first paint does not wait for the ones around them.
        run(ask(days).pipe(Effect.andThen(painted), Effect.andThen(Effect.sync(fill))))
        return
      }
      if (kind === 'year' && registry.get(years).has(days.from)) {
        // Its dots are there. The year is still asked for, but not when the next step comes at once.
        const fillIfStill = (): void => {
          if (registry.get(inView)?.days.from === days.from) fill()
        }
        run(painted.pipe(Effect.andThen(Effect.sync(fillIfStill))))
        return
      }
      if (registry.get(loaded) || !covers(asked?.days, days)) fill()
    },
    reload,
    holding: Effect.acquireRelease(
      Effect.sync(() => {
        registry.update(holders, (count) => count + 1)
      }),
      () =>
        Effect.sync(() => {
          registry.update(holders, (count) => count - 1)
          if (!isBehind || registry.get(holders) > 0) return
          isBehind = false
          reload()
        }),
    ),
  }
}
