import type { CalendarApi } from '@fullcalendar/react'
import { Effect, type Scope } from 'effect'
import { useState } from 'react'
import { flushSync } from 'react-dom'

import { startOfDay, durationMs } from './dates'
import { listenToScrolls, useLatestRun, useScoped } from './dom-effects'
import {
  addDays,
  columnAt,
  columnDates,
  columnOf,
  isPanView,
  nearEdge,
  PAN_VIEWS,
  startOfWeek,
  visibleColumns,
} from './panning'
import { isUserScroll, panGrid, panLead } from './scroll-sync'
import type { Settings } from './settings'
import type { ViewName } from './views'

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

  // The title and the mini calendar follow the pan.
  const follow = (e: Event): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (!isUserScroll()) return
      const now = yield* pan
      if (!now || e.target !== now.grid) return
      const { grid, columns, columnWidth, visible } = now
      const index = columnAt(grid.scrollLeft, columnWidth, columns.length, visible)
      const day = columns[index]
      if (!day) return
      focusOffset = grid.scrollLeft - index * columnWidth
      yield* fitAllDay(false)
      if (day.getTime() !== focus.getTime()) yield* reportDays(columns, index, visible)
    })

  // The drawn range moves only once a pan has come to rest. Moving it in the middle of a pan means
  // setting the scroll position while the trackpad's momentum is still setting it too. A pan over the day
  // header or the all-day row ends a scroll of the grid at each step, so only the end of the pan counts.
  const settle = (e: Event): Effect.Effect<void> =>
    Effect.gen(function* () {
      const now = yield* pan
      const root = el()
      if (!now || !root || e.target !== (panLead(root) ?? now.grid)) return
      yield* fitAllDay(true)
      const { grid, columns, columnWidth, visible, buffer } = now
      const index = columnAt(grid.scrollLeft, columnWidth, columns.length, visible)
      const day = columns[index]
      if (!day || !nearEdge(index, columns.length, visible)) return
      focus = day
      focusOffset = 0
      flushSync(() => {
        calendar().gotoDate(addDays(day, -buffer))
      })
      yield* place
    })

  const listen = listenToScrolls(el, { scroll: follow, scrollend: settle })

  return { panning: { place, show, step, focus: () => focus, firstDay }, listen }
}
