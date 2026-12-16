import type { CalendarApi } from '@fullcalendar/react'
import { Effect, type Scope } from 'effect'
import { useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'

import { listenToScrolls, useScoped } from './dom-effects'
import { dayStep } from './panning'
import { isUserScroll } from './scroll-sync'
import type { ScrollView } from './views'
import { dotsCss } from './year-dots'

export const YEAR_VIEW = 'multiMonthYears'
export const MONTH_MIN_WIDTH = 160

const monthKey = (ofYear: number, month: number): string => `${ofYear}-${String(month + 1).padStart(2, '0')}`

/** Where a month starts in the scrolling content, or null when it is not drawn. */
function topOf(scroller: HTMLElement, ofYear: number, month = 0): number | null {
  const table = scroller.querySelector(`.nt-month[data-date="${monthKey(ofYear, month)}"]`)
  if (!table) return null
  return table.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
}

/** FullCalendar puts the month link inside the table alongside the rows. Only the rows belong there. */
function prepareMonths(scroller: HTMLElement): void {
  for (const month of scroller.querySelectorAll('.nt-month')) {
    // Use the visible title instead of FullCalendar's numeric “Go to YYYY-MM”.
    month.querySelector('.nt-month-title[aria-label]')?.removeAttribute('aria-label')
    const label = month.getAttribute('aria-labelledby')
    const table = month.querySelector('.nt-table')
    if (table && label !== null) {
      month.removeAttribute('role')
      month.removeAttribute('aria-labelledby')
      table.setAttribute('role', 'table')
      table.setAttribute('aria-labelledby', label)
    }

    // Changing the week start or hiding weekends replaces individual cells, not the whole month.
    const stops = month.querySelectorAll<HTMLElement>('.nt-day-number[tabindex="0"]')
    if (stops.length === 1) continue
    const first = month.querySelector<HTMLElement>('.nt-day-number')
    for (const day of stops) day.tabIndex = -1
    if (first) first.tabIndex = 0
  }
}

export function moveYearFocus(e: KeyboardEvent, showWeekends: boolean): void {
  if (!(e.target instanceof HTMLElement) || !e.target.matches('.nt-month .nt-day-number')) return
  const grid = e.target.closest('[data-year-scroll]')
  if (!grid || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
  const step = dayStep(e.key, showWeekends)
  if (step === undefined) return
  e.preventDefault()
  // The same keys outside the grid move the whole calendar a year.
  e.stopPropagation()
  const days = Array.from(grid.querySelectorAll<HTMLElement>('.nt-day-number'))
  const next = days[days.indexOf(e.target) + step]
  if (!next) return
  const previous = next.closest('.nt-month')?.querySelector<HTMLElement>('.nt-day-number[tabindex="0"]')
  if (previous) previous.tabIndex = -1
  next.tabIndex = 0
  next.focus()
}

/** Prefer square months and complete rows. Keep days readable when the year has to scroll. */
function fitYear(scroller: HTMLElement): void {
  const { clientWidth: width, clientHeight: height } = scroller
  const capacity = Math.floor(width / MONTH_MIN_WIDTH)
  const preferred = width >= 2.1 * height ? 6 : width >= 0.9 * height ? 4 : 3
  const across = [6, 4, 3, 2].find((count) => count <= capacity && count <= preferred) ?? 1
  // Scale all dates together. Per-tile container queries forced repeated layout on year changes.
  const size = Math.min(width / across, Math.max(168, (height * across) / 12))
  scroller.style.setProperty('--months-across', String(across))
  scroller.style.setProperty('--month-unit', `${String(size / 100)}px`)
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

/** A short window can scroll within the selected year. */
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
  let januaryTop = 0
  let marked = new Map<string, string[]>()

  const grid = Effect.sync((): HTMLElement | null =>
    calendar().view.type === YEAR_VIEW ? (el()?.querySelector<HTMLElement>('[data-year-scroll]') ?? null) : null,
  )

  const place = Effect.gen(function* () {
    const scroller = yield* grid
    if (!scroller) return
    prepareMonths(scroller)
    fitYear(scroller)
    const top = topOf(scroller, year)
    if (top === null) return
    januaryTop = top
    scroller.scrollTop = top + offset
    yield* report(new Date(year, 0, 1), new Date(year + 1, 0, 1))
    yield* drawDots
  })

  /** Writes the dots, and the color of this month's name. */
  const drawDots = Effect.sync(() => {
    const style = dots()
    if (!style) return
    const now = new Date()
    const thisMonth = `[data-year-scroll] [data-date="${monthKey(now.getFullYear(), now.getMonth())}"] .nt-month-title { color: var(--mc-year-current); }`
    // A style rule, so the dots do not depend on when FullCalendar draws a day again.
    const css = `${thisMonth}\n${dotsCss(marked)}`
    // Placing the same year after layout must not invalidate every day’s styles again.
    if (style.textContent !== css) style.textContent = css
  })

  const draw = Effect.gen(function* () {
    flushSync(() => {
      calendar().gotoDate(new Date(year, 0, 1))
    })
    yield* place
  })

  const follow = (e: Event): Effect.Effect<void> =>
    Effect.sync(() => {
      if (!isUserScroll() || !(e.target instanceof HTMLElement) || !('yearScroll' in e.target.dataset)) return
      offset = e.target.scrollTop - januaryTop
    })

  const listen = listenToScrolls(el, { scroll: follow })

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
        // FullCalendar already drew this year when the view opened. Only a different year needs a new range.
        if (calendar().getDate().getFullYear() === year) yield* place
        else yield* draw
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
