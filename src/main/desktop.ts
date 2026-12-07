import { execFile } from 'node:child_process'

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

/** A day in the menu bar icon's menu, and its events. */
export interface MenuBarDay {
  /** Today, Tomorrow or the date; none when the menu lists only today. */
  heading?: string
  items: { event: CalendarEvent; label: string }[]
}

/** What the menu bar icon shows: the next event, and today's events in its menu. An empty title shows none. */
export interface MenuBarView {
  title: string
  /** The event the title is about. */
  next?: CalendarEvent
  /** The days that have events. */
  days: MenuBarDay[]
}

/** What MyCal does to the Mac outside its own window. End-to-end tests get a stand-in, see `recordingDesktop`. */
export interface Desktop {
  notify: (notice: DesktopNotice) => void
  copy: (text: string) => Effect.Effect<void, DesktopFailed>
  /** Opens a link in the default browser, or a settings pane. */
  open: (url: string) => Effect.Effect<void, DesktopFailed>
  /** Runs a shell script as an administrator; macOS asks for the user's password first. */
  runAsAdmin: (script: string) => Effect.Effect<void, DesktopFailed>
  /** Shows the next event by the menu bar icon; `open` runs when the user picks one in its menu. */
  showInMenuBar: (view: MenuBarView, open: (event: CalendarEvent) => void) => void
}

const failed = (error: unknown): DesktopFailed => new DesktopFailed({ message: errorMessage(error) })

/** Runs a program; fails with what it wrote to stderr, or `refused` when it is the user's cancel. */
const run = (program: string, args: string[]): Effect.Effect<void, DesktopFailed> =>
  Effect.callback<void, DesktopFailed>((resume) => {
    execFile(program, args, (error, _stdout, stderr) => {
      if (!error) {
        resume(Effect.void)
        return
      }
      // osascript answers a cancelled password prompt with AppleScript's error -128.
      const message = stderr.includes('(-128)') ? 'The password was cancelled.' : stderr.trim() || error.message
      resume(Effect.fail(new DesktopFailed({ message })))
    })
  })

/** A text as an AppleScript string. */
const appleScriptText = (text: string): string => `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`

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
    runAsAdmin: (script) =>
      run('osascript', ['-e', `do shell script ${appleScriptText(script)} with administrator privileges`]),
    showInMenuBar,
  }
}

/** What a test run would have copied. Tests read it from the main process as `globalThis.mycalE2E`. */
interface DesktopRecord {
  clipboard: string
}

/**
 * For end-to-end tests: no notification shows, nothing opens or runs as an administrator, and the menu
 * bar icon and the clipboard stay as they are. What would have been copied is kept, so a test can check it.
 */
export function recordingDesktop(): Desktop {
  const record: DesktopRecord = { clipboard: '' }
  Object.assign(globalThis, { mycalE2E: record })
  return {
    notify: () => {
      // No notification in a test run.
    },
    copy: (text) =>
      Effect.sync(() => {
        record.clipboard = text
      }),
    open: () => Effect.void,
    runAsAdmin: () => Effect.void,
    showInMenuBar: () => {
      // No menu bar icon in a test run.
    },
  }
}
