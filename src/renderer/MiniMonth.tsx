import { createStore, useSelector, type Store } from '@tanstack/react-store'
import { Fragment, type JSX } from 'react'

import { isoWeek, monthGrid, sameDay, startOfDay } from './dates'
import type { SettingsStore } from './settings'

/** What the mini month shows: its month, and the main view's range to highlight, if any. */
export interface MiniMonthState {
  shown: Store<Date>
  range: Store<{ start: Date; end: Date } | null>
  /** Highlights the main view's range, if any, and follows it to its month. */
  show: (current: Date, visible: { start: Date; end: Date } | null) => void
}

export function createMiniMonthState(): MiniMonthState {
  const shown = createStore(new Date())
  const range = createStore<{ start: Date; end: Date } | null>(null)
  return {
    shown,
    range,
    show(current, visible) {
      range.setState(() => visible && { start: startOfDay(visible.start), end: visible.end })
      shown.setState(() => current)
    },
  }
}

/** A row's ISO week, from its Thursday, so Sunday-first rows get the week most of their days belong to. */
const weekNumber = (week: Date[]): number => isoWeek(week.find((d) => d.getDay() === 4) ?? week[0] ?? new Date())

const Chevron = ({ d }: { d: string }): JSX.Element => (
  <svg viewBox="0 0 16 16">
    <path d={d} />
  </svg>
)

/** The small month in the sidebar. Week start and week numbers follow Settings. */
export function MiniMonth({
  state: { shown, range },
  settings,
  onPick,
}: {
  state: MiniMonthState
  settings: SettingsStore
  onPick: (date: Date) => void
}): JSX.Element {
  const { weekStart, showWeekNumbers } = useSelector(settings.state)
  const month = useSelector(shown)
  const highlighted = useSelector(range)
  const today = new Date()
  const weeks = monthGrid(month, weekStart)
  const step = (by: number) => (): void => {
    shown.setState(() => new Date(month.getFullYear(), month.getMonth() + by, 1))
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
          <span className="mini-weekday" key={d.getDay()}>
            {d.toLocaleDateString(undefined, { weekday: 'narrow' })}
          </span>
        ))}
        {weeks.map((week) => (
          <Fragment key={week[0]?.getTime()}>
            {showWeekNumbers && <span className="mini-week">{weekNumber(week)}</span>}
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
