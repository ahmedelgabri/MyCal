import type { CalendarEvent } from '../shared/types'
import type { CalendarView } from './calendar-view'

interface Deps {
  view: CalendarView
  /** The event whose popover is open, if any. */
  selectedEvent: () => CalendarEvent | undefined
  remove: (event: CalendarEvent) => Promise<void>
}

/** Single-key shortcuts, as in Notion Calendar. Shortcuts with ⌘ live in the app menu instead. */
export function installShortcuts({ view, selectedEvent, remove }: Deps): void {
  const shortcuts = new Map<string, () => void>([
    ['t', (): void => view.today()],
    ['j', (): void => view.next()],
    ['k', (): void => view.prev()],
    ['ArrowRight', (): void => view.next()],
    ['ArrowLeft', (): void => view.prev()],
    ['d', (): void => view.changeView('timeGridDay')],
    ['w', (): void => view.changeView('timeGridWeek')],
    ['m', (): void => view.changeView('dayGridMonth')],
  ])
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable], dialog')) return
    const selected = selectedEvent()
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected?.editable === true) {
      e.preventDefault()
      void remove(selected)
      return
    }
    shortcuts.get(e.key)?.()
  })
}
