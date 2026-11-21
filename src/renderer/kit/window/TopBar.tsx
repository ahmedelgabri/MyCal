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
  /** A window too narrow for the whole bar: a short month, no week, and one list for the view and Today. */
  narrow?: boolean
  onToday: () => void
  onPrevious: () => void
  onNext: () => void
  onView: (view: ViewName) => void
  onToggleSidebar: () => void
}

/** The N-day view has no key of its own in Settings: the number keys 2 to 6 show that many days. */
const VIEW_BUTTONS: { view: ViewName; label: string; shortcut?: ShortcutAction }[] = [
  { view: 'timeGridDay', label: 'Day', shortcut: 'dayView' },
  { view: 'timeGridDays', label: 'Days' },
  { view: 'timeGridWeek', label: 'Week', shortcut: 'weekView' },
  { view: 'dayGridMonth', label: 'Month', shortcut: 'monthView' },
  { view: 'multiMonthYear', label: 'Year', shortcut: 'yearView' },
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
        {!narrow && (
          <button type="button" className="pill" id="today" title={hint('Today', 'today')} onClick={on.onToday}>
            Today
          </button>
        )}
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
        {narrow ? (
          <MenuButton
            className="pill view-list"
            label="View"
            items={[
              ...VIEW_BUTTONS.map(({ view, label }) => ({
                id: view,
                label: nameOf(view, label),
                checked: shown?.type === view,
              })),
              { separator: true as const },
              { id: 'today', label: 'Today' },
            ]}
            onChoose={(id) => {
              if (id === 'today') on.onToday()
              else on.onView(id as ViewName)
            }}
          >
            {VIEW_BUTTONS.filter(({ view }) => view === shown?.type).map(({ view, label }) => nameOf(view, label))}
            <UpDown />
          </MenuButton>
        ) : (
          <div className="views" role="radiogroup" aria-label="View">
            {VIEW_BUTTONS.map(({ view, label, shortcut }) => (
              <button
                type="button"
                role="radio"
                key={view}
                data-view={view}
                aria-checked={shown?.type === view}
                title={shortcut ? hint(label, shortcut) : `${dayCount} days (2 to 6)`}
                onClick={() => {
                  on.onView(view)
                }}
              >
                {nameOf(view, label)}
              </button>
            ))}
          </div>
        )}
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
