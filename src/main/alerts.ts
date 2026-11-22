import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'

import { Clock, Effect, Schedule, Scope } from 'effect'

import type { CalendarEvent, NotificationPrefs } from '../shared/types'
import type { Desktop } from './desktop'
import { StoreFailed } from './errors'
import { makeNotifier } from './notifier'
import type { TimeRange } from './providers/types'
import { reminderText, type Reminder } from './reminders'
import { errorMessage } from './settle'

/** The timers are also set again on this beat, as later alerts come within their reach. */
const REPLAN_MS = 60_000

const DEFAULT_PREFS: NotificationPrefs = { enabled: true, muted: [], use24Hour: true }
/** Long enough to click Join, short enough that the call is about to start. */
const CALL_MINUTES = 1

interface Deps {
  /** Where the choices are kept, so they also hold when MyCal starts at login without a window. */
  file: string
  desktop: Desktop
  /** The events MyCal holds for a range, from every calendar, without asking the accounts. */
  heldEvents: (range: TimeRange) => Promise<CalendarEvent[]>
  /** The event as its calendar has it right now; undefined if it is gone. */
  reread: (event: CalendarEvent) => Promise<CalendarEvent | undefined>
  /** The user clicked an alert: bring the window up and have it show the event. */
  onOpenEvent: () => void
}

export interface Alerts {
  setPrefs: (prefs: NotificationPrefs) => void
  /** The held events may have changed: set the alert timers again. */
  replan: () => void
  /** Shows a notification now, so the user can see whether macOS lets MyCal's through. */
  test: () => void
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

const writePrefs = (file: string, prefs: NotificationPrefs): Effect.Effect<void, StoreFailed> =>
  Effect.tryPromise({
    try: async () => fs.writeFile(file, JSON.stringify(prefs)),
    catch: (error) => new StoreFailed({ file, message: errorMessage(error) }),
  })

/** Shows a macOS notification at each alert time of the events MyCal holds, from every calendar. */
export function startAlerts({ file, desktop, heldEvents, reread, onOpenEvent }: Deps): Alerts {
  let prefs = readPrefs(file)
  let eventToShow: CalendarEvent | null = null

  const show = (reminder: Reminder): Effect.Effect<void> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: !prefs.use24Hour })
      const { title, body, meeting } = reminderText(reminder, now, (date) => time.format(date))
      // The link comes from the event, which other people can write.
      const join = meeting !== undefined && URL.canParse(meeting.url) && new URL(meeting.url).protocol === 'https:'
      desktop.notify({
        title,
        body,
        ...(join ? { action: `Join ${meeting.app?.name ?? 'meeting'}` } : {}),
        onClick: () => {
          eventToShow = reminder.event
          onOpenEvent()
        },
        onAction: () => {
          if (join) void desktop.open(meeting.url)
        },
      })
    })

  // The alert timers live as long as MyCal does.
  const notifier = Effect.runSync(
    makeNotifier({
      upcoming: (range) => Effect.tryPromise(async () => heldEvents(range)),
      reread: (event) => Effect.tryPromise(async () => reread(event)),
      enabled: (sourceId) => prefs.enabled && !prefs.muted.includes(sourceId),
      callMinutes: CALL_MINUTES,
      show,
    }).pipe(Scope.provide(Scope.makeUnsafe())),
  )
  // The held events could not be read; the timers set before stay, and the next plan tries again.
  const plan = Effect.ignoreCause(notifier.plan)
  const replan = (): void => {
    Effect.runFork(plan)
  }

  Effect.runFork(plan.pipe(Effect.repeat(Schedule.spaced(REPLAN_MS))))

  return {
    replan,
    setPrefs(next) {
      prefs = next
      replan()
      // The choices still hold until MyCal quits; the window sends them again at its next start.
      Effect.runFork(Effect.ignore(writePrefs(file, next)))
    },
    test() {
      desktop.notify({
        title: 'MyCal',
        body: 'Notifications work.',
        onClick: onOpenEvent,
        onAction: () => {
          // It has no button.
        },
      })
    },
    takeEventToShow() {
      const event = eventToShow
      eventToShow = null
      return event
    },
  }
}
