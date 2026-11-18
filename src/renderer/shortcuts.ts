import type { CalendarEvent } from '../shared/types'
import type { CalendarView } from './calendar-view'
import { DAY_COUNTS } from './panning'
import { EXTRA_KEYS, keyFromEvent, SHORTCUTS, type ShortcutAction } from './shortcut-keys'

interface Deps {
  view: CalendarView
  /** Shows the N-day view with this many days. */
  showDays: (count: number) => void
  /** The key for each action, from Settings. */
  keys: () => Record<ShortcutAction, string>
  /** The event whose popover is open, if any. */
  selectedEvent: () => CalendarEvent | undefined
  remove: (event: CalendarEvent) => Promise<void>
}

/** Wraps an action that always applies, so the key press is consumed. */
const handled =
  (action: () => void): (() => boolean) =>
  () => {
    action()
    return true
  }

/** The page's shortcuts. Those shown in the app menu, such as Settings, are handled by the menu instead. */
export function installShortcuts({ view, showDays, keys, selectedEvent, remove }: Deps): void {
  const run: Partial<Record<ShortcutAction, () => boolean>> = {
    today: handled(() => view.today()),
    next: handled(() => view.next()),
    previous: handled(() => view.prev()),
    dayView: handled(() => view.changeView('timeGridDay')),
    weekView: handled(() => view.changeView('timeGridWeek')),
    monthView: handled(() => view.changeView('dayGridMonth')),
    yearView: handled(() => view.changeView('multiMonthYear')),
    deleteEvent: () => {
      const selected = selectedEvent()
      if (selected?.editable !== true) return false
      void remove(selected)
      return true
    },
  }

  document.addEventListener('keydown', (e) => {
    // Typing in a field, an open dialog or an open list is not a shortcut. An event's popover is no dialog
    // in this sense: Delete removes the event it shows.
    if (
      e.target instanceof Element &&
      e.target.closest(
        'input, textarea, select, [contenteditable], [data-slot="dialog-content"], [role="listbox"], [role="menu"]',
      )
    )
      return
    const pressed = keyFromEvent(e)
    if (pressed === null) return
    const current = keys()
    const match = SHORTCUTS.find(
      ({ action, menuId }) => menuId === undefined && (current[action] === pressed || EXTRA_KEYS[action] === pressed),
    )
    if (match) {
      if (run[match.action]?.() === true) e.preventDefault()
      return
    }
    // A number shows that many days, unless Settings gave the key to something else.
    if (DAY_COUNTS.includes(Number(pressed))) {
      showDays(Number(pressed))
      e.preventDefault()
    } else if (pressed === '7') {
      view.changeView('timeGridWeek')
      e.preventDefault()
    }
  })
}
