import type { CalendarApi } from '@fullcalendar/react'
import { Effect, type Scope } from 'effect'
import { useState } from 'react'
import { flushSync } from 'react-dom'

import { listenToScrolls, useScoped } from './dom-effects'
import { addDays, MONTH_ROWS, monthOfRows, nearRowEdge, startOfWeek } from './panning'
import { isUserScroll } from './scroll-sync'
import type { ScrollView } from './views'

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
  report: (start: Date, end: Date, month: Date) => Effect.Effect<void>
}

/** `place` puts the top week back at the grid's top edge; `shown` is the month in the title. */
export type MonthScroll = ScrollView

/** The rows on screen: the grid, the first day of each week drawn, and a row's height. */
interface Rows {
  grid: HTMLElement
  weeks: Date[]
  rowHeight: number
}

/** The month view that scrolls through the weeks without end. Call it once, with functions that stay the same. */
export function useMonthScroll(deps: Deps): MonthScroll {
  const [made] = useState(() => createMonthScroll(deps))
  useScoped(() => made.listen, [made])
  return made.scroll
}

function createMonthScroll({ el, dim, calendar, weekStart, report }: Deps): {
  scroll: MonthScroll
  listen: Effect.Effect<void, never, Scope.Scope>
} {
  // The first day of the week row at the grid's top edge.
  let top = startOfWeek(new Date(), weekStart())
  // How far, in pixels, a scroll has moved past that row's top edge.
  let offset = 0
  let lastDimKey = ''
  const rows = Effect.sync((): Rows | null => {
    const { type, activeStart, activeEnd } = calendar().view
    if (type !== MONTH_VIEW) return null
    const grid = el()?.querySelector<HTMLElement>('[data-month-scroll]')
    if (!grid) return null
    const count = Math.round((activeEnd.getTime() - activeStart.getTime()) / WEEK_MS)
    const rowHeight = grid.scrollHeight / count
    // Until FullCalendar has sized the rows, they are squeezed into the grid and positions mean nothing.
    if (grid.scrollHeight <= grid.clientHeight) return null
    return { grid, weeks: Array.from({ length: count }, (_week, i) => addDays(activeStart, i * 7)), rowHeight }
  })

  const reportFrom = (week: Date): Effect.Effect<void> =>
    Effect.suspend(() => {
      top = week
      const month = monthOfRows(week)
      const key = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`
      if (key !== lastDimKey) {
        const style = dim()
        // A style rule, so a scroll does not redraw the grid.
        if (style) {
          style.textContent = `#calendar .nt-month-cell:not([data-date^="${key}"]) .nt-day-number { color: var(--text-3); }`
          lastDimKey = key
        }
      }
      return report(week, addDays(week, MONTH_ROWS.visible * 7), month)
    })

  const place = Effect.gen(function* () {
    const now = yield* rows
    if (!now) return
    const found = now.weeks.findIndex((week) => week >= top)
    const index = found === -1 ? 0 : found
    now.grid.scrollTop = index * now.rowHeight + offset
    const week = now.weeks[index]
    if (week) yield* reportFrom(week)
  })

  const draw = (from: Date): Effect.Effect<void> =>
    Effect.gen(function* () {
      flushSync(() => {
        calendar().gotoDate(from)
      })
      yield* place
    })

  const follow = (e: Event): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (!isUserScroll() || !(e.target instanceof HTMLElement) || !('monthScroll' in e.target.dataset)) return
      const now = yield* rows
      if (!now || e.target !== now.grid) return
      const index = rowAtTop(now)
      const week = now.weeks[index]
      if (!week) return
      offset = now.grid.scrollTop - index * now.rowHeight
      if (week.getTime() !== top.getTime()) yield* reportFrom(week)
    })

  // The range moves only once a scroll has come to rest. A draw in the middle of a scroll would jump:
  // FullCalendar scrolls to its current date's row after every draw.
  const settle = (e: Event): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (!(e.target instanceof HTMLElement) || !('monthScroll' in e.target.dataset)) return
      const now = yield* rows
      if (!now || e.target !== now.grid) return
      if (nearRowEdge(rowAtTop(now), now.weeks.length)) yield* draw(top)
    })

  const listen = listenToScrolls(el, { scroll: follow, scrollend: settle })

  const goTo = (date: Date): Effect.Effect<void> =>
    Effect.suspend(() => {
      top = startOfWeek(new Date(date.getFullYear(), date.getMonth(), 1), weekStart())
      offset = 0
      return draw(top)
    })

  const scroll: MonthScroll = {
    attach: Effect.sync(() => {
      const grid = [...(el()?.querySelectorAll<HTMLElement>('div') ?? [])].find(
        (div) => getComputedStyle(div).overflowY === 'auto',
      )
      if (grid) grid.dataset['monthScroll'] = ''
      return grid ?? null
    }),
    place,
    goTo,
    step: (direction) =>
      Effect.suspend(() => {
        const month = monthOfRows(top)
        return goTo(new Date(month.getFullYear(), month.getMonth() + direction, 1))
      }),
    shown: () => monthOfRows(top),
  }
  return { scroll, listen }
}

/** The row nearest the grid's top edge, among those that leave six rows below them. */
function rowAtTop(now: Rows): number {
  const last = Math.max(now.weeks.length - MONTH_ROWS.visible, 0)
  return Math.min(Math.max(Math.round(now.grid.scrollTop / now.rowHeight), 0), last)
}
