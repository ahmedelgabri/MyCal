import type { CalendarApi } from '@fullcalendar/react'
import { Duration, Effect, Fiber, type Scope } from 'effect'
import { useState } from 'react'
import { flushSync } from 'react-dom'

import { startOfDay, durationMs } from './dates'
import { listen, listenToScrolls, useLatestRun, useScoped } from './dom-effects'
import {
  addDays,
  columnAt,
  columnDates,
  columnOf,
  isPanView,
  nearEdge,
  netDirection,
  PAN_VIEWS,
  startOfWeek,
  visibleColumns,
  weekSnap,
} from './panning'
import { isUserScroll, panGrid } from './scroll-sync'
import type { Settings } from './settings'
import type { ViewName } from './views'

/** A pan faster than this, in pixels per second, is a flick and snaps to a week in the week view. */
const FLICK_SPEED = 900
/** A single wheel step this wide is a flick too, for a mouse wheel that sends one step at a time. */
const FLICK_STEP_PX = 40
/** A pause this long starts a new pan, so one pan's speed does not count for the next. */
const PAN_GAP_MS = 120
/** A pan still for this long has come to rest; only then does it snap. */
const REST_MS = 150
/** A pan held at the edge of the drawn range picks up a new range this soon, without waiting to rest. */
const EDGE_MS = 60

interface Deps {
  /** The calendar's element, once it is on screen. */
  el: () => HTMLElement | null
  calendar: () => CalendarApi
  settings: () => Settings
  /** Fits the all-day row to the days in view; not exactly in the middle of a pan. */
  fitAllDay: (exact: boolean) => Effect.Effect<void>
  /** Called with the days in view. */
  report: (start: Date, end: Date, current: Date) => Effect.Effect<void>
}

export interface Panning {
  /** Puts the focus day at the grid's left edge, or as far past it as the pan was, and reports the days in view. */
  place: Effect.Effect<void>
  /** Shows a day at the grid's left edge. */
  show: (date: Date) => Effect.Effect<void>
  step: (direction: -1 | 1) => Effect.Effect<void>
  /** The first day shown. */
  focus: () => Date
  /** The day a view opens on: a week view shows a whole week, from the week start in Settings. */
  firstDay: (view: ViewName, date: Date) => Date
}

/**
 * The day and week views that pan sideways: FullCalendar draws weeks to both sides of the days in view,
 * see panning.ts. Call it once, with functions that stay the same.
 */
export function usePanning(deps: Deps): Panning {
  const afterSlide = useLatestRun()
  const [made] = useState(() => createPanning(deps, afterSlide))
  useScoped(() => made.listen, [made])
  return made.panning
}

