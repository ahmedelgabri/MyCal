import fs from 'node:fs/promises'

import { Clock, Effect, FiberSet, Option, Schedule, type Scope } from 'effect'

import { StoreFailed } from '../shared/errors'
import { NotificationPrefsSchema, type CalendarEvent, type NotificationPrefs } from '../shared/types'
import type { Desktop } from './desktop'
import { readJson } from './json-file'
import { makeNotifier } from './notifier'
import type { TimeRange } from './providers/types'
import { reminderText, type Reminder } from './reminders'
import { reported } from './services'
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
  heldEvents: (range: TimeRange) => Effect.Effect<CalendarEvent[], unknown>
  /** The event as its calendar has it right now; undefined if it is gone. */
  reread: (event: CalendarEvent) => Effect.Effect<CalendarEvent | undefined, unknown>
  /** The user clicked an alert: bring the window up and have it show the event. */
  onOpenEvent: () => void
}

export interface Alerts {
  setPrefs: (prefs: NotificationPrefs) => Effect.Effect<void>
  /** The held events may have changed: set the alert timers again. A defect goes to problems.log. */
  replan: Effect.Effect<void>
  /** Shows a notification now, so the user can see whether macOS lets MyCal's through. */
  test: () => void
  /** The event of the alert the user clicked, once. */
  takeEventToShow: () => CalendarEvent | null
  /** Brings the window up and has it show the event, as a click on its alert does. */
  openEvent: (event: CalendarEvent) => void
}

/** The choices as saved; none, or ones MyCal cannot read, are the defaults. */
const readPrefs = (file: string): Effect.Effect<NotificationPrefs> =>
  readJson(file, NotificationPrefsSchema).pipe(
    Effect.map(Option.getOrElse(() => DEFAULT_PREFS)),
    Effect.orElseSucceed(() => DEFAULT_PREFS),
  )

const writePrefs = (file: string, prefs: NotificationPrefs): Effect.Effect<void, StoreFailed> =>
  Effect.tryPromise({
    try: async () => fs.writeFile(file, JSON.stringify(prefs)),
    catch: (error) => new StoreFailed({ file, message: errorMessage(error) }),
  })

/**
 * Shows a macOS notification at each alert time of the events MyCal holds, from every calendar. The
 * timers, and the plan made again on a beat, end with `Scope`.
 */
export const makeAlerts = ({
  file,
  desktop,
  heldEvents,
  reread,
  onOpenEvent,
}: Deps): Effect.Effect<Alerts, never, Scope.Scope> =>
  Effect.gen(function* () {
    let prefs = yield* readPrefs(file)
    // A click on a notification's button runs for as long as the alerts do.
    const clicked = yield* FiberSet.makeRuntime()
    let eventToShow: CalendarEvent | null = null
    const openEvent = (event: CalendarEvent): void => {
      eventToShow = event
      onOpenEvent()
    }

    const show = (reminder: Reminder): Effect.Effect<void> =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const time = new Intl.DateTimeFormat(undefined, {
          hour: 'numeric',
          minute: '2-digit',
          hour12: !prefs.use24Hour,
        })
        const { title, body, meeting } = reminderText(reminder, now, (date) => time.format(date))
        // The link comes from the event, which other people can write.
        const join = meeting !== undefined && URL.canParse(meeting.url) && new URL(meeting.url).protocol === 'https:'
        desktop.notify({
          title,
          body,
          ...(join ? { action: `Join ${meeting.app?.name ?? 'meeting'}` } : {}),
          onClick: () => {
            openEvent(reminder.event)
          },
          onAction: () => {
            if (join) clicked(reported(desktop.open(meeting.url)))
          },
        })
      })

    const notifier = yield* makeNotifier({
      upcoming: heldEvents,
      reread,
      enabled: (sourceId) => prefs.enabled && !prefs.muted.includes(sourceId),
      callMinutes: CALL_MINUTES,
      show,
    })
    // The held events could not be read; the timers set before stay, and the next plan tries again. A defect
    // was not expected, so it goes to problems.log.
    const plan = reported(notifier.plan, { defectsOnly: true })

    yield* Effect.forkScoped(plan.pipe(Effect.repeat(Schedule.spaced(REPLAN_MS))))

    return {
      openEvent,
      replan: plan,
      setPrefs: (next) =>
        Effect.gen(function* () {
          prefs = next
          yield* Effect.forkDetach(plan)
          // The choices still hold until MyCal quits; the window sends them again at its next start.
          yield* Effect.forkDetach(Effect.ignore(writePrefs(file, next)))
        }),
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
  })
