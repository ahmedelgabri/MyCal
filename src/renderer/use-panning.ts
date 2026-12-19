import type { CalendarApi } from '@fullcalendar/react'
import { Effect, type Scope } from 'effect'
import { useState } from 'react'
import { flushSync } from 'react-dom'

import type { AllDayFit } from './all-day-row'
import { startOfDay, durationMs } from './dates'
import { listen, listenToScrolls, reported, useScoped } from './dom-effects'
import {
  addDays,
  columnAt,
  columnDates,
  columnOf,
  isPanView,
  nearEdge,
  startOfWeek,
  stepDate,
  visibleColumns,
  type PanViewName,
} from './panning'
import { isUserScroll, panGrid, panLead, panTo } from './scroll-sync'
import type { Settings } from './settings'
import type { ViewName } from './views'

interface Deps {
  /** The calendar's element, once it is on screen. */
  el: () => HTMLElement | null
  calendar: () => CalendarApi
  settings: () => Settings
  /** The initial view to align the starting focus day with (week start for week view, today otherwise). */
  initialView: ViewName
  /** Current buffer days on each side for a pan view (compact before idle expansion, full after). */
  bufferOf: (view: PanViewName) => number
  /** Expands the pan buffer to full before navigating or recentering near an edge. */
  expandBuffer: () => void
  /** Fits the all-day row to the days in view, unless a pan is going on. */
  allDay: AllDayFit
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
  const [made] = useState(() => createPanning(deps))
  useScoped(() => reported(made.listen), [made])
  return made.panning
}

function createPanning({ el, calendar, settings, initialView, bufferOf, expandBuffer, allDay, report }: Deps): {
  panning: Panning
  listen: Effect.Effect<void, never, Scope.Scope>
} {
  // The first day shown in the day and week views. FullCalendar draws more days around it, see panning.ts.
  const today = startOfDay(new Date())
  let focus = initialView === 'timeGridWeek' ? startOfWeek(today, settings().weekStart) : today
  // How far, in pixels, a pan has moved past the focus day's left edge.
  let focusOffset = 0
  let placed = false
  let lastScrollLeft = -1
  let lastSettledLeft = 0

  /** The pannable view on screen with its grid and columns. Null in the month view, and until the grid is laid out. */
  const pan = Effect.sync((): { grid: HTMLElement; columns: Date[]; columnWidth: number; visible: number } | null => {
    const { type, activeStart, activeEnd } = calendar().view
    if (!isPanView(type)) return null
    const root = el()
    const grid = root && panGrid(root)
    if (!grid) return null
    const { showWeekends, dayCount } = settings()
    const columns = columnDates(activeStart, activeEnd, showWeekends)
    const visible = visibleColumns(type, showWeekends, dayCount)
    // The columns' own box: FullCalendar puts a spacer after them that is wider for a moment while it lays
    // out, and in the scroll width that looks like columns that do not fit.
    const columnWidth = (grid.firstElementChild?.getBoundingClientRect().width ?? grid.scrollWidth) / columns.length
    // Until FullCalendar has measured the grid, the columns are squeezed into it and positions mean nothing.
    if (Math.abs(columnWidth * visible - grid.clientWidth) > 1) return null
    return { grid, columns, columnWidth, visible }
  })

  /** Puts the focus day at the grid's left edge, or as far past it as the pan was, and reports the days in view. */
  const place = Effect.gen(function* () {
    const now = yield* pan
    if (!now) return
    const { grid, columns, columnWidth, visible } = now
    const index = columnOf(columns, focus)
    const left = index * columnWidth + focusOffset
    placed = true
    panTo(grid, left)
    lastScrollLeft = grid.scrollLeft
    lastSettledLeft = lastScrollLeft
    yield* allDay.changed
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

  const show = (date: Date, offset = 0): Effect.Effect<void> =>
    Effect.gen(function* () {
      const { type } = calendar().view
      if (!isPanView(type)) return
      yield* stopSlide
      expandBuffer()
      focus = startOfDay(date)
      focusOffset = offset
      const start = addDays(focus, -bufferOf(type))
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
      const day = stepDate(focus, direction * now.visible, settings().showWeekends)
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
      if (!root) return
      const tokens = getComputedStyle(root)
      const duration = durationMs(tokens.getPropertyValue('--mc-d-move')) * Number(tokens.getPropertyValue('--mc-k'))
      if (!(duration > 0)) return
      const easing = tokens.getPropertyValue('--mc-e-move').trim()
      for (const part of panParts()) {
        part.animate([{ transform: `translateX(${distance}px)` }, { transform: 'none' }], { duration, easing })
      }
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
      if (!(e.target instanceof HTMLElement) || !('panX' in e.target.dataset) || !('panY' in e.target.dataset)) return
      // Pure vertical scrolling through hours leaves scrollLeft unchanged: skip DOM reads and Date allocations.
      const left = e.target.scrollLeft
      if (left === lastScrollLeft) return
      lastScrollLeft = left
      const now = yield* pan
      if (!now || e.target !== now.grid) return
      const { columns, columnWidth, visible } = now
      const index = columnAt(left, columnWidth, columns.length, visible)
      const day = columns[index]
      if (!day) return
      focusOffset = left - index * columnWidth
      if (day.getTime() !== focus.getTime()) yield* reportDays(columns, index, visible)
    })

  // Chromium can paint the grid before its scroll event moves the headers, even showing unpainted
  // tiles. Apply the trackpad's deltas to all three together, including those from momentum.
  const wheel = (event: WheelEvent): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (!event.cancelable || event.ctrlKey || event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || !event.deltaX) return
      if (!(event.target instanceof Element)) return
      const source = event.target.closest<HTMLElement>('[data-pan-x]')
      if (!source) return
      const now = yield* pan
      if (!now) return
      const { columns, columnWidth, visible, grid } = now
      const first = columns[0]
      if (!first) return
      event.preventDefault()
      yield* allDay.panning
      if (source === grid && event.deltaY) grid.scrollTop += event.deltaY
      const left = grid.scrollLeft + event.deltaX
      // Shift early so the next days' events can load off screen. Do not clamp an overshoot:
      // one step can carry the viewport beyond all the drawn columns.
      const index = Math.round(left / columnWidth)
      if (!nearEdge(index, columns.length, visible)) {
        panTo(grid, left)
        return
      }
      const day = stepDate(first, index, settings().showWeekends)
      yield* show(day, left - index * columnWidth)
    })

  // Scrollbars and drags can reach an edge without a wheel event. Only the lead's scrollend counts.
  const settle = (e: Event): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (!placed || !(e.target instanceof HTMLElement) || !('panX' in e.target.dataset)) return
      const now = yield* pan
      const root = el()
      if (!now || !root || e.target !== (panLead(root) ?? now.grid)) return
      const left = now.grid.scrollLeft
      yield* allDay.changed
      if (left === lastSettledLeft) return
      lastSettledLeft = left
      const { columns, columnWidth, visible } = now
      const index = columnAt(left, columnWidth, columns.length, visible)
      const day = columns[index]
      if (day && nearEdge(index, columns.length, visible)) yield* show(day, left - index * columnWidth)
    })

  const listening = Effect.gen(function* () {
    const root = el()
    if (!root) return
    yield* listen(root, 'wheel', wheel, { passive: false })
    yield* listenToScrolls(el, { scroll: follow, scrollend: settle })
  })

  return {
    panning: {
      place,
      show,
      step,
      focus: () => focus,
      firstDay,
    },
    listen: listening,
  }
}