function createPanning(
  { el, calendar, settings, fitAllDay, report }: Deps,
  afterSlide: (effect: Effect.Effect<void>) => void,
): {
  panning: Panning
  listen: Effect.Effect<void, never, Scope.Scope>
} {
  // The first day shown in the day and week views. FullCalendar draws more days around it, see panning.ts.
  let focus = startOfWeek(startOfDay(new Date()), settings().weekStart)
  // How far, in pixels, a pan has moved past the focus day's left edge.
  let focusOffset = 0
  // The pan in progress: where it started, the way it moves and whether it moves fast enough to be a flick.
  let wheelAt = 0
  let startIndex: number | undefined
  let startLeft = 0
  let wheelDirection = 0
  let flick = false
  // True while a pan snaps itself into place; the scroll events of that are not the user's.
  let settling = false
  let restFiber: Fiber.Fiber<void> | undefined
  let edgeFiber: Fiber.Fiber<void> | undefined
  let restToken = 0
  let edgeToken = 0
  // True while a pan that reached the edge draws a new range, so `place` leaves the pending snap alone.
  let extending = false

  function stopRest(): void {
    restToken += 1
    const fiber = restFiber
    restFiber = undefined
    if (fiber !== undefined) Effect.runFork(Fiber.interrupt(fiber))
  }

  function stopEdge(): void {
    edgeToken += 1
    const fiber = edgeFiber
    edgeFiber = undefined
    if (fiber !== undefined) Effect.runFork(Fiber.interrupt(fiber))
  }

  /** The pannable view on screen with its grid and columns. Null in the month view, and until the grid is laid out. */
  const pan = Effect.sync(
    (): { grid: HTMLElement; columns: Date[]; columnWidth: number; visible: number; buffer: number } | null => {
      const { type, activeStart, activeEnd } = calendar().view
      const root = el()
      const grid = root && panGrid(root)
      if (!isPanView(type) || !grid) return null
      const { showWeekends, dayCount } = settings()
      const columns = columnDates(activeStart, activeEnd, showWeekends)
      const visible = visibleColumns(type, showWeekends, dayCount)
      // The columns' own box: FullCalendar puts a spacer after them that is wider for a moment while it lays
      // out, and in the scroll width that looks like columns that do not fit.
      const columnWidth = (grid.firstElementChild?.getBoundingClientRect().width ?? grid.scrollWidth) / columns.length
      // Until FullCalendar has measured the grid, the columns are squeezed into it and positions mean nothing.
      if (Math.abs(columnWidth * visible - grid.clientWidth) > 1) return null
      return { grid, columns, columnWidth, visible, buffer: PAN_VIEWS[type].buffer }
    },
  )

  /** Puts the focus day at the grid's left edge, or as far past it as the pan was, and reports the days in view. */
  const place = Effect.gen(function* () {
    // Moving on at the edge must not drop the snap that is still waiting for the pan to rest.
    if (!extending) {
      stopRest()
      stopEdge()
    }
    const now = yield* pan
    if (!now) return
    const { grid, columns, columnWidth, visible } = now
    const index = columnOf(columns, focus)
    grid.scrollLeft = index * columnWidth + focusOffset
    yield* fitAllDay(true)
    yield* reportDays(columns, index, visible)
  })

  const reportDays = (columns: Date[], index: number, visible: number): Effect.Effect<void> =>
    Effect.suspend(() => {
      const first = columns[index]
      const last = columns[index + visible - 1]
      if (!first || !last) return Effect.void
      focus = first
      return report(first, addDays(last, 1), first)
    })

  const show = (date: Date): Effect.Effect<void> =>
    Effect.gen(function* () {
      stopRest()
      stopEdge()
      const { type } = calendar().view
      if (!isPanView(type)) return
      yield* stopSlide
      focus = startOfDay(date)
      focusOffset = 0
      const start = addDays(focus, -PAN_VIEWS[type].buffer)
      flushSync(() => {
        calendar().gotoDate(start)
      })
      yield* place
    })

  const step = (direction: -1 | 1): Effect.Effect<void> =>
    Effect.gen(function* () {
      yield* stopSlide
      const now = yield* pan
      if (!now) return
      const day = now.columns[columnOf(now.columns, focus) + direction * now.visible]
      if (!day) return
      yield* show(day)
      yield* slide(direction * now.visible * now.columnWidth)
    })

  /**
   * The days travel in the direction of time. The new days are in place already, with the days before
   * drawn beside them: the grid starts that far to the side and moves home. With animations off the
   * time for a move is zero, and the days are replaced in place.
   */
  const slide = (distance: number): Effect.Effect<void> =>
    Effect.sync(() => {
      const root = el()
      const grid = root && panGrid(root)
      if (!root || !grid) return
      const tokens = getComputedStyle(root)
      const duration = durationMs(tokens.getPropertyValue('--mc-d-move')) * Number(tokens.getPropertyValue('--mc-k'))
      if (!(duration > 0)) return
      const easing = tokens.getPropertyValue('--mc-e-move').trim()
      const moves = panParts().map((part) =>
        part.animate([{ transform: `translateX(${distance}px)` }, { transform: 'none' }], { duration, easing }),
      )
      // With snapping on, the grid's scroll position moves with its moving days, and the day header copies
      // that position only at the next frame. A slide that ends between frames leaves the header behind.
      grid.dataset['sliding'] = ''
      // The latest slide clears the mark: a step during a slide replaces the wait for the one before.
      afterSlide(
        Effect.promise(async () => Promise.allSettled(moves.map(async (move) => move.finished))).pipe(
          Effect.andThen(
            Effect.sync(() => {
              delete grid.dataset['sliding']
            }),
          ),
        ),
      )
    })

  /**
   * Ends a slide that still runs. It moves the grid's content, so the grid can be neither measured nor
   * placed under it: a step or a jump to a day while it runs would land where the slide was.
   */
  const stopSlide = Effect.sync(() => {
    for (const part of panParts()) for (const running of part.getAnimations()) running.cancel()
  })

  /** What moves sideways: the day headers, the all-day row and the hours pan together, each in its own scroller. */
  const panParts = (): Element[] =>
    [...(el()?.querySelectorAll('[data-pan-x]') ?? [])].flatMap((scroller) => [...scroller.children])

  /** The day a view opens on: a week view shows a whole week, from the week start in Settings. */
  const firstDay = (view: ViewName, date: Date): Date =>
    view === 'timeGridWeek' ? startOfWeek(date, settings().weekStart) : date

  // A flick goes on to the start of a week; a careful scroll rests on the nearest day. The other day
  // views have no week to go on to, so they rest on the nearest day in either case.
  const rest = (flicked: boolean, direction: number): Effect.Effect<void> =>
    Effect.gen(function* () {
      const now = yield* pan
      if (!now) return
      yield* fitAllDay(true)
      const { grid, columns, columnWidth, visible, buffer } = now
      const index = columnAt(grid.scrollLeft, columnWidth, columns.length, visible)
      const day = columns[index]
      if (!day) return
      const way = netDirection(startLeft, grid.scrollLeft, direction)
      const target =
        flicked && calendar().view.type === 'timeGridWeek' && startIndex !== undefined
          ? weekSnap(columns, startIndex, index, way, settings().weekStart)
          : index
      const targetDay = columns[target]
      if (!targetDay) return
      focus = targetDay
      focusOffset = 0
      const left = target * columnWidth
      if (Math.abs(left - grid.scrollLeft) > 1) {
        settling = true
        // A flick moves on at once, so the next flick is not swallowed by a long scroll. A careful
        // scroll settles gently, and it is short.
        if (flicked) grid.scrollLeft = left
        else grid.scrollTo({ left, behavior: 'smooth' })
      }
      yield* reportDays(columns, target, visible)
      if (nearEdge(target, columns.length, visible)) {
        flushSync(() => {
          calendar().gotoDate(addDays(targetDay, -buffer))
        })
        yield* place
      }
    })

  function scheduleRest(flicked: boolean, direction: number): void {
    stopRest()
    const token = restToken
    restFiber = Effect.runFork(
      Effect.sleep(Duration.millis(REST_MS)).pipe(
        Effect.andThen(rest(flicked, direction)),
        Effect.ensuring(
          Effect.sync(() => {
            if (restToken === token) restFiber = undefined
          }),
        ),
      ),
    )
  }

  /**
   * A long pan can reach the end of the days drawn for it before the user is done. If it is still
   * moving outward, draw the next range now; waiting for the pan to rest leaves the view stuck at the
   * edge until the fingers stop.
   */
  const extend = Effect.gen(function* () {
    const now = yield* pan
    if (!now) return
    const { grid, columns, columnWidth, visible, buffer } = now
    const at = columnAt(grid.scrollLeft, columnWidth, columns.length, visible)
    const stillOutward = wheelDirection > 0 ? at >= columns.length - visible : wheelDirection < 0 && at <= 0
    const day = columns[at]
    if (!stillOutward || !day) return
    focus = day
    focusOffset = 0
    extending = true
    yield* Effect.sync(() => {
      flushSync(() => {
        calendar().gotoDate(addDays(day, -buffer))
      })
    })
    yield* place
    // The pan goes on in a new drawn range; its start moves with it.
    startLeft = grid.scrollLeft
    startIndex = columnAt(grid.scrollLeft, columnWidth, columns.length, visible)
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        extending = false
      }),
    ),
  )

  function stretch(index: number, count: number, shown: number): void {
    const outward = wheelDirection > 0 ? index >= count - shown : wheelDirection < 0 && index <= 0
    if (!outward || edgeFiber !== undefined) return
    const token = edgeToken
    edgeFiber = Effect.runFork(
      Effect.sleep(Duration.millis(EDGE_MS)).pipe(
        Effect.andThen(extend),
        Effect.ensuring(
          Effect.sync(() => {
            if (edgeToken === token) edgeFiber = undefined
          }),
        ),
      ),
    )
  }

  function handleWheel(e: WheelEvent): void {
    stopRest()
    if (settling) {
      // The pan starts again: leave the snap where it is, so the wheel is not swallowed.
      const now = Effect.runSync(pan)
      settling = false
      now?.grid.scrollTo({ left: now.grid.scrollLeft, behavior: 'instant' })
    }
    if (Math.abs(e.deltaX) < 1) return
    const at = performance.now()
    if (at - wheelAt > PAN_GAP_MS) {
      const now = Effect.runSync(pan)
      startIndex = now ? columnAt(now.grid.scrollLeft, now.columnWidth, now.columns.length, now.visible) : undefined
      startLeft = now?.grid.scrollLeft ?? 0
      wheelDirection = 0
      flick = false
    }
    const gap = at - wheelAt
    const speed = gap > 4 ? (Math.abs(e.deltaX) / gap) * 1000 : 0
    if (Math.abs(e.deltaX) >= FLICK_STEP_PX || speed >= FLICK_SPEED) flick = true
    wheelDirection = Math.sign(e.deltaX)
    wheelAt = at
  }

  // The title and the mini calendar follow the pan.
  const follow = (e: Event): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (!isUserScroll()) return
      const now = yield* pan
      if (!now || e.target !== now.grid) return
      if (settling) return
      const { grid, columns, columnWidth, visible } = now
      const index = columnAt(grid.scrollLeft, columnWidth, columns.length, visible)
      const day = columns[index]
      if (!day) return
      stretch(index, columns.length, visible)
      focusOffset = grid.scrollLeft - index * columnWidth
      yield* fitAllDay(false)
      if (day.getTime() !== focus.getTime()) yield* reportDays(columns, index, visible)
    })

  // A scroll can end between two steps of a mouse wheel, so the snap waits for the pan to be still.
  const settle = (e: Event): Effect.Effect<void> =>
    Effect.gen(function* () {
      const now = yield* pan
      if (!now || e.target !== now.grid) return
      if (settling) {
        settling = false
        return
      }
      const flicked = flick
      const direction = wheelDirection
      // The direction stays until a new pan starts, so a range drawn at the edge can still use it.
      wheelAt = 0
      scheduleRest(flicked, direction)
    })

  const listenToPan: Effect.Effect<void, never, Scope.Scope> = Effect.gen(function* () {
    yield* listenToScrolls(el, { scroll: follow, scrollend: settle })
    yield* Effect.suspend(() => {
      const target = el()
      return target
        ? listen(target, 'wheel', (event) => Effect.sync(() => handleWheel(event)), {
            capture: true,
            passive: true,
          })
        : Effect.void
    })
    yield* Effect.acquireRelease(Effect.void, () =>
      Effect.sync(() => {
        stopRest()
        stopEdge()
      }),
    )
  })

  return { panning: { place, show, step, focus: () => focus, firstDay }, listen: listenToPan }
}
