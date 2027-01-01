import { useAtomValue } from '@effect/atom-react'
import type { Atom } from 'effect/reactivity'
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

import { dayStep, formatLongDate, formatMonth, formatWeekday } from '../dates'
import { useSecondaryDates, type SecondaryDates } from '../secondary-dates'
import type { Settings } from '../settings'
import { dotClass, dotsCss } from '../year-dots'
import { dateOf, dayOf, dayText, isWeekendDay, WEEK, weekOf, yearDays } from './days'
import type { GridHandle } from './grid'
import { minuteClock } from './HourAxis'
import { useSizes } from './use-scroller'

const MONTHS = Array.from({ length: 12 }, (_month, month) => month)
/** Every month has six weeks, so the dates of neighboring months are at the same height. */
const WEEKS = 6
const MONTH_SIZE = { width: 160, height: 168 }
const DUAL_MONTH_SIZE = { width: 290, height: 366 }

type Open = (view: 'dayGridMonth' | 'timeGridDay', date: Date) => void

const monthKey = (year: number, month: number): string => `${year}-${String(month + 1).padStart(2, '0')}`

/** Prefer square months and complete rows. Keep days readable when the year has to scroll. */
function fitYear(scroller: HTMLElement, dual: boolean): boolean {
  const { clientWidth: width, clientHeight: height } = scroller
  const minimum = dual ? DUAL_MONTH_SIZE : MONTH_SIZE
  const capacity = Math.floor(width / minimum.width)
  const preferred = width >= 2.1 * height ? 6 : width >= 0.9 * height ? 4 : 3
  const across = [6, 4, 3, 2].find((count) => count <= capacity && count <= preferred) ?? 1
  // Scale all dates together. Per-tile container queries forced repeated layout on year changes.
  const rows = MONTHS.length / across
  const size = Math.min(width / across, Math.max(minimum.height, height / rows))
  scroller.style.setProperty('--months-across', String(across))
  scroller.style.setProperty('--month-unit', `${size / 100}px`)
  scroller.style.setProperty('--month-min-height', `${minimum.height}px`)
  const overflows = rows * minimum.height > height
  if (!overflows && scroller.scrollTop !== 0) scroller.scrollTop = 0
  return overflows
}

/** Moves the focus from day to day with the arrow keys, also into the month before or after. */
function moveFocus(e: KeyboardEvent, weekends: boolean, onMove: (next: HTMLElement) => void): void {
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
  onMove(next)
}

function resetMonthFocus(month: Element): void {
  let first = true
  for (const day of month.querySelectorAll<HTMLElement>('.nt-day-number')) {
    day.tabIndex = first ? 0 : -1
    first = false
  }
}

/** Isolated subscriber so calendar visibility toggles update only the dot stylesheet, never the 12 months. */
function YearDots({
  dots,
  currentMonth,
}: {
  dots: Atom.Atom<Map<string, string[]>>
  currentMonth: string
}): JSX.Element {
  const dotRules = dotsCss(useAtomValue(dots))
  return (
    <style>
      {`[data-year-scroll] [data-date="${currentMonth}"] .nt-month-title { color: var(--mc-year-current); --mc-month-secondary: currentColor; }\n${dotRules}`}
    </style>
  )
}

