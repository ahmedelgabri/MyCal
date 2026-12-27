import { useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import {
  memo,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type Ref,
} from 'react'
import { flushSync } from 'react-dom'

import { dayStep, formatWeekday } from '../dates'
import { observeSizes, useLayoutScoped } from '../dom-effects'
import type { Settings } from '../settings'
import { dotClass, dotsCss } from '../year-dots'
import { dateOf, dayOf, dayText, isWeekendDay, WEEK, weekOf } from './days'
import type { GridHandle } from './grid'
import { minuteClock } from './HourAxis'

const MONTHS = Array.from({ length: 12 }, (_month, month) => month)
/** Every month has six weeks, so the dates of neighboring months are at the same height. */
const WEEKS = 6
const MONTH_MIN_WIDTH = 160
const MONTH_MIN_HEIGHT = 168

type Open = (view: 'dayGridMonth' | 'timeGridDay', date: Date) => void

const monthKey = (year: number, month: number): string => `${year}-${String(month + 1).padStart(2, '0')}`

/** Prefer square months and complete rows. Keep days readable when the year has to scroll. */
function fitYear(scroller: HTMLElement): void {
  const { clientWidth: width, clientHeight: height } = scroller
  const capacity = Math.floor(width / MONTH_MIN_WIDTH)
  const preferred = width >= 2.1 * height ? 6 : width >= 0.9 * height ? 4 : 3
  const across = [6, 4, 3, 2].find((count) => count <= capacity && count <= preferred) ?? 1
  // Scale all dates together. Per-tile container queries forced repeated layout on year changes.
  const size = Math.min(width / across, Math.max(MONTH_MIN_HEIGHT, (height * across) / MONTHS.length))
  scroller.style.setProperty('--months-across', String(across))
  scroller.style.setProperty('--month-unit', `${size / 100}px`)
}

/** Moves the focus from day to day with the arrow keys, also into the month before or after. */
function moveFocus(e: KeyboardEvent, weekends: boolean): void {
  if (!(e.target instanceof HTMLElement) || !e.target.matches('.nt-day-number')) return
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
  const step = dayStep(e.key, weekends)
  if (step === undefined) return
  e.preventDefault()
  // The same keys outside the grid move the whole calendar a year.
  e.stopPropagation()
  const days = [...e.currentTarget.querySelectorAll<HTMLElement>('.nt-day-number')]
  const next = days[days.indexOf(e.target) + step]
  if (!next) return
  const previous = next.closest('.nt-month')?.querySelector<HTMLElement>('.nt-day-number[tabindex="0"]')
  if (previous) previous.tabIndex = -1
  next.tabIndex = 0
  next.focus()
}

/** A year at a glance: twelve months whose days show, as dots, on which calendars something is. */
export function YearGrid({
  ref,
  opens,
  settings: { weekStart, showWeekends },
  dots,
  report,
  onOpen,
}: {
  ref: Ref<GridHandle>
  opens: Date
  settings: Settings
  /** The colors of the events of each day. */
  dots: Map<string, string[]>
  report: (from: number, to: number, current: Date) => void
  /** Opens a month, or a day in the day view. */
  onOpen: Open
}): JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const [year, setYear] = useState(opens.getFullYear())
  const today = dayOf(useAtomValue(minuteClock))

  const goTo = (date: Date): void => {
    const shown = date.getFullYear()
    flushSync(() => {
      setYear(shown)
    })
    tell(shown)
    reveal(date)
  }

  const tell = (shown: number): void => {
    const first = new Date(shown, 0, 1)
    report(dayOf(first), dayOf(new Date(shown + 1, 0, 1)), first)
  }

  /** A short window has no room for the whole year: the month of the date can be under the edge. */
  const reveal = (date: Date): void => {
    if (!scroller.current) return
    scroller.current.scrollTop = 0
    const month = scroller.current.querySelector(`[data-date="${monthKey(date.getFullYear(), date.getMonth())}"]`)
    if (!month) return
    const { bottom, top } = scroller.current.getBoundingClientRect()
    const box = month.getBoundingClientRect()
    if (box.bottom > bottom) scroller.current.scrollTop = box.top - top
  }

  useLayoutEffect(() => {
    if (scroller.current) fitYear(scroller.current)
    tell(year)
    reveal(opens)
    // Once, when the view opens; after that the handle moves it.
  }, [])
  useLayoutScoped(
    () =>
      observeSizes(
        [scroller.current].filter((el) => el !== null),
        Effect.sync(() => {
          if (scroller.current) fitYear(scroller.current)
        }),
      ),
    [],
  )
  useImperativeHandle(ref, () => ({
    goTo,
    step: (direction) => goTo(new Date(year + direction, 0, 1)),
    shown: () => new Date(year, 0, 1),
    hit: () => null,
    scroller: () => null,
  }))

  const now = dateOf(today)
  return (
    <div
      className="nt-year"
      ref={scroller}
      data-year-scroll=""
      onKeyDown={(e) => {
        moveFocus(e, showWeekends)
      }}
    >
      {/* Rules and not styles on the days, so the dots arrive without drawing 365 days again. */}
      <style>
        {`[data-year-scroll] [data-date="${monthKey(now.getFullYear(), now.getMonth())}"] .nt-month-title { color: var(--mc-year-current); }\n${dotsCss(dots)}`}
      </style>
      <div className="nt-months" role="list" aria-label={String(year)}>
        {MONTHS.map((month) => (
          <Month
            // A new year is new months: the day that takes the focus is set by hand, see `moveFocus`.
            key={`${year}-${month}-${weekStart}-${showWeekends}`}
            year={year}
            month={month}
            weekStart={weekStart}
            weekends={showWeekends}
            today={now.getFullYear() === year && now.getMonth() === month ? today : null}
            onOpen={onOpen}
          />
        ))}
      </div>
    </div>
  )
}

