import { useSelector, type ReadonlyStore } from '@tanstack/react-store'
import type { JSX } from 'react'

import type { ViewName } from './calendar-view'
import { isoWeek } from './dates'
import type { SettingsStore } from './settings'
import { displayKey, resolveShortcuts, type ShortcutAction } from './shortcut-keys'

export interface ShownDates {
  type: ViewName
  start: Date
  end: Date
  current: Date
}

export interface TopBarProps {
  dates: Pick<ReadonlyStore<ShownDates | null>, 'get' | 'subscribe'>
  settings: SettingsStore
  onToday: () => void
  onPrevious: () => void
  onNext: () => void
  onView: (view: ViewName) => void
  onToggleSidebar: () => void
}

/** The N-day view has no key of its own in Settings: the number keys 2 to 7 show that many days. */
const VIEW_BUTTONS: { view: ViewName; label: string; shortcut?: ShortcutAction }[] = [
  { view: 'timeGridDay', label: 'Day', shortcut: 'dayView' },
  { view: 'timeGridDays', label: 'Days' },
  { view: 'timeGridWeek', label: 'Week', shortcut: 'weekView' },
  { view: 'dayGridMonth', label: 'Month', shortcut: 'monthView' },
  { view: 'multiMonthYear', label: 'Year', shortcut: 'yearView' },
]

/** The title, navigation, view switch and sidebar button. Tooltips show each action's current shortcut. */
export function TopBar({ dates, settings, ...on }: TopBarProps): JSX.Element {
  const shown = useSelector(dates)
  const { showWeekNumbers, shortcuts, dayCount } = useSelector(settings.state)
  const keys = resolveShortcuts(shortcuts)
  const hint = (label: string, action: ShortcutAction): string =>
    keys[action] === '' ? label : `${label} (${displayKey(keys[action])})`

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
                <strong>{shown.current.toLocaleDateString(undefined, { month: 'long' })}</strong>{' '}
                <span>{shown.current.getFullYear()}</span>
              </>
            )}
            {showWeekNumbers && shown.type !== 'dayGridMonth' && shown.type !== 'multiMonthYear' && (
              // The middle of the range, so a Sunday-first week takes the ISO week most of its days are in.
              <span className="title-week">
                W{isoWeek(new Date((shown.start.getTime() + shown.end.getTime()) / 2))}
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
        <div className="views" role="radiogroup" aria-label="View">
          {VIEW_BUTTONS.map(({ view, label, shortcut }) => (
            <button
              type="button"
              role="radio"
              key={view}
              data-view={view}
              aria-checked={shown?.type === view}
              title={shortcut ? hint(label, shortcut) : `${dayCount} days (2 to 7)`}
              onClick={() => {
                on.onView(view)
              }}
            >
              {view === 'timeGridDays' ? `${dayCount} days` : label}
            </button>
          ))}
        </div>
      </div>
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
    </>
  )
}