/** A year at a glance: twelve months whose days show, as dots, on which calendars something is. */
export function YearGrid({
  ref,
  opens,
  settings,
  dots,
  report,
  onOpen,
}: {
  ref: Ref<GridHandle>
  opens: Date
  settings: Settings
  /** The colors of the events of each day. */
  dots: Atom.Atom<Map<string, string[]>>
  report: (from: number, to: number, current: Date) => void
  /** Opens a month, or a day in the day view. */
  onOpen: Open
}): JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const overflows = useRef(false)
  const movedFocus = useRef(false)
  const [year, setYear] = useState(opens.getFullYear())
  const today = dayOf(useAtomValue(minuteClock))
  const { weekStart, showWeekends } = settings
  const dual = settings.secondaryCalendar !== 'none'
  const secondary = useSecondaryDates(settings, new Date(year, 0, 1), 'year')

  const tell = (shown: number): void => {
    const { from, to } = yearDays(shown)
    report(from, to, dateOf(from))
  }

  /** A short window has no room for the whole year: the month of the date can be under the edge. */
  const reveal = (date: Date): void => {
    const el = scroller.current
    if (!el || !overflows.current) return
    el.scrollTop = 0
    const month = el.querySelector(`[data-date="${monthKey(date.getFullYear(), date.getMonth())}"]`)
    if (!month) return
    const { bottom, top } = el.getBoundingClientRect()
    const box = month.getBoundingClientRect()
    if (box.bottom > bottom) el.scrollTop = box.top - top
  }

  const goTo = (date: Date): void => {
    const shown = date.getFullYear()
    flushSync(() => {
      setYear(shown)
      tell(shown)
    })
    reveal(date)
  }

  const fit = (): void => {
    if (scroller.current) overflows.current = fitYear(scroller.current, dual)
  }
  useLayoutEffect(fit, [dual])
  useLayoutEffect(() => {
    tell(year)
    reveal(opens)
    // Once, when the view opens; after that the handle moves it.
  }, [])
  useLayoutEffect(() => {
    // Only reset DOM tabIndex when arrow-key navigation moved it away from the first day of a month.
    if (!movedFocus.current || !scroller.current) return
    movedFocus.current = false
    for (const month of scroller.current.querySelectorAll('.nt-month')) resetMonthFocus(month)
  }, [year])
  useSizes([scroller], fit)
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
      className={dual ? 'nt-year has-secondary' : 'nt-year'}
      ref={scroller}
      data-year-scroll=""
      onKeyDown={(e) => {
        moveFocus(e, showWeekends, () => {
          movedFocus.current = true
        })
      }}
    >
      {/* Rules and not styles on the days, so the dots arrive without drawing 365 days again. */}
      <YearDots dots={dots} currentMonth={monthKey(now.getFullYear(), now.getMonth())} />
      <div className="nt-months" role="list" aria-label={String(year)}>
        {MONTHS.map((month) => (
          <Month
            key={`${month}-${weekStart}-${showWeekends}`}
            year={year}
            month={month}
            weekStart={weekStart}
            weekends={showWeekends}
            secondary={secondary}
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
  secondary,
  today,
  onOpen,
}: {
  year: number
  month: number
  weekStart: number
  weekends: boolean
  secondary: SecondaryDates
  today: number | null
  onOpen: Open
}): JSX.Element {
  const first = new Date(year, month, 1)
  const start = weekOf(dayOf(first), weekStart)
  const title = formatMonth(first)
  const from = secondary(dayOf(first))
  const to = secondary(dayOf(new Date(year, month + 1, 0)))
  const range = from && to && from.month !== to.month ? `${from.month} – ${to.month}` : from?.month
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
        {range !== undefined && (
          <bdi className="secondary-date" title={range}>
            {range}
          </bdi>
        )}
      </a>
      <div className="nt-month-days" role="table" aria-labelledby={`month-${key}`}>
        <div role="row">
          {rows[0]?.map((day, col) => (
            <div className="dh-weekday" role="columnheader" key={col} aria-label={formatWeekday(dateOf(day), 'long')}>
              {formatWeekday(dateOf(day), 'narrow')}
            </div>
          ))}
        </div>
        {rows.map((days, rowIndex) => (
          <div role="row" key={rowIndex}>
            {days.map((day, colIndex) => {
              if (!isInMonth(day)) return <div role="cell" aria-disabled key={colIndex} />
              const date = dateOf(day)
              const text = dayText(day)
              const alternate = secondary(day)
              return (
                <div role="cell" key={colIndex} data-date={text} aria-current={day === today ? 'date' : undefined}>
                  <div className={`nt-day-top ${dotClass(text)}`}>
                    <a
                      className="nt-day-number"
                      role="link"
                      tabIndex={day === firstShown ? 0 : -1}
                      aria-label={`Go to ${formatLongDate(date)}${alternate ? `, ${alternate.full}` : ''}`}
                      {...asLink(() => {
                        onOpen('timeGridDay', date)
                      })}
                    >
                      {alternate ? (
                        <>
                          <span>{date.getDate()}</span>
                          <bdi className="secondary-date" title={alternate.full}>
                            {alternate.dayNumber}
                          </bdi>
                        </>
                      ) : (
                        date.getDate()
                      )}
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
