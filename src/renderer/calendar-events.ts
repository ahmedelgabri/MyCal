import { joinClassNames, type CalendarApi, type EventInput, type EventSourceFuncInfo } from '@fullcalendar/react'
import { Data, Effect } from 'effect'

import { timeMs } from '../shared/event-time'
import type { CalendarEvent, EventsResult } from '../shared/types'
import type { RequestFailed } from './calendar-api'
import { drawable } from './colors'
import { nextFrame, promised, run } from './dom-effects'
import { stackCopies, type Stacked, drawnId, eventChanges } from './event-copies'
import { placeEvent } from './event-placement'
import type { Settings } from './settings'
import { FC_VIEWS, hasDayCells, type ViewName } from './views'
import { dotsByDay } from './year-dots'
import { YEAR_VIEW } from './year-scroll'

/** The main process did not answer with the events. */
class LoadFailed extends Data.TaggedError('LoadFailed')<{ cause: unknown }> {}

/** An event as it is drawn: its place in a stack of copies and its color. */
type Drawn = Stacked & { color: string }

interface Deps {
  options: {
    loadEvents: (start: string, end: string) => Effect.Effect<EventsResult, RequestFailed>
    colorOf: (sourceId: string) => string
    orderOf: (sourceId: string) => number
    isVisible: (sourceId: string) => boolean
    settings: () => Settings
    onLoaded: (result: EventsResult, start: Date, end: Date) => void
  }
  calendar: () => CalendarApi
  /** The view the user chose. FullCalendar's own word for it lags behind during a change. */
  shownView: () => ViewName
  /** The visible subset of a pan view's range, drawn first on cold start before filling the off-screen buffer. */
  visibleRange: () => { start: Date; end: Date } | null
  /** True during the intermediate redraw right before gotoDate shifts the expanded pan buffer into place. */
  expanding: () => boolean
  /** Runs the background buffer fill scoped to the calendar's lifetime so unmount or a newer load interrupts it. */
  scheduleBackground: (effect: Effect.Effect<void>) => void
  /** Draws the year view's dots, by day. */
  markYear: (days: Map<string, string[]>) => void
  /** Whether a pointer is down on the calendar: an event may be about to move or to change its length. */
  pressed: () => boolean
}

export interface EventFeed {
  /** What FullCalendar calls for the events of the dates it draws. */
  source: (info: EventSourceFuncInfo) => Promise<EventInput[]>
  /** Fetches the dates on screen again and changes only what changed. */
  follow: Effect.Effect<void>
  /** Draws the events it holds again, for a calendar that was hidden, moved or recolored. Changes only what changed. */
  redraw: () => void
  /** The pointer is up: catches up with what was held back while it was down. */
  released: () => void
}

function eventsFor(start: Date, end: Date, events: CalendarEvent[]): CalendarEvent[] {
  const startMs = start.getTime()
  const endMs = end.getTime()
  return events.filter((event) => {
    const s = timeMs(event.start)
    const e = timeMs(event.end)
    return s < endMs && (e > startMs || (e === s && s >= startMs))
  })
}

