import type { JSX } from 'react'

import type { ViewName } from '../../calendar-view'
import { isoWeek } from '../../dates'
import { displayKey, resolveShortcuts, type ShortcutAction } from '../../shortcut-keys'
import { UpDown } from '../icons'
import { MenuButton } from '../Menu'

export interface ShownDates {
  type: ViewName
  start: Date
  end: Date
  current: Date
}

export interface TopBarProps {
  /** The dates in view; null until the calendar has drawn. */
  shown: ShownDates | null
  showWeekNumbers: boolean
  /** The keys the user gave to actions, for the hints on the buttons. */
  shortcuts: Partial<Record<ShortcutAction, string>>
  /** How many days the "days" view shows. */
  dayCount: number
  /** A narrow window: a short month, no week, and no sidebar to toggle. */
  narrow?: boolean
  onToday: () => void
  onPrevious: () => void
  onNext: () => void
  onView: (view: ViewName) => void
  onToggleSidebar: () => void
}

const VIEWS: { view: ViewName; label: string }[] = [
  { view: 'timeGridDay', label: 'Day' },
  { view: 'timeGridDays', label: 'Days' },
  { view: 'timeGridWeek', label: 'Week' },
  { view: 'dayGridMonth', label: 'Month' },
  { view: 'multiMonthYear', label: 'Year' },
]

/** The line above the calendar: the month in view, and the buttons that move it and pick the view. */
export function TopBar({
  shown,
  showWeekNumbers,
  shortcuts,
  dayCount,
  narrow = false,
  ...on
}: TopBarProps): JSX.Element {
  const keys = resolveShortcuts(shortcuts)
  const hint = (label: string, action: ShortcutAction): string =>
    keys[action] === '' ? label : `${label} (${displayKey(keys[action])})`
  const nameOf = (view: ViewName, label: string): string => (view === 'timeGridDays' ? `${dayCount} days` : label)

  return (
    <>
      {/* "November 2026", plus the ISO week in day and week views when week numbers are on. */}
      <h1 className="title" id="title">
        {shown && (
          <>
            {shown.type === 'multiMonthYear' ? (
              <strong>{shown.current.getFullYear()}</strong>
            ) : (
              <>
                <strong>{shown.current.toLocaleDateString(undefined, { month: narrow ? 'short' : 'long' })}</strong>{' '}
                <span>{shown.current.getFullYear()}</span>
              </>
            )}
            {showWeekNumbers && !narrow && shown.type !== 'dayGridMonth' && shown.type !== 'multiMonthYear' && (
              // The middle of the range, so a Sunday-first week takes the ISO week most of its days are in.
              <span className="title-week">
                W<span className="title-week-word">eek </span>
                {isoWeek(new Date((shown.start.getTime() + shown.end.getTime()) / 2))}
              </span>
            )}
          </>
        )}
      </h1>
      <div className="controls">
        <button type="button" className="pill" id="today" title={hint('Today', 'today')} onClick={on.onToday}>
          Today
        </button>
        <div className="nav">
          <button
            type="button"
            className="icon"
            id="prev"
            title={hint('Previous', 'previous')}
            aria-label="Previous"
            onClick={on.onPrevious}
          >
            <svg viewBox="0 0 16 16">
              <path d="M10 3 5 8l5 5" />
            </svg>
          </button>
          <button
            type="button"
            className="icon"
            id="next"
            title={hint('Next', 'next')}
            aria-label="Next"
            onClick={on.onNext}
          >
            <svg viewBox="0 0 16 16">
              <path d="m6 3 5 5-5 5" />
            </svg>
          </button>
        </div>
        {/* One list at every width: a row of five buttons does not fit half a laptop's screen. */}
        <MenuButton
          id="view"
          className="pill view-list"
          label="View"
          items={VIEWS.map(({ view, label }) => ({
            id: view,
            label: nameOf(view, label),
            checked: shown?.type === view,
          }))}
          onChoose={(id) => {
            on.onView(id as ViewName)
          }}
        >
          {VIEWS.filter(({ view }) => view === shown?.type).map(({ view, label }) => nameOf(view, label))}
          <UpDown />
        </MenuButton>
      </div>
      {/* A narrow window hides the sidebar by itself, so there is nothing to toggle. */}
      {!narrow && (
        <button
          type="button"
          className="icon sidebar-toggle"
          id="sidebar-toggle"
          title={hint('Toggle sidebar', 'toggleSidebar')}
          aria-label="Toggle sidebar"
          onClick={on.onToggleSidebar}
        >
          <svg viewBox="0 0 16 16">
            <path d="M2.5 3.5h11v9h-11zM10 3.5v9" />
          </svg>
        </button>
      )}
    </>
  )
}
