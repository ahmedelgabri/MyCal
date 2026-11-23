import { Effect } from 'effect'

import type { CalendarEvent } from '../shared/types'
import type { CalendarHandle } from './calendar-view'
import { listen, useScoped } from './dom-effects'
import { canDelete } from './editing'
import { DAY_COUNTS } from './panning'
import { EXTRA_KEYS, keyFromEvent, SHORTCUTS, type ShortcutAction } from './shortcut-keys'

export interface ShortcutDeps {
  /** The calendar, once it is drawn. */
  view: () => CalendarHandle
  showDays: (count: number) => void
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

/**
 * The page's shortcuts. Those shown in the app menu, such as Settings, are handled by the menu instead.
 * `deps` must stay the same object.
 */
export function useShortcuts(deps: ShortcutDeps): void {
  useScoped(() => listen(document, 'keydown', onKeyDown(deps)), [deps])
}

function onKeyDown({
  view,
  showDays,
  keys,
  selectedEvent,
  remove,
}: ShortcutDeps): (e: KeyboardEvent) => Effect.Effect<void> {
  const run: Partial<Record<ShortcutAction, () => boolean>> = {
    today: handled(() => view().today()),
    next: handled(() => view().next()),
    previous: handled(() => view().prev()),
    dayView: handled(() => view().changeView('timeGridDay')),
    weekView: handled(() => view().changeView('timeGridWeek')),
    monthView: handled(() => view().changeView('dayGridMonth')),
    yearView: handled(() => view().changeView('multiMonthYear')),
    deleteEvent: () => {
      const selected = selectedEvent()
      if (!selected || !canDelete(selected)) return false
      void remove(selected)
      return true
    },
  }

  return (e) =>
    Effect.sync(() => {
      // While a dialog is open no key is a shortcut, wherever the focus is: a dialog takes the focus a
      // moment after it shows. An event's popover is no dialog in this sense: Delete removes the event it shows.
      // One that is on its way out no longer counts: a key right after Escape is for the calendar.
      if (document.querySelector('[data-dialog]:not([aria-hidden])')) return
      // Typing in a field or an open list is not a shortcut either.
      if (
        e.target instanceof Element &&
        e.target.closest('input, textarea, select, [contenteditable], [role="listbox"], [role="menu"]')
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
        view().changeView('timeGridWeek')
        e.preventDefault()
      }
    })
}