/** Where the calendar's events come from: fetched, kept for a redraw, and made into what FullCalendar draws. */
export function createEventFeed({
  options,
  calendar,
  shownView,
  visibleRange,
  expanding,
  scheduleBackground,
  markYear,
  pressed,
}: Deps): EventFeed {
  // Remember the last fetch so toggling a calendar's visibility or narrowing to a sub-range does not hit IPC.
  let cache: { key: string; start: Date; end: Date; events: CalendarEvent[] } | undefined
  // The view's current requested range, which may be a subset of `cache` after switching to a narrower view.
  let activeRange: { key: string; start: Date; end: Date } | undefined
  // Fetches can overlap, such as the first, empty load and the reload after a sign-in. Only the newest may
  // fill the cache; otherwise a slow older fetch would replace newer events at the next redraw.
  let newestFetch = 0
  // The first pan-view load fetches only the visible days first so the first paint does not wait on 91 days
  // of off-screen events; the full pan range is filled in the background right after the first paint.
  let initialLoaded = false
  let pendingFull: { key: string; start: Date; end: Date } | undefined

  // An older fetch is not interrupted: FullCalendar still waits for its answer.
  const fetchEvents = (key: string, start: Date, end: Date): Effect.Effect<CalendarEvent[], LoadFailed> =>
    Effect.suspend(() => {
      newestFetch += 1
      const fetchId = newestFetch
      return options.loadEvents(start.toISOString(), end.toISOString()).pipe(
        Effect.mapError((cause) => new LoadFailed({ cause })),
        Effect.tap((result) =>
          Effect.sync(() => {
            if (fetchId !== newestFetch) return
            cache = { key, start, end, events: result.events }
            options.onLoaded(result, start, end)
          }),
        ),
        Effect.map((result) => result.events),
      )
    })

  const colorOf = (event: CalendarEvent): string => event.color ?? options.colorOf(event.sourceId)

  /** The events the sidebar and Settings let through. */
  function shownOf(events: CalendarEvent[]): CalendarEvent[] {
    const { showDeclined, showWorkingLocation } = options.settings()
    return events.filter(
      (e) =>
        options.isVisible(e.sourceId) &&
        (showDeclined || e.response !== 'declined') &&
        (showWorkingLocation || !e.workingLocation),
    )
  }

  /**
   * What FullCalendar gets to draw: the events let through, with the copies of one event in a stack.
   * In the time grid each copy is a card. A day cell has no room for cards on each other, so there
   * only the top copy is drawn, with a stripe for each of the others.
   */
  function drawnOf(events: CalendarEvent[]): Drawn[] {
    const inDayCell = hasDayCells(FC_VIEWS[shownView()] ?? '')
    return stackCopies(shownOf(events), { colorOf, orderOf: (sourceId) => options.orderOf(sourceId) })
      .filter(
        ({ event, stack }) => !stack || stack.place === 0 || !(inDayCell || event.allDay || placeEvent(event).allDay),
      )
      .map((item) => ({ ...item, color: drawable(colorOf(item.event)) }))
  }
  // What is on screen now. A calendar's color can change while its events stay the same, as when the list
  // of calendars arrives after the events from the store, so this is kept and not worked out again.
  let onScreen: Drawn[] = []
  /*
   * FullCalendar keeps the event a press is on from the press until the pointer is up, and the drag begins
   * only after a few pixels. Taken away and put back meanwhile, the event is not the one it keeps, and the
   * drop throws: the move is lost. So events are not changed while a pointer is down.
   */
  let heldBack = false

  /** Above this many event mutations, refetching from cache in one pass is much faster than one-by-one addEvent calls. */
  const BULK_CHANGE_THRESHOLD = 50

  /**
   * Puts `events` on screen by changing only what differs from what is there: an event that is the same
   * stays as it is, with its element. A plain refetch would draw every event again, which flickers, takes
   * an event away from under the pointer and empties the all-day row for a moment.
   */
  function change(events: CalendarEvent[]): void {
    if (pressed()) {
      heldBack = true
      return
    }
    const next = drawnOf(events)
    const { remove, add } = eventChanges(onScreen, next)
    if (remove.length === 0 && add.length === 0) return
    const api = calendar()
    if (remove.length + add.length > BULK_CHANGE_THRESHOLD) {
      api.refetchEvents()
      return
    }
    onScreen = next
    // In WebKit a view load can finish during a drag. FullCalendar then merges
    // the dragged instance back under the same public ID as the fetched one.
    // Replace both, not just the first one returned by getEventById.
    if (import.meta.env.MYCAL_WEBKIT === 'true' && remove.length > 0) {
      const replaced = new Set(remove)
      for (const event of api.getEvents().filter((item) => replaced.has(item.id))) event.remove()
    } else {
      for (const id of remove) api.getEventById(id)?.remove()
    }
    // `true` puts the event with the fetched ones, so the next fetch replaces it like them.
    for (const item of add) api.addEvent(toInput(item), true)
  }

  // The year view draws dots and no events, so there is nothing on screen to change one by one.
  const drawsEvents = (): boolean => calendar().view.type !== YEAR_VIEW

  function redraw(): void {
    // Nothing fetched yet: the in-flight initial load will read the latest colors, order and visibility when it arrives.
    if (!cache) return
    const current =
      activeRange && activeRange.key !== cache.key
        ? eventsFor(activeRange.start, activeRange.end, cache.events)
        : cache.events
    // The events held are kept: when FullCalendar asks for them again, it gets them without a fetch.
    if (drawsEvents()) change(current)
    else calendar().refetchEvents()
  }

  /** Forgets the events held and lets FullCalendar fetch the dates on screen itself. */
  const fetchAnew = Effect.sync(() => {
    cache = undefined
    calendar().refetchEvents()
  })

  /** Fetches `target` and merges any changes into what is on screen if no newer fetch superseded it. */
  const applyRange = (target: { key: string; start: Date; end: Date }): Effect.Effect<void, LoadFailed> =>
    fetchEvents(target.key, target.start, target.end).pipe(
      Effect.flatMap((fresh) =>
        // The view moved to other dates meanwhile; its own fetch has the new events.
        Effect.sync(() => {
          if (cache?.events === fresh) change(fresh)
        }),
      ),
    )

  /** Fetches the dates on screen again and changes only what changed. */
  const followChanges = Effect.suspend(() => {
    if (pressed()) {
      heldBack = true
      return Effect.void
    }
    const target = pendingFull ?? activeRange ?? cache
    if (!target || !drawsEvents()) return fetchAnew
    pendingFull = undefined
    return applyRange(target).pipe(
      // The main process did not answer; a plain fetch reports that the usual way.
      Effect.catchTag('LoadFailed', () => fetchAnew),
    )
  })

  const toInput = ({ event, stack, color }: Drawn): EventInput => {
    const placement = placeEvent(event)
    return {
      id: drawnId(event),
      title: event.title,
      start: placement.start,
      end: placement.end,
      allDay: placement.allDay,
      color,
      className: joinClassNames(...placement.classNames),
      // Only events the user may change can be dragged; the calendar must be writable too.
      editable: event.editable,
      durationEditable: event.editable && !placement.spansDays,
      extendedProps: { event, stack, spansDays: placement.spansDays, order: placement.order },
    }
  }

  // FullCalendar draws only the answer to its newest request for events and drops an older one that comes
  // late. That is not always the feed's newest fetch: a reload can fetch while FullCalendar's request is
  // still on its way, and FullCalendar still draws that request's answer.
  let newestRequest = 0

  /** What FullCalendar gets for these events: the events to lay out, or none in the year view, which marks its days. */
  function inputsOf(events: CalendarEvent[], yearView: boolean, request: number): EventInput[] {
    if (!yearView) {
      const items = drawnOf(events)
      if (request === newestRequest) onScreen = items
      return items.map(toInput)
    }
    // FullCalendar discards stale event lists, but the dots are drawn outside it.
    if (request !== newestRequest) return []
    const shown = shownOf(events)
    // A day in the year view is too small for its events. FullCalendar gets none to lay out; each
    // event is a dot in its color. A working location is a label for the day, not an event.
    const dots = shown
      .filter((event) => !event.workingLocation)
      .map((event) => ({ start: event.start, end: event.end, color: drawable(colorOf(event)) }))
    markYear(dotsByDay(dots))
    return []
  }

  async function source(info: EventSourceFuncInfo): Promise<EventInput[]> {
    newestRequest += 1
    const request = newestRequest
    // Skip the transient range produced between expanding `duration` and `gotoDate` shifting `activeStart`.
    if (expanding()) return []
    // FullCalendar asks for events before its own view reflects the change.
    const yearView = shownView() === 'multiMonthYear'
    const { start, end } = info
    const key = `${start.toISOString()}|${end.toISOString()}`
    if (!initialLoaded && !yearView) {
      initialLoaded = true
      const visible = visibleRange()
      if (visible && visible.start > start && visible.end < end) {
        const visKey = `${visible.start.toISOString()}|${visible.end.toISOString()}`
        pendingFull = { key, start, end }
        const events = fetchEvents(visKey, visible.start, visible.end).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              const target = pendingFull
              if (!target || target.key !== key) return
              // After the visible week has painted and settled, fill the off-screen buffer in one batch.
              scheduleBackground(
                nextFrame.pipe(
                  Effect.andThen(Effect.sleep(150)),
                  Effect.andThen(
                    Effect.suspend(() => {
                      if (pendingFull?.key !== target.key) return Effect.void
                      pendingFull = undefined
                      return applyRange(target).pipe(Effect.ignore)
                    }),
                  ),
                ),
              )
            }),
          ),
        )
        return promised(events.pipe(Effect.map((loaded) => inputsOf(loaded, yearView, request))))
      }
    }
    pendingFull = undefined
    activeRange = { key, start, end }
    // Returning to a cached range (or narrowing into one) also supersedes any fetch still in flight for another range.
    if (cache?.key === key) {
      newestFetch += 1
      return inputsOf(cache.events, yearView, request)
    }
    if (cache && cache.start <= start && cache.end >= end) {
      newestFetch += 1
      return inputsOf(eventsFor(start, end, cache.events), yearView, request)
    }
    const events = fetchEvents(key, start, end)
    return promised(events.pipe(Effect.map((loaded) => inputsOf(loaded, yearView, request))))
  }

  function released(): void {
    if (!heldBack) return
    heldBack = false
    // Fetched again, not drawn from what was held back: a drop changes events too, and the main process
    // has that change now.
    run(followChanges)
  }

  return { source, follow: followChanges, redraw, released }
}
