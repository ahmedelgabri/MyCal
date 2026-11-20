import type { CalendarApi } from '@fullcalendar/react'
import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

import { startOfDay } from './dates'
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
/** A pan moves this far before its direction is fixed, so a slightly crooked gesture still pans one way. */
const AXIS_LOCK_PX = 8

/** A wheel step in pixels, for the line and page steps some mice send. */
function wheelPixels(el: HTMLElement, e: WheelEvent, axis: 'x' | 'y'): number {
  const delta = axis === 'x' ? e.deltaX : e.deltaY
  if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) return delta * 16
  if (e.deltaMode === WheelEvent.DOM_DELTA_PAGE) return delta * (axis === 'x' ? el.clientWidth : el.clientHeight)
  return delta
}

interface Deps {
  /** The calendar's element, once it is on screen. */
  el: () => HTMLElement | null
  calendar: () => CalendarApi
  settings: () => Settings
  /** Fits the all-day row to the days in view; not exactly in the middle of a pan. */
  fitAllDay: (exact: boolean) => void
  /** Called with the days in view. */
  report: (start: Date, end: Date, current: Date) => void
}

export interface Panning {
  /** Puts the focus day at the grid's left edge, or as far past it as the pan was, and reports the days in view. */
  place: () => void
  /** Shows a day at the grid's left edge. */
  show: (date: Date) => void
  step: (direction: -1 | 1) => void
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
  useEffect(() => made.listen(), [made])
  return made.panning
}

