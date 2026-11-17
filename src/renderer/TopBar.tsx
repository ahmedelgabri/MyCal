import type { ReadonlySignal } from '@preact/signals'
import type { JSX } from 'preact'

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
  dates: ReadonlySignal<ShownDates | undefined>
  settings: SettingsStore
  onToday: () => void
  onPrevious: () => void
  onNext: () => void
  onView: (view: ViewName) => void
  onToggleSidebar: () => void
}

const VIEW_BUTTONS: { view: ViewName; label: string; shortcut: ShortcutAction }[] = [
  { view: 'timeGridDay', label: 'Day', shortcut: 'dayView' },
  { view: 'timeGridWeek', label: 'Week', shortcut: 'weekView' },
  { view: 'dayGridMonth', label: 'Month', shortcut: 'monthView' },
]

/** The title, navigation, view switch and sidebar button. Tooltips show each action's current shortcut. */
export function TopBar({ dates, settings, ...on }: TopBarProps): JSX.Element {
  const shown = dates.value
  const { showWeekNumbers, shortcuts } = settings.state.value
  const keys = resolveShortcuts(shortcuts)
  const hint = (label: string, action: ShortcutAction): string =>
    keys[action] === '' ? label : `${label} (${displayKey(keys[action])})`

  return (
    <>
      {/* "November 2026", plus the ISO week in day and week views when week numbers are on. */}
      <h1 class="title" id="title">
        {shown && (
          <>
            <strong>{shown.current.toLocaleDateString(undefined, { month: 'long' })}</strong>{' '}
            <span>{shown.current.getFullYear()}</span>
            {showWeekNumbers && shown.type !== 'dayGridMonth' && (
              // The middle of the range, so a Sunday-first week takes the ISO week most of its days are in.
              <span class="title-week">W{isoWeek(new Date((shown.start.getTime() + shown.end.getTime()) / 2))}</span>
            )}
          </>
        )}
      </h1>
      <div class="controls">
        <button type="button" class="pill" id="today" title={hint('Today', 'today')} onClick={on.onToday}>
          Today
        </button>
        <div class="nav">
          <button
            type="button"
            class="icon"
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
            class="icon"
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
        <div class="views" role="radiogroup" aria-label="View">
          {VIEW_BUTTONS.map(({ view, label, shortcut }) => (
            <button
              type="button"
              role="radio"
              key={view}
              data-view={view}
              aria-checked={shown?.type === view}
              title={hint(label, shortcut)}
              onClick={() => {
                on.onView(view)
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        class="icon sidebar-toggle"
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
