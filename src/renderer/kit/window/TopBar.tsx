import { Effect } from 'effect'
import { useState, type ComponentProps, type JSX, type KeyboardEvent } from 'react'

import type { ViewName } from '../../calendar-view'
import { isoWeek } from '../../dates'
import { run } from '../../dom-effects'
import { displayKey, resolveShortcuts, type ShortcutAction } from '../../shortcut-keys'
import { Button } from '../Button'
import { Glass, Plus, UpDown } from '../icons'
import type { MenuButton as MenuButtonType } from '../Menu'

type LoadedMenuButton = typeof MenuButtonType

let cachedMenuButton: LoadedMenuButton | null = null
const loadMenuButton = Effect.tryPromise(async () => import('../Menu')).pipe(
  Effect.map(({ MenuButton }) => {
    cachedMenuButton = MenuButton
    return MenuButton
  }),
)

/** Renders a plain button on first paint and loads `@base-ui/react/menu` only on pointer hover or open. */
function LazyMenuButton(props: Omit<ComponentProps<LoadedMenuButton>, 'defaultOpen'>): JSX.Element {
  const [loaded, setLoaded] = useState<{ Component: LoadedMenuButton; open: boolean } | null>(() =>
    cachedMenuButton ? { Component: cachedMenuButton, open: false } : null,
  )
  const load = (open: boolean): void => {
    if (loaded !== null) return
    if (cachedMenuButton !== null) {
      setLoaded({ Component: cachedMenuButton, open })
      return
    }
    run(
      loadMenuButton.pipe(
        Effect.tap((Component) =>
          Effect.sync(() => {
            setLoaded((prev) => ({ Component, open: open || (prev?.open ?? false) }))
          }),
        ),
      ),
    )
  }
  if (loaded !== null) {
    const { Component, open } = loaded
    return <Component {...props} defaultOpen={open} />
  }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      load(true)
    }
  }
  return (
    <button
      type="button"
      id={props.id}
      aria-label={props.label}
      aria-haspopup="menu"
      aria-expanded={false}
      className={props.className}
      onPointerEnter={() => load(false)}
      onClick={() => load(true)}
      onKeyDown={onKeyDown}
    >
      {props.children}
    </button>
  )
}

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
  /** A narrow window: a short month and no week number. */
  narrow?: boolean
  preview?: boolean
  onToday: () => void
  onPrevious: () => void
  onNext: () => void
  onView: (view: ViewName) => void
  onCommandMenu: () => void
  onNewEvent: () => void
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
  preview = false,
  ...on
}: TopBarProps): JSX.Element {
  const Heading = preview ? 'h2' : 'h1'
  const keys = resolveShortcuts(shortcuts)
  const hint = (label: string, action: ShortcutAction): string =>
    keys[action] === '' ? label : `${label} (${displayKey(keys[action])})`
  const nameOf = (view: ViewName, label: string): string => (view === 'timeGridDays' ? `${dayCount} days` : label)

  const active = VIEWS.find(({ view }) => view === shown?.type)
  const current = active ? nameOf(active.view, active.label) : ''
  return (
    <>
      {/* "November 2026", plus the ISO week in day and week views when week numbers are on. */}
      <Heading className="title" id="title">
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
      </Heading>
      <div className="controls">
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
          <button type="button" className="pill" id="today" title={hint('Today', 'today')} onClick={on.onToday}>
            Today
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
        <LazyMenuButton
          id="view"
          className="pill view-list"
          label={preview ? `View: ${current}` : 'View'}
          items={VIEWS.map(({ view, label }) => ({
            id: view,
            label: nameOf(view, label),
            checked: shown?.type === view,
          }))}
          onChoose={(id) => {
            on.onView(id as ViewName)
          }}
        >
          {current}
          <UpDown />
        </LazyMenuButton>
        <div className="toolbar-actions">
          <Button
            aria-label={preview ? 'Command menu ⌘K' : 'Command menu'}
            title={hint('Command menu', 'commandMenu')}
            onClick={on.onCommandMenu}
          >
            <Glass />
            {keys.commandMenu !== '' && <span>{displayKey(keys.commandMenu)}</span>}
          </Button>
          <Button look="primary" aria-label="New event" title="New event" onClick={on.onNewEvent}>
            <Plus />
            <span>Event</span>
          </Button>
        </div>
      </div>
    </>
  )
}
