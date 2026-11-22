import { Effect } from 'effect'
import { clipboard, Notification, shell } from 'electron'

import { DesktopFailed } from '../shared/errors'
import { errorMessage } from './settle'

/** A notification as MyCal means it; macOS decides how it looks. */
export interface DesktopNotice {
  title: string
  body: string
  /** The label of its one button, if it has one. */
  action?: string
  onClick: () => void
  onAction: () => void
}

/** What MyCal does to the Mac outside its own window. End-to-end tests get a stand-in, see `recordingDesktop`. */
export interface Desktop {
  notify: (notice: DesktopNotice) => void
  copy: (text: string) => Effect.Effect<void, DesktopFailed>
  /** Opens a link in the default browser, or a settings pane. */
  open: (url: string) => Effect.Effect<void, DesktopFailed>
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
  }
}

/** What a test run would have done to the Mac. Tests read it from the main process as `globalThis.mycalE2E`. */
export interface DesktopRecord {
  notifications: DesktopNotice[]
  clipboard: string | null
  opened: string[]
}

/**
 * For end-to-end tests: no notification shows, the clipboard stays as it is and nothing opens. What
 * would have happened is kept, so a test can check it and click a notification.
 */
export function recordingDesktop(): Desktop {
  const record: DesktopRecord = { notifications: [], clipboard: null, opened: [] }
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
  }
}
