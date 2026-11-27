import { Effect } from 'effect'
import { clipboard, Notification, shell } from 'electron'

import { DesktopFailed } from '../shared/errors'
import type { CalendarEvent } from '../shared/types'
import { showInMenuBar } from './brand'
import { errorMessage } from './settle'

/** A notification as MyCal means it; macOS decides how it looks. */
interface DesktopNotice {
  title: string
  body: string
  /** The label of its one button, if it has one. */
  action?: string
  onClick: () => void
  onAction: () => void
}

/** What the menu bar icon shows: the next event, and today's events in its menu. An empty title shows none. */
export interface MenuBarView {
  title: string
  /** The event the title is about. */
  next?: CalendarEvent
  items: { event: CalendarEvent; label: string }[]
}

/** What MyCal does to the Mac outside its own window. End-to-end tests get a stand-in, see `recordingDesktop`. */
export interface Desktop {
  notify: (notice: DesktopNotice) => void
  copy: (text: string) => Effect.Effect<void, DesktopFailed>
  /** Opens a link in the default browser, or a settings pane. */
  open: (url: string) => Effect.Effect<void, DesktopFailed>
  /** Shows the next event by the menu bar icon; `open` runs when the user picks one in its menu. */
  showInMenuBar: (view: MenuBarView, open: (event: CalendarEvent) => void) => void
}

const failed = (error: unknown): DesktopFailed => new DesktopFailed({ message: errorMessage(error) })

/** Opens a link in the default browser, or a settings pane. */
export const openExternal = (url: string): Effect.Effect<void, DesktopFailed> =>
  Effect.tryPromise({ try: async () => shell.openExternal(url), catch: failed })

export function realDesktop(): Desktop {
  // Electron drops a notification's listeners when nothing refers to it any more.
  const shown = new Set<Notification>()
  return {
    notify({ title, body, action, onClick, onAction }) {
      const notification = new Notification({
        title,
        body,
        actions: action === undefined ? [] : [{ type: 'button', text: action }],
      })
      shown.add(notification)
      const gone = (): void => {
        shown.delete(notification)
      }
      notification.on('click', () => {
        gone()
        onClick()
      })
      notification.on('action', () => {
        gone()
        onAction()
      })
      notification.on('close', gone)
      notification.show()
    },
    copy: (text) => Effect.tryPromise({ try: async () => clipboard.writeText(text), catch: failed }),
    open: openExternal,
    showInMenuBar,
  }
}

/** What a test run would have done to the Mac. Tests read it from the main process as `globalThis.mycalE2E`. */
interface DesktopRecord {
  notifications: DesktopNotice[]
  clipboard: string | null
  opened: string[]
  menuBar: MenuBarView
  /** Picks an event in the menu bar icon's menu, as a click would. */
  pickInMenuBar: (index: number) => void
}

/**
 * For end-to-end tests: no notification shows, the clipboard stays as it is and nothing opens. What
 * would have happened is kept, so a test can check it and click a notification.
 */
export function recordingDesktop(): Desktop {
  const record: DesktopRecord = {
    notifications: [],
    clipboard: null,
    opened: [],
    menuBar: { title: '', items: [] },
    pickInMenuBar: () => {
      // Set with the first view.
    },
  }
  Object.assign(globalThis, { mycalE2E: record })
  return {
    notify: (notice) => {
      record.notifications.push(notice)
    },
    copy: (text) =>
      Effect.sync(() => {
        record.clipboard = text
      }),
    open: (url) =>
      Effect.sync(() => {
        record.opened.push(url)
      }),
    showInMenuBar: (view, open) => {
      record.menuBar = view
      record.pickInMenuBar = (index): void => {
        const item = view.items[index]
        if (item) open(item.event)
      }
    },
  }
}
