import type { CalendarApi } from '@fullcalendar/react'
import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

import { isUserScroll } from './scroll-sync'
import { dotFit, dotsCss } from './year-dots'

/**
 * FullCalendar's own year view shows one year. MyCal's draws the year before and the year after too, so
 * the months scroll on from one year into the next.
 */
export const YEAR_VIEW = 'multiMonthYears'

/** The three years drawn around the year of FullCalendar's current date. */
export const yearRange = (current: Date): { start: Date; end: Date } => ({
  start: new Date(current.getFullYear() - 1, 0, 1),
  end: new Date(current.getFullYear() + 2, 0, 1),
})

const monthKey = (ofYear: number, month: number): string => `${ofYear}-${String(month + 1).padStart(2, '0')}`

/** Where a month starts in the scrolling content, or null when it is not drawn. */
function topOf(scroller: HTMLElement, ofYear: number, month = 0): number | null {
  const table = scroller.querySelector(`[role="table"][data-date="${monthKey(ofYear, month)}"]`)
  if (!table) return null
  return table.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
}

/** The gap between the dots and the edges of their day cell, as in calendar-theme.css. */
const DOT_INSET = 4

interface Deps {
  /** The calendar's element, once it is on screen. */
  el: () => HTMLElement | null
  /** The style element for the dots. */
  dots: () => HTMLStyleElement | null
  calendar: () => CalendarApi
  /** Called with the year in view. */
  report: (start: Date, end: Date) => void
}

export interface YearScroll {
  /** Finds the scrolling months after the year view appears. */
  attach: () => HTMLElement | null
  /** Puts the year back where it was, after a draw or a resize. */
  place: () => void
  /** Jumps to the year of a date, with the date's month in view. */
  goTo: (date: Date) => void
  step: (direction: -1 | 1) => void
  /** The first day of the year in the title. */
  shown: () => Date
  /** Draws these days' dots, one per event in the event's color, and no other. */
  mark: (days: Map<string, string[]>) => void
}

/** The year view that scrolls on into the next year. Call it once, with functions that stay the same. */
export function useYearScroll(deps: Deps): YearScroll {
  const [made] = useState(() => createYearScroll(deps))
  useEffect(() => made.listen(), [made])
  return made.scroll
}

function createYearScroll({ el, dots, calendar, report }: Deps): { scroll: YearScroll; listen: () => () => void } {
  let year = new Date().getFullYear()
  // How far, in pixels, a scroll has moved past the top of that year's January.
  let offset = 0
  let marked = new Map<string, string[]>()

  const grid = (): HTMLElement | null =>
    calendar().view.type === YEAR_VIEW ? (el()?.querySelector<HTMLElement>('[data-year-scroll]') ?? null) : null

  function reportYear(next: number): void {
    year = next
    report(new Date(year, 0, 1), new Date(year + 1, 0, 1))
  }

  function place(): void {
    const scroller = grid()
    if (!scroller) return
    const top = topOf(scroller, year)
    if (top === null) return
    scroller.scrollTop = top + offset
    reportYear(year)
    drawDots()
  }

  /** Writes the dots for the size the day cells have now: a narrow window fits fewer in a cell. */
  function drawDots(): void {
    const cell = grid()?.querySelector<HTMLElement>('[role="cell"][data-date]')
    const number = cell?.querySelector<HTMLElement>('.nt-day-number')
    if (!cell || !number) return
    const room = dotFit(cell.clientWidth - 2 * DOT_INSET, cell.clientHeight - number.offsetHeight - DOT_INSET)
    const style = dots()
    // A style rule, so the dots do not depend on when FullCalendar draws a day again.
    if (style) style.textContent = dotsCss(marked, room)
  }

  function draw(): void {
    flushSync(() => {
      calendar().gotoDate(new Date(year, 0, 1))
    })
    place()
  }

  function listen(): () => void {
    const stopped = new AbortController()
    const { signal } = stopped
    // Scroll events do not bubble, so these listen on the way down.
    el()?.addEventListener(
      'scroll',
      (e) => {
        const scroller = grid()
        if (!isUserScroll() || !scroller || e.target !== scroller) return
        // The year that fills the upper part of the grid is the one in the title.
        const line = scroller.scrollTop + scroller.clientHeight / 3
        const drawn = calendar().getDate().getFullYear()
        const inView = [drawn + 1, drawn, drawn - 1].find(
          (candidate) => (topOf(scroller, candidate) ?? Infinity) <= line,
        )
        if (inView === undefined) return
        offset = scroller.scrollTop - (topOf(scroller, inView) ?? 0)
        if (inView !== year) reportYear(inView)
      },
      { capture: true, passive: true, signal },
    )
    // The drawn years move only once a scroll has come to rest; a draw in the middle of one would jump.
    el()?.addEventListener(
      'scrollend',
      (e) => {
        const scroller = grid()
        if (!scroller || e.target !== scroller) return
        if (year !== calendar().getDate().getFullYear()) draw()
      },
      { capture: true, passive: true, signal },
    )
    return (): void => {
      stopped.abort()
    }
  }

  const scroll: YearScroll = {
    attach() {
      const scroller = [...(el()?.querySelectorAll<HTMLElement>('div') ?? [])].find(
        (div) => getComputedStyle(div).overflowY === 'auto',
      )
      if (scroller) scroller.dataset['yearScroll'] = ''
      return scroller ?? null
    },
    place,
    goTo(date) {
      year = date.getFullYear()
      offset = 0
      draw()
      // January is at the top now. In a short window the date's month can be below the fold.
      const scroller = grid()
      const month = scroller && topOf(scroller, year, date.getMonth())
      const january = scroller && topOf(scroller, year)
      if (!scroller || month === null || january === null) return
      const bottom = scroller
        .querySelector(`[data-date="${monthKey(year, date.getMonth())}"]`)
        ?.getBoundingClientRect().bottom
      if (bottom !== undefined && bottom > scroller.getBoundingClientRect().bottom) {
        offset = month - january
        place()
      }
    },
    step(direction) {
      year += direction
      offset = 0
      draw()
    },
    shown: () => new Date(year, 0, 1),
    mark(days) {
      marked = days
      drawDots()
    },
  }
  return { scroll, listen }
}
