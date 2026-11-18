import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'

import { Notification, shell } from 'electron'

import { startMs } from '../shared/event-time'
import type { CalendarEvent, NotificationPrefs } from '../shared/types'
import { createNotifier } from './notifier'
import type { TimeRange } from './providers/types'
import { reminderText, type Reminder } from './reminders'

const TICK_MS = 30_000
/** How often the day ahead is fetched again, so events made elsewhere alert while MyCal has no window. */
const REFRESH_MS = 5 * 60_000
const DAY_MS = 24 * 60 * 60 * 1000

const DEFAULT_PREFS: NotificationPrefs = { enabled: true, muted: [], use24Hour: true }

interface Deps {
  /** Where the choices are kept, so they also hold when MyCal starts at login without a window. */
  file: string
  storedEvents: (range: TimeRange) => Promise<CalendarEvent[]>
  refreshEvents: (sourceId: string, range: TimeRange) => Promise<CalendarEvent[]>
  /** Reads a range the usual way, which fetches it again when it is stale. */
  refreshAhead: (range: TimeRange) => Promise<unknown>
  /** The user clicked an alert: bring the window up and have it show the event. */
  onOpenEvent: () => void
}

export interface Alerts {
  setPrefs: (prefs: NotificationPrefs) => void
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

/**
 * Shows macOS notifications for events on account calendars. Calendars on this Mac are left out:
 * macOS shows their alerts itself, and MyCal would show each a second time.
 */
export function startAlerts({ file, storedEvents, refreshEvents, refreshAhead, onOpenEvent }: Deps): Alerts {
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
    upcoming: storedEvents,
    async reread(event) {
      const start = startMs(event)
      const fresh = await refreshEvents(event.sourceId, { start: new Date(start), end: new Date(start + 60_000) })
      return fresh.find((candidate) => candidate.id === event.id)
    },
    enabled: (sourceId) => prefs.enabled && !prefs.muted.includes(sourceId),
    show,
    now: () => Date.now(),
  })

  const refresh = (): void => {
    const now = Date.now()
    void refreshAhead({ start: new Date(now), end: new Date(now + DAY_MS) })
  }
  refresh()
  setInterval(refresh, REFRESH_MS)
  setInterval(() => {
    void notifier.tick()
  }, TICK_MS)

  return {
    setPrefs(next) {
      prefs = next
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