const Month = memo(function Month({
  year,
  month,
  weekStart,
  weekends,
  today,
  onOpen,
}: {
  year: number
  month: number
  weekStart: number
  weekends: boolean
  today: number | null
  onOpen: Open
}): JSX.Element {
  const first = new Date(year, month, 1)
  const start = weekOf(dayOf(first), weekStart)
  const title = first.toLocaleDateString(undefined, { month: 'long' })
  const key = monthKey(year, month)
  const rows = Array.from({ length: WEEKS }, (_week, week) =>
    Array.from({ length: WEEK }, (_day, i) => start + week * WEEK + i).filter((day) => weekends || !isWeekendDay(day)),
  )
  const isInMonth = (day: number): boolean => dateOf(day).getMonth() === month
  const firstShown = rows.flat().find(isInMonth)
  return (
    <div className="nt-month" role="listitem" data-date={key}>
      <a
        className="nt-month-title"
        id={`month-${key}`}
        role="link"
        tabIndex={0}
        {...asLink(() => {
          onOpen('dayGridMonth', first)
        })}
      >
        {title}
      </a>
      <div className="nt-month-days" role="table" aria-labelledby={`month-${key}`}>
        <div role="row">
          {rows[0]?.map((day) => (
            <div
              className="dh-weekday"
              role="columnheader"
              key={day}
              aria-label={dateOf(day).toLocaleDateString(undefined, { weekday: 'long' })}
            >
              {formatWeekday(dateOf(day), 'narrow')}
            </div>
          ))}
        </div>
        {rows.map((days) => (
          <div role="row" key={days[0]}>
            {days.map((day) => {
              if (!isInMonth(day)) return <div role="cell" aria-disabled key={day} />
              const date = dateOf(day)
              return (
                <div role="cell" key={day} data-date={dayText(day)} aria-current={day === today ? 'date' : undefined}>
                  <div className={`nt-day-top ${dotClass(dayText(day))}`}>
                    <a
                      className="nt-day-number"
                      role="link"
                      tabIndex={day === firstShown ? 0 : -1}
                      aria-label={`Go to ${date.toLocaleDateString(undefined, { dateStyle: 'long' })}`}
                      {...asLink(() => {
                        onOpen('timeGridDay', date)
                      })}
                    >
                      {date.getDate()}
                    </a>
                  </div>
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
})

/** A link inside the app: a click or Enter goes there. */
const asLink = (go: () => void): { onClick: () => void; onKeyDown: (e: KeyboardEvent) => void } => ({
  onClick: go,
  onKeyDown: (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    e.stopPropagation()
    go()
  },
})
