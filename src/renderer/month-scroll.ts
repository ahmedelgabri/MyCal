import type { CalendarApi } from '@fullcalendar/react'
import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

import { addDays, MONTH_ROWS, monthOfRows, nearRowEdge, startOfWeek } from './panning'
import { isUserScroll } from './scroll-sync'

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/** FullCalendar's own month view always shows one month, so the scrolling one is a view of MyCal's. */
export const MONTH_VIEW = 'dayGridWeeks'

interface Deps {
  /** The calendar's element, once it is on screen. */
  el: () => HTMLElement | null
  /** The style element for the rule that dims the days outside the month in the title. */
  dim: () => HTMLStyleElement | null
  calendar: () => CalendarApi
  weekStart: () => number
  /** Called with the six weeks in view and the month they show. */
  report: (start: Date, end: Date, month: Date) => void
}

export interface MonthScroll {
  /** Finds the scrolling rows after the month view appears. */
  attach: () => HTMLElement | null
  /** Puts the top week back at the grid's top edge, after a draw or a resize. */
  place: () => void
  goTo: (date: Date) => void
  step: (direction: -1 | 1) => void
  /** The month in the title. */
  shown: () => Date
}

/** The month view that scrolls through the weeks without end. Call it once, with functions that stay the same. */
export function useMonthScroll(deps: Deps): MonthScroll {
  const [made] = useState(() => createMonthScroll(deps))
  useEffect(() => made.listen(), [made])
  return made.scroll
}

function createMonthScroll({ el, dim, calendar, weekStart, report }: Deps): {
  scroll: MonthScroll
  listen: () => () => void
} {
  // The first day of the week row at the grid's top edge.
  let top = startOfWeek(new Date(), weekStart())
  // How far, in pixels, a scroll has moved past that row's top edge.
  let offset = 0
  function rows(): { grid: HTMLElement; weeks: Date[]; rowHeight: number } | null {
    const { type, activeStart, activeEnd } = calendar().view
    const grid = el()?.querySelector<HTMLElement>('[data-month-scroll]')
    if (type !== MONTH_VIEW || !grid) return null
    const count = Math.round((activeEnd.getTime() - activeStart.getTime()) / WEEK_MS)
    const rowHeight = grid.scrollHeight / count
    // Until FullCalendar has sized the rows, they are squeezed into the grid and positions mean nothing.
    if (grid.scrollHeight <= grid.clientHeight) return null
    return { grid, weeks: Array.from({ length: count }, (_week, i) => addDays(activeStart, i * 7)), rowHeight }
  }

  function reportFrom(week: Date): void {
    top = week
    const month = monthOfRows(week)
    const key = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`
    const style = dim()
    // A style rule, so a scroll does not redraw the grid.
    if (style) {
      style.textContent = `#calendar .nt-month-cell:not([data-date^="${key}"]) .nt-day-number { color: var(--text-3); }`
    }
    report(week, addDays(week, MONTH_ROWS.visible * 7), month)
  }

  function place(): void {
    const now = rows()
    if (!now) return
    const found = now.weeks.findIndex((week) => week >= top)
    const index = found === -1 ? 0 : found
    now.grid.scrollTop = index * now.rowHeight + offset
    const week = now.weeks[index]
    if (week) reportFrom(week)
  }

  function draw(from: Date): void {
    flushSync(() => {
      calendar().gotoDate(from)
    })
    place()
  }

  /** The row nearest the grid's top edge, among those that leave six rows below them. */
  function rowAtTop(now: NonNullable<ReturnType<typeof rows>>): number {
    const last = Math.max(now.weeks.length - MONTH_ROWS.visible, 0)
    return Math.min(Math.max(Math.round(now.grid.scrollTop / now.rowHeight), 0), last)
  }

  function listen(): () => void {
    const stopped = new AbortController()
    const { signal } = stopped
    // Scroll events do not bubble, so these listen on the way down.
    el()?.addEventListener(
      'scroll',
      (e) => {
        if (!isUserScroll()) return
        const now = rows()
        if (!now || e.target !== now.grid) return
        const index = rowAtTop(now)
        const week = now.weeks[index]
        if (!week) return
        offset = now.grid.scrollTop - index * now.rowHeight
        if (week.getTime() !== top.getTime()) reportFrom(week)
      },
      { capture: true, passive: true, signal },
    )
    // The range moves only once a scroll has come to rest. A draw in the middle of a scroll would jump:
    // FullCalendar scrolls to its current date's row after every draw.
    el()?.addEventListener(
      'scrollend',
      (e) => {
        const now = rows()
        if (!now || e.target !== now.grid) return
        if (nearRowEdge(rowAtTop(now), now.weeks.length)) draw(top)
      },
      { capture: true, passive: true, signal },
    )
    return (): void => {
      stopped.abort()
    }
  }

  function goTo(date: Date): void {
    top = startOfWeek(new Date(date.getFullYear(), date.getMonth(), 1), weekStart())
    offset = 0
    draw(top)
  }

  const scroll: MonthScroll = {
    attach() {
      const grid = [...(el()?.querySelectorAll<HTMLElement>('div') ?? [])].find(
        (div) => getComputedStyle(div).overflowY === 'auto',
      )
      if (grid) grid.dataset['monthScroll'] = ''
      return grid ?? null
    },
    place,
    goTo,
    step(direction) {
      const month = monthOfRows(top)
      goTo(new Date(month.getFullYear(), month.getMonth() + direction, 1))
    },
    shown: () => monthOfRows(top),
  }
  return { scroll, listen }
}
