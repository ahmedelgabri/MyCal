import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'

import { Notification, shell } from 'electron'

import type { CalendarEvent, NotificationPrefs } from '../shared/types'
import { createNotifier } from './notifier'
import type { TimeRange } from './providers/types'
import { reminderText, type Reminder } from './reminders'

/** How often the day ahead is fetched again, so events made elsewhere alert while MyCal has no window. */
const REFRESH_MS = 60_000
const DAY_MS = 24 * 60 * 60 * 1000

const DEFAULT_PREFS: NotificationPrefs = { enabled: true, muted: [], use24Hour: true }

interface Deps {
  /** Where the choices are kept, so they also hold when MyCal starts at login without a window. */
  file: string
  /** The events MyCal holds for a range, from every calendar, without asking the accounts. */
  heldEvents: (range: TimeRange) => Promise<CalendarEvent[]>
  /** The event as its calendar has it right now; undefined if it is gone. */
  reread: (event: CalendarEvent) => Promise<CalendarEvent | undefined>
  /** Reads a range the usual way, which fetches it again when it is stale. */
  refreshAhead: (range: TimeRange) => Promise<unknown>
  /** The user clicked an alert: bring the window up and have it show the event. */
  onOpenEvent: () => void
}

export interface Alerts {
  setPrefs: (prefs: NotificationPrefs) => void
  /** The held events may have changed: set the alert timers again. */
  replan: () => void
  /** The event of the alert the user clicked, once. */
  takeEventToShow: () => CalendarEvent | null
}

function readPrefs(file: string): NotificationPrefs {
  try {
    return { ...DEFAULT_PREFS, ...(JSON.parse(readFileSync(file, 'utf8')) as Partial<NotificationPrefs>) }
  } catch {
    return DEFAULT_PREFS
  }
}

/** Shows a macOS notification at each alert time of the events MyCal holds, from every calendar. */
export function startAlerts({ file, heldEvents, reread, refreshAhead, onOpenEvent }: Deps): Alerts {
  let prefs = readPrefs(file)
  let eventToShow: CalendarEvent | null = null
  // Electron drops a notification's listeners when nothing refers to it any more.
  const shown = new Set<Notification>()

  function show(reminder: Reminder): void {
    const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: !prefs.use24Hour })
    const { title, body, meeting } = reminderText(reminder, Date.now(), (date) => time.format(date))
    // The link comes from the event, which other people can write.
    const join = meeting !== undefined && URL.canParse(meeting.url) && new URL(meeting.url).protocol === 'https:'
    const notification = new Notification({
      title,
      body,
      actions: join ? [{ type: 'button', text: `Join ${meeting.app?.name ?? 'meeting'}` }] : [],
    })
    shown.add(notification)
    notification.on('click', () => {
      shown.delete(notification)
      eventToShow = reminder.event
      onOpenEvent()
    })
    notification.on('action', () => {
      shown.delete(notification)
      if (join) void shell.openExternal(meeting.url)
    })
    notification.on('close', () => {
      shown.delete(notification)
    })
    notification.show()
  }

  const notifier = createNotifier({
    upcoming: heldEvents,
    reread,
    enabled: (sourceId) => prefs.enabled && !prefs.muted.includes(sourceId),
    show,
  })
  const replan = (): void => {
    void notifier.plan()
  }

  const refresh = async (): Promise<void> => {
    const now = Date.now()
    await refreshAhead({ start: new Date(now), end: new Date(now + DAY_MS) })
    replan()
  }
  void refresh()
  setInterval(() => {
    void refresh()
  }, REFRESH_MS)

  return {
    replan,
    setPrefs(next) {
      prefs = next
      replan()
      void fs.writeFile(file, JSON.stringify(next)).catch(() => {
        // The choices still hold until MyCal quits; the window sends them again at its next start.
      })
    },
    takeEventToShow() {
      const event = eventToShow
      eventToShow = null
      return event
    },
  }
}