function createPanning({ el, calendar, settings, fitAllDay, report }: Deps): {
  panning: Panning
  listen: () => () => void
} {
  // The first day shown in the day and week views. FullCalendar draws more days around it, see panning.ts.
  let focus = startOfWeek(startOfDay(new Date()), settings().weekStart)
  // How far, in pixels, a pan has moved past the focus day's left edge.
  let focusOffset = 0
  // The snap waiting for a pan to be still. A move of the app's own cancels it.
  let restTimer: number | undefined

  function stopRest(): void {
    if (restTimer !== undefined) window.clearTimeout(restTimer)
    restTimer = undefined
  }

  /** The pannable view on screen with its grid and columns. Null in the month view, and until the grid is laid out. */
  function pan(): { grid: HTMLElement; columns: Date[]; columnWidth: number; visible: number; buffer: number } | null {
    const { type, activeStart, activeEnd } = calendar().view
    const root = el()
    const grid = root && panGrid(root)
    if (!isPanView(type) || !grid) return null
    const { showWeekends, dayCount } = settings()
    const columns = columnDates(activeStart, activeEnd, showWeekends)
    const visible = visibleColumns(type, showWeekends, dayCount)
    const columnWidth = grid.scrollWidth / columns.length
    // Until FullCalendar has measured the grid, the columns are squeezed into it and positions mean nothing.
    if (Math.abs(columnWidth * visible - grid.clientWidth) > 1) return null
    return { grid, columns, columnWidth, visible, buffer: PAN_VIEWS[type].buffer }
  }

  /** Puts the focus day at the grid's left edge, or as far past it as the pan was, and reports the days in view. */
  function place(): void {
    stopRest()
    const now = pan()
    if (!now) return
    const { grid, columns, columnWidth, visible } = now
    const index = columnOf(columns, focus)
    grid.scrollLeft = index * columnWidth + focusOffset
    fitAllDay(true)
    reportDays(columns, index, visible)
  }

  function reportDays(columns: Date[], index: number, visible: number): void {
    const first = columns[index]
    const last = columns[index + visible - 1]
    if (!first || !last) return
    focus = first
    report(first, addDays(last, 1), first)
  }

  function show(date: Date): void {
    const { type } = calendar().view
    if (!isPanView(type)) return
    focus = startOfDay(date)
    focusOffset = 0
    const start = addDays(focus, -PAN_VIEWS[type].buffer)
    flushSync(() => {
      calendar().gotoDate(start)
    })
    place()
  }

  function step(direction: -1 | 1): void {
    const now = pan()
    if (!now) return
    const day = now.columns[columnOf(now.columns, focus) + direction * now.visible]
    if (day) show(day)
  }

  /** The day a view opens on: a week view shows a whole week, from the week start in Settings. */
  const firstDay = (view: ViewName, date: Date): Date =>
    view === 'timeGridWeek' ? startOfWeek(date, settings().weekStart) : date

  function listen(): () => void {
    const stopped = new AbortController()
    const { signal } = stopped
    // The pan in progress: where it started, the way it moves and whether it moves fast enough to be a flick.
    let wheelAt = 0
    let startIndex: number | undefined
    let wheelDirection = 0
    let flick = false
    // True while a pan snaps itself into place; the scroll events of that are not the user's.
    let settling = false
    // The direction the pan is locked to, and what it has moved before the direction was known.
    let axis: 'x' | 'y' | undefined
    let axisTimer: number | undefined
    let movedX = 0
    let movedY = 0
    let pendingX = 0
    let pendingY = 0
    let gridEl: HTMLElement | undefined

    function clearAxis(): void {
      if (axisTimer !== undefined) window.clearTimeout(axisTimer)
      axisTimer = undefined
      axis = undefined
    }

    /** Ends the pan: the next wheel step picks a direction again, and a pan that moved sideways snaps. */
    function endAxis(): void {
      if (axisTimer !== undefined) window.clearTimeout(axisTimer)
      axisTimer = undefined
      if (!axis) return
      const flicked = flick
      const direction = wheelDirection
      axis = undefined
      flick = false
      wheelDirection = 0
      stopRest()
      restTimer = window.setTimeout(() => {
        restTimer = undefined
        rest(flicked, direction)
      }, REST_MS)
    }

    // A flick goes on to the start of a week; a careful scroll rests on the nearest day. The other day
    // views have no week to go on to, so they rest on the nearest day in either case.
    function rest(flicked: boolean, direction: number): void {
      const now = pan()
      if (!now) return
      fitAllDay(true)
      const { grid, columns, columnWidth, visible, buffer } = now
      const index = columnAt(grid.scrollLeft, columnWidth, columns.length, visible)
      const day = columns[index]
      if (!day) return
      const target =
        flicked && calendar().view.type === 'timeGridWeek' && startIndex !== undefined
          ? weekSnap(columns, startIndex, index, direction, settings().weekStart)
          : index
      const targetDay = columns[target]
      if (!targetDay) return
      focus = targetDay
      focusOffset = 0
      const left = target * columnWidth
      if (Math.abs(left - grid.scrollLeft) > 1) {
        settling = true
        grid.scrollTo({ left, behavior: 'smooth' })
      }
      reportDays(columns, target, visible)
      if (nearEdge(target, columns.length, visible)) {
        flushSync(() => {
          calendar().gotoDate(addDays(targetDay, -buffer))
        })
        place()
      }
    }

    el()?.addEventListener(
      'wheel',
      (e) => {
        if (e.ctrlKey) return
        stopRest()
        if (settling) {
          // The pan starts again: leave the snap where it is, so the wheel is not swallowed.
          const now = pan()
          settling = false
          now?.grid.scrollTo({ left: now.grid.scrollLeft, behavior: 'instant' })
        }
        const at = performance.now()
        const gap = at - wheelAt
        if (gap > PAN_GAP_MS) {
          clearAxis()
          const now = pan()
          startIndex = now ? columnAt(now.grid.scrollLeft, now.columnWidth, now.columns.length, now.visible) : undefined
          gridEl = now?.grid
          wheelDirection = 0
          flick = false
          movedX = 0
          movedY = 0
          pendingX = 0
          pendingY = 0
        }
        wheelAt = at
        if (!gridEl) return
        // The wheel is MyCal's, not the browser's: the steps before the direction is known must not move the
        // other axis, so they wait here and are applied on one axis once there is enough to choose it.
        const stepX = wheelPixels(gridEl, e, 'x')
        const stepY = wheelPixels(gridEl, e, 'y')
        e.preventDefault()
        if (!axis) {
          pendingX += stepX
          pendingY += stepY
          movedX += Math.abs(stepX)
          movedY += Math.abs(stepY)
          if (movedX + movedY < AXIS_LOCK_PX) return
          axis = movedX > movedY ? 'x' : 'y'
          if (axis === 'x') gridEl.scrollLeft += pendingX
          else gridEl.scrollTop += pendingY
          pendingX = 0
          pendingY = 0
          if (axis === 'y') {
            wheelDirection = 0
            flick = false
          }
        } else if (axis === 'x') {
          gridEl.scrollLeft += stepX
        } else {
          gridEl.scrollTop += stepY
        }
        if (axisTimer !== undefined) window.clearTimeout(axisTimer)
        axisTimer = window.setTimeout(endAxis, PAN_GAP_MS)
        if (axis === 'y' || Math.abs(stepX) < 1) return
        const speed = gap > 4 ? (Math.abs(stepX) / gap) * 1000 : 0
        if (Math.abs(stepX) >= FLICK_STEP_PX || speed >= FLICK_SPEED) flick = true
        wheelDirection = Math.sign(stepX)
      },
      { capture: true, passive: false, signal },
    )
    // The title and the mini calendar follow the pan. Scroll events do not bubble, so these listen on the
    // way down.
    el()?.addEventListener(
      'scroll',
      (e) => {
        if (!isUserScroll()) return
        const now = pan()
        if (!now || e.target !== now.grid) return
        // The pan's own snap is not a pan by the user.
        if (settling) return
        const { grid, columns, columnWidth, visible } = now
        const index = columnAt(grid.scrollLeft, columnWidth, columns.length, visible)
        const day = columns[index]
        if (!day) return
        focusOffset = grid.scrollLeft - index * columnWidth
        fitAllDay(false)
        if (day.getTime() !== focus.getTime()) reportDays(columns, index, visible)
      },
      { capture: true, passive: true, signal },
    )
    // The smooth snap is the only scroll that ends without the wheel handler knowing.
    el()?.addEventListener(
      'scrollend',
      (e) => {
        const now = pan()
        if (!now || e.target !== now.grid) return
        if (settling) settling = false
      },
      { capture: true, passive: true, signal },
    )
    return (): void => {
      stopRest()
      clearAxis()
      stopped.abort()
    }
  }

  return { panning: { place, show, step, focus: () => focus, firstDay }, listen }
}
