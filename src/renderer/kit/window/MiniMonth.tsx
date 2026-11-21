import { Fragment } from 'react'
import type { JSX } from 'react'

import { isoWeek, monthGrid, sameDay } from '../../dates'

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
}): JSX.Element {
  const today = new Date()
  const weeks = monthGrid(month, weekStart)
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
