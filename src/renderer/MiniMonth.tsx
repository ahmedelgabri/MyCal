import { signal } from '@preact/signals'
import { render, type JSX } from 'preact'

import { isoWeek, monthGrid, sameDay, startOfDay } from './dates'
import type { SettingsStore } from './settings'

export interface MiniMonth {
  /** Highlights the main view's range, if any, and follows it to its month. */
  show: (current: Date, visible: { start: Date; end: Date } | null) => void
}

/** A row's ISO week, from its Thursday, so Sunday-first rows get the week most of their days belong to. */
const weekNumber = (week: Date[]): number => isoWeek(week.find((d) => d.getDay() === 4) ?? week[0] ?? new Date())

const Chevron = ({ d }: { d: string }): JSX.Element => (
  <svg viewBox="0 0 16 16">
    <path d={d} />
  </svg>
)

/** The small month in the sidebar. Week start and week numbers follow Settings. */
export function createMiniMonth(el: HTMLElement, settings: SettingsStore, onPick: (date: Date) => void): MiniMonth {
  const shown = signal(new Date())
  const range = signal<{ start: Date; end: Date } | null>(null)

  function View(): JSX.Element {
    const { weekStart, showWeekNumbers } = settings.state.value
    const month = shown.value
    const today = new Date()
    const weeks = monthGrid(month, weekStart)
    const step = (by: number) => (): void => {
      shown.value = new Date(month.getFullYear(), month.getMonth() + by, 1)
    }
    return (
      <>
        <div class="mini-head">
          <span class="mini-title">
            <strong>{month.toLocaleDateString(undefined, { month: 'long' })}</strong> {month.getFullYear()}
          </span>
          <span class="mini-nav">
            <button type="button" class="icon small" aria-label="Previous month" onClick={step(-1)}>
              <Chevron d="M10 3 5 8l5 5" />
            </button>
            <button type="button" class="icon small" aria-label="Next month" onClick={step(1)}>
              <Chevron d="m6 3 5 5-5 5" />
            </button>
          </span>
        </div>
        <div class={`mini-grid${showWeekNumbers ? ' has-weeks' : ''}`}>
          {showWeekNumbers && <span class="mini-weekday" />}
          {(weeks[0] ?? []).map((d) => (
            <span class="mini-weekday" key={d.getDay()}>
              {d.toLocaleDateString(undefined, { weekday: 'narrow' })}
            </span>
          ))}
          {weeks.map((week) => (
            <>
              {showWeekNumbers && <span class="mini-week">{weekNumber(week)}</span>}
              {week.map((d) => {
                const inRange = range.value !== null && d >= range.value.start && d < range.value.end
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
                    class={classes.join(' ')}
                    data-date={d.getTime()}
                    onClick={() => {
                      onPick(d)
                    }}
                  >
                    {d.getDate()}
                  </button>
                )
              })}
            </>
          ))}
        </div>
      </>
    )
  }

  render(<View />, el)
  return {
    show(current, visible) {
      range.value = visible && { start: startOfDay(visible.start), end: visible.end }
      shown.value = current
    },
  }
}
