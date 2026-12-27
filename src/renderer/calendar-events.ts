import { Effect } from 'effect'

import { timeMs } from '../shared/event-time'
import type { CalendarEvent, EventsResult } from '../shared/types'
import type { RequestFailed } from './calendar-api'
import { drawable } from './colors'
import { nextFrame, run } from './dom-effects'
import { keepUnchanged, stackCopies } from './event-copies'
import { dateOf } from './grid/days'
import { toDrawn, type DrawnEvent } from './grid/drawn'
import type { Settings } from './settings'
import { dotsByDay } from './year-dots'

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

/** How long after the first paint the days around the ones in view are asked for. */
const FILL_DELAY_MS = 150

interface Deps {
  options: {
    loadEvents: (start: string, end: string) => Effect.Effect<EventsResult, RequestFailed>
    colorOf: (sourceId: string) => string
    orderOf: (sourceId: string) => number
    isVisible: (sourceId: string) => boolean
    settings: () => Settings
    onLoaded: (result: EventsResult, start: Date, end: Date) => void
  }
  /** Draws these events. One that did not change is the same object as before. */
  draw: (items: readonly DrawnEvent[]) => void
  /** Draws the year view's dots, by day. */
  markYear: (days: Map<string, string[]>) => void
  /** Whether the events on screen must stay as they are: a pointer is down on them, or a change is being sent. */
  held: () => boolean
  /** Runs what fills in the days around the view, for as long as the calendar is there. */
  inBackground: (effect: Effect.Effect<void>) => void
}

export interface EventFeed {
  /** The days in view, after a scroll or a change of view. Asks for events only when it does not hold them. */
  show: (kind: FeedKind, days: DayRange) => void
  /** Asks for the days on screen again, and changes only what changed. */
  reload: () => void
  /** Draws the events it holds again, for a calendar that was hidden, moved or recolored. */
  redraw: () => void
  /** Nothing holds the events any more: catches up with what was held back. */
  released: () => void
}

const widen = ({ from, to }: DayRange, days: number): DayRange => ({ from: from - days, to: to + days })
const covers = (outer: DayRange | undefined, inner: DayRange): boolean =>
  outer !== undefined && outer.from <= inner.from && outer.to >= inner.to

function eventsIn({ from, to }: DayRange, events: readonly CalendarEvent[]): CalendarEvent[] {
  const startMs = dateOf(from).getTime()
  const endMs = dateOf(to).getTime()
  return events.filter((event) => {
    const start = timeMs(event.start)
    const end = timeMs(event.end)
    return start < endMs && (end > startMs || (end === start && start >= startMs))
  })
}

/** Where the calendar's events come from: asked for, kept, and made into what the grids draw. */
export function createEventFeed({ options, draw, markYear, held, inBackground }: Deps): EventFeed {
  let kind: FeedKind = 'time'
  let inView: DayRange | undefined
  /** The days and the kind of view that the events on screen were made for. */
  let made: { kind: FeedKind; days: DayRange } | undefined
  let items: readonly DrawnEvent[] = []

  /*
   * Requests can overlap, and a slow old one can answer after a newer one. So each has a number: an answer is
   * taken only when it is newer than the one held and has the days in view.
   */
  let requests = 0
  let loaded: { request: number; days: DayRange; events: CalendarEvent[] } | undefined
  let asked: { request: number; days: DayRange } | undefined
  /** The oldest request that is new enough: a reload raises it. */
  let freshFrom = 0
  let heldBack = false

  const colorOf = (event: CalendarEvent): string => event.color ?? options.colorOf(event.sourceId)

  /** The events the sidebar and Settings let through. */
  function shownOf(events: CalendarEvent[]): CalendarEvent[] {
    const { showDeclined, showWorkingLocation } = options.settings()
    return events.filter(
      (event) =>
        options.isVisible(event.sourceId) &&
        (showDeclined || event.response !== 'declined') &&
        (showWorkingLocation || !event.workingLocation),
    )
  }

  /** Makes what the view draws from the events held. */
  function make(): void {
    if (!loaded || !inView) return
    const days = widen(inView, AROUND[kind].asks)
    made = { kind, days }
    const events = shownOf(eventsIn(days, loaded.events))
    if (kind === 'year') {
      // A day in the year view is too small for its events: each is a dot in its color. A working location is
      // a label for the day, not an event.
      const dots = events
        .filter((event) => !event.workingLocation)
        .map((event) => ({ start: event.start, end: event.end, color: drawable(colorOf(event)) }))
      markYear(dotsByDay(dots))
      return
    }
    const stacked = stackCopies(events, { colorOf, orderOf: (sourceId) => options.orderOf(sourceId) })
    const next = keepUnchanged(
      items,
      stacked.map((item) => ({ ...item, color: drawable(colorOf(item.event)) })),
      toDrawn,
    )
    if (next.length === items.length && next.every((item, i) => item === items[i])) return
    items = next
    draw(items)
  }

  function change(): void {
    if (held()) heldBack = true
    else make()
  }

  const ask = (days: DayRange): Effect.Effect<void, RequestFailed> =>
    Effect.suspend(() => {
      requests += 1
      const request = requests
      asked = { request, days }
      const start = dateOf(days.from)
      const end = dateOf(days.to)
      return options.loadEvents(start.toISOString(), end.toISOString()).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (asked?.request === request) asked = undefined
          }),
        ),
        Effect.map((result) => {
          if ((loaded && loaded.request > request) || !inView || !covers(days, inView)) return
          const first = loaded === undefined
          loaded = { request, days, events: result.events }
          options.onLoaded(result, start, end)
          if (first) make()
          else change()
        }),
      )
    })

  const askAround = (days: DayRange): void => run(ask(widen(days, AROUND[kind].asks)))

  const isFresh = (answer: { request: number } | undefined): boolean =>
    answer !== undefined && answer.request >= freshFrom

  /** Asks for the days the view draws, unless they are here or on their way. */
  function fill(): void {
    if (!inView) return
    const needed = widen(inView, AROUND[kind].needs)
    if (isFresh(loaded) && covers(loaded?.days, needed)) return
    if (isFresh(asked) && covers(asked?.days, needed)) return
    askAround(inView)
  }

  function reload(): void {
    if (!inView) return
    if (held()) {
      heldBack = true
      return
    }
    freshFrom = requests + 1
    askAround(inView)
  }

  return {
    show(nextKind, days) {
      const first = inView === undefined
      kind = nextKind
      inView = days
      if (first && kind !== 'year') {
        // The days in view alone come first, so the first paint does not wait for the ones around them.
        run(
          ask(days).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                inBackground(
                  nextFrame.pipe(Effect.andThen(Effect.sleep(FILL_DELAY_MS)), Effect.andThen(Effect.sync(fill))),
                )
              }),
            ),
          ),
        )
        return
      }
      if (made?.kind !== kind || !covers(made.days, widen(days, AROUND[kind].needs))) make()
      if (loaded || !covers(asked?.days, days)) fill()
    },
    reload,
    redraw: change,
    released() {
      if (!heldBack || held()) return
      heldBack = false
      // Asked for again, not made from what was held back: a drop changes events too, and the main process
      // has that change now.
      reload()
    },
  }
}
