import type { CalendarApi } from '@fullcalendar/react'
import { Effect, type Scope } from 'effect'
import { useState } from 'react'
import { flushSync } from 'react-dom'

import { listenToScrolls, useScoped } from './dom-effects'
import { isUserScroll } from './scroll-sync'
import type { ScrollView } from './views'
import { dotsCss } from './year-dots'

/**
 * FullCalendar's own year view shows one year. MyCal's draws the years around it too, so the months
 * scroll on from one year into the next.
 */
export const YEAR_VIEW = 'multiMonthYears'

/**
 * How many years are drawn before and after the year in view. A year is small: two rows of months in a
 * wide window. The years after it must be taller than the window, or the next one cannot reach the top.
 */
const YEARS_AROUND = 2

/** The years drawn around the year of FullCalendar's current date. */
export const yearRange = (current: Date): { start: Date; end: Date } => ({
  start: new Date(current.getFullYear() - YEARS_AROUND, 0, 1),
  end: new Date(current.getFullYear() + YEARS_AROUND + 1, 0, 1),
})

const monthKey = (ofYear: number, month: number): string => `${ofYear}-${String(month + 1).padStart(2, '0')}`

/** Where a month starts in the scrolling content, or null when it is not drawn. */
function topOf(scroller: HTMLElement, ofYear: number, month = 0): number | null {
  const table = scroller.querySelector(`[role="table"][data-date="${monthKey(ofYear, month)}"]`)
  if (!table) return null
  return table.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
}

interface Deps {
  /** The calendar's element, once it is on screen. */
  el: () => HTMLElement | null
  /** The style element for the dots. */
  dots: () => HTMLStyleElement | null
  calendar: () => CalendarApi
  /** Called with the year in view. */
  report: (start: Date, end: Date) => Effect.Effect<void>
}

export interface YearScroll extends ScrollView {
  /** Draws these days' dots, one per event in the event's color, and no other. */
  mark: (days: Map<string, string[]>) => Effect.Effect<void>
}

/** The year view that scrolls on into the next year. Call it once, with functions that stay the same. */
export function useYearScroll(deps: Deps): YearScroll {
  const [made] = useState(() => createYearScroll(deps))
  useScoped(() => made.listen, [made])
  return made.scroll
}

function createYearScroll({ el, dots, calendar, report }: Deps): {
  scroll: YearScroll
  listen: Effect.Effect<void, never, Scope.Scope>
} {
  let year = new Date().getFullYear()
  // How far, in pixels, a scroll has moved past the top of that year's January.
  let offset = 0
  let marked = new Map<string, string[]>()

  const grid = Effect.sync((): HTMLElement | null =>
    calendar().view.type === YEAR_VIEW ? (el()?.querySelector<HTMLElement>('[data-year-scroll]') ?? null) : null,
  )

  const reportYear = (next: number): Effect.Effect<void> =>
    Effect.suspend(() => {
      year = next
      return report(new Date(year, 0, 1), new Date(year + 1, 0, 1))
    })

  const place = Effect.gen(function* () {
    const scroller = yield* grid
    if (!scroller) return
    const top = topOf(scroller, year)
    if (top === null) return
    scroller.scrollTop = top + offset
    yield* reportYear(year)
    yield* drawDots
  })

  /** Writes the dots, and the color of this month's name. */
  const drawDots = Effect.sync(() => {
    const style = dots()
    if (!style) return
    const now = new Date()
    const thisMonth = `[data-year-scroll] [data-date="${monthKey(now.getFullYear(), now.getMonth())}"] .nt-month-title { color: var(--mc-now); }`
    // A style rule, so the dots do not depend on when FullCalendar draws a day again.
    style.textContent = `${thisMonth}\n${dotsCss(marked)}`
  })

  const draw = Effect.gen(function* () {
    flushSync(() => {
      calendar().gotoDate(new Date(year, 0, 1))
    })
    yield* place
  })

  const follow = (e: Event): Effect.Effect<void> =>
    Effect.gen(function* () {
      const scroller = yield* grid
      if (!isUserScroll() || !scroller || e.target !== scroller) return
      // The year that fills the upper part of the grid is the one in the title.
      const line = scroller.scrollTop + scroller.clientHeight / 3
      const drawn = calendar().getDate().getFullYear()
      const inView = Array.from({ length: 2 * YEARS_AROUND + 1 }, (_year, i) => drawn + YEARS_AROUND - i).find(
        (candidate) => (topOf(scroller, candidate) ?? Infinity) <= line,
      )
      if (inView === undefined) return
      offset = scroller.scrollTop - (topOf(scroller, inView) ?? 0)
      if (inView !== year) yield* reportYear(inView)
    })

  // The drawn years move only once a scroll has come to rest; a draw in the middle of one would jump.
  const settle = (e: Event): Effect.Effect<void> =>
    Effect.gen(function* () {
      const scroller = yield* grid
      if (!scroller || e.target !== scroller) return
      if (year !== calendar().getDate().getFullYear()) yield* draw
    })

  const listen = listenToScrolls(el, { scroll: follow, scrollend: settle })

  const scroll: YearScroll = {
    attach: Effect.sync(() => {
      const scroller = [...(el()?.querySelectorAll<HTMLElement>('div') ?? [])].find(
        (div) => getComputedStyle(div).overflowY === 'auto',
      )
      if (scroller) scroller.dataset['yearScroll'] = ''
      return scroller ?? null
    }),
    place,
    goTo: (date) =>
      Effect.gen(function* () {
        year = date.getFullYear()
        offset = 0
        yield* draw
        // January is at the top now. In a short window the date's month can be below the fold.
        const scroller = yield* grid
        const month = scroller && topOf(scroller, year, date.getMonth())
        const january = scroller && topOf(scroller, year)
        if (!scroller || month === null || january === null) return
        const bottom = scroller
          .querySelector(`[data-date="${monthKey(year, date.getMonth())}"]`)
          ?.getBoundingClientRect().bottom
        if (bottom !== undefined && bottom > scroller.getBoundingClientRect().bottom) {
          offset = month - january
          yield* place
        }
      }),
    step: (direction) =>
      Effect.suspend(() => {
        year += direction
        offset = 0
        return draw
      }),
    shown: () => new Date(year, 0, 1),
    mark: (days) =>
      Effect.suspend(() => {
        marked = days
        return drawDots
      }),
  }
  return { scroll, listen }
}
