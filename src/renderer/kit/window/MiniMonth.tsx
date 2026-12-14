import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import type { JSX } from 'react'

import { isoWeek, monthGrid, sameDay } from '../../dates'
import { addDays } from '../../panning'

const steps = new Map([
  ['ArrowLeft', -1],
  ['ArrowRight', 1],
  ['ArrowUp', -7],
  ['ArrowDown', 7],
])

/** A row's ISO week, from its Thursday, so Sunday-first rows get the week most of their days belong to. */
const weekNumber = (week: Date[]): number => isoWeek(week.find((d) => d.getDay() === 4) ?? week[0] ?? new Date())

const Chevron = ({ d }: { d: string }): JSX.Element => (
  <svg viewBox="0 0 16 16">
    <path d={d} />
  </svg>
)

/** A small month to jump from: today is marked, and so are the days the calendar shows. */
export function MiniMonth({
  month,
  highlighted,
  weekStart,
  showWeekNumbers,
  onMonth,
  onPick,
  keyboardGrid = false,
}: {
  /** Any day of the month to show. */
  month: Date
  /** The days in view in the calendar, from `start` up to but not `end`. */
  highlighted: { start: Date; end: Date } | null
  /** The first day of a week, 0 for Sunday as in Date.getDay(). */
  weekStart: number
  showWeekNumbers: boolean
  /** The arrows ask for another month. */
  onMonth: (month: Date) => void
  onPick: (date: Date) => void
  keyboardGrid?: boolean
}): JSX.Element {
  const today = new Date()
  const weeks = monthGrid(month, weekStart)
  const [cursor, setCursor] = useState<Date | null>(null)
  const focus = useRef<HTMLButtonElement>(null)
  const pending = useRef(false)
  const active =
    cursor && cursor.getFullYear() === month.getFullYear() && cursor.getMonth() === month.getMonth() ? cursor : month
  useLayoutEffect(() => {
    if (pending.current) focus.current?.focus()
    pending.current = false
  }, [cursor])
  const step = (by: number) => (): void => {
    onMonth(new Date(month.getFullYear(), month.getMonth() + by, 1))
  }
  return (
    <>
      <div className="mini-head">
        <span className="mini-title">
          <strong>{month.toLocaleDateString(undefined, { month: 'long' })}</strong> {month.getFullYear()}
        </span>
        <span className="mini-nav">
          <button type="button" className="icon small" aria-label="Previous month" onClick={step(-1)}>
            <Chevron d="M10 3 5 8l5 5" />
          </button>
          <button type="button" className="icon small" aria-label="Next month" onClick={step(1)}>
            <Chevron d="m6 3 5 5-5 5" />
          </button>
        </span>
      </div>
      <div className={`mini-grid${showWeekNumbers ? ' has-weeks' : ''}`}>
        {showWeekNumbers && <span className="mini-weekday" />}
        {(weeks[0] ?? []).map((d) => (
          <span className="mini-weekday" key={d.getDay()} data-weekday>
            {d.toLocaleDateString(undefined, { weekday: 'narrow' })}
          </span>
        ))}
        {weeks.map((week) => (
          <Fragment key={week[0]?.getTime()}>
            {showWeekNumbers && (
              <span className="mini-week" data-week-number>
                {weekNumber(week)}
              </span>
            )}
            {week.map((d) => {
              const inRange = highlighted !== null && d >= highlighted.start && d < highlighted.end
              const classes = [
                'mini-day',
                d.getMonth() !== month.getMonth() && 'is-outside',
                sameDay(d, today) && 'is-today',
                inRange && 'is-in-range',
              ].filter(Boolean)
              return (
                <button
                  type="button"
                  key={d.getTime()}
                  className={classes.join(' ')}
                  data-date={d.getTime()}
                  {...(keyboardGrid && {
                    ref: sameDay(d, active) ? focus : undefined,
                    tabIndex: sameDay(d, active) ? 0 : -1,
                    'aria-label': d.toLocaleDateString(undefined, { dateStyle: 'full' }),
                    'aria-current': sameDay(d, today) ? ('date' as const) : undefined,
                    onKeyDown: (e) => {
                      const delta = steps.get(e.key)
                      if (delta === undefined) return
                      e.preventDefault()
                      const next = addDays(d, delta)
                      if (next.getMonth() !== month.getMonth()) onMonth(next)
                      pending.current = true
                      setCursor(next)
                    },
                  })}
                  onClick={() => {
                    onPick(d)
                  }}
                >
                  {d.getDate()}
                </button>
              )
            })}
          </Fragment>
        ))}
      </div>
    </>
  )
}
