import { Clock, Effect, Fiber, Semaphore, type Scope } from 'effect'

import { startMs } from '../shared/event-time'
import type { CalendarEvent } from '../shared/types'
import type { TimeRange } from './providers/types'
import { remindersDue, stillDue, type Reminder } from './reminders'

/** Alerts can be set up to four weeks before an event, so that far ahead is where due alerts can come from. */
const LOOK_AHEAD_MS = 28 * 24 * 60 * 60 * 1000
/** Alerts this close get a timer. `plan` runs far more often than this, so no alert waits for a plan. */
const HORIZON_MS = 10 * 60_000
/** How long before an alert its event is read again, so the answer is there when the alert is due. */
const LEAD_MS = 20_000
/** An alert that came due while the Mac slept is shown at wake, if its event started this recently. */
const LATE_MS = 5 * 60_000
/** How long a late alert waits for the event to be read again. */
const LATE_GRACE_MS = 2000
const FORGET_AFTER_MS = 24 * 60 * 60 * 1000

interface Deps<E, F> {
  /** The events MyCal holds for a range, without asking the accounts. */
  upcoming: (range: TimeRange) => Effect.Effect<CalendarEvent[], E>
  /** The event as its calendar has it right now; undefined if it is gone. Fails when it cannot be reached. */
  reread: (event: CalendarEvent) => Effect.Effect<CalendarEvent | undefined, F>
  enabled: (sourceId: string) => boolean
  /** How many minutes before a call to alert, whatever alerts the event has; null for not at all. */
  callMinutes: number | null
  show: (reminder: Reminder) => Effect.Effect<void>
}

export interface Notifier<E> {
  /** Sets a timer for every alert due soon. Run it whenever the held events may have changed. */
  plan: Effect.Effect<void, E>
}

const keyOf = ({ event, minutes }: Reminder): string => [event.sourceId, event.id, event.start, minutes].join('|')

/**
 * Shows each alert at its exact time. Every alert due soon has its own timer, a fiber that sleeps until
 * then, and `plan` sets them again from the held events whenever those change. The event is read again
 * from its calendar shortly before the alert, so one that was moved, deleted or declined a moment ago
 * stays quiet. The alert never waits for that answer: when the time comes without one, it goes by what
 * MyCal holds. The timers end with the scope the notifier is made in.
 */
export const makeNotifier = Effect.fn('notifier.makeNotifier')(function* <E, F>({
  upcoming,
  reread,
  enabled,
  callMinutes,
  show,
}: Deps<E, F>): Effect.fn.Return<Notifier<E>, never, Scope.Scope> {
  const scope = yield* Effect.scope
  let plannedTo = yield* Clock.currentTimeMillis
  const waiting = new Map<string, { at: number; timer: Fiber.Fiber<void> }>()
  const shown = new Map<string, number>()

  const alertAt = Effect.fn('notifier.alertAt')(function* (reminder: Reminder, key: string): Effect.fn.Return<void> {
    const delay = reminder.at - (yield* Clock.currentTimeMillis)
    let answer: { event: CalendarEvent | undefined } | undefined
    // A child of the timer: it ends with it, as the alert no longer needs its answer.
    yield* reread(reminder.event).pipe(
      Effect.flatMap((event) =>
        Effect.sync(() => {
          answer = { event }
        }),
      ),
      // Not reachable: the held event decides.
      // oxlint-disable-next-line mycal/logged-ignore -- Offline is expected; the alert shows the held event.
      Effect.ignoreCause,
      Effect.delay(Math.max(delay - LEAD_MS, 0)),
      Effect.forkChild({ startImmediately: true }),
    )
    yield* Effect.sleep(delay > 0 ? delay : LATE_GRACE_MS)
    waiting.delete(key)
    shown.set(key, reminder.at)
    const now = yield* Clock.currentTimeMillis
    const event = answer ? answer.event : reminder.event
    // After hours of sleep a timer scheduled before sleep wakes up late: skip events that are already well under way.
    if (stillDue(reminder, event) && enabled(event.sourceId) && startMs(event) > now - LATE_MS)
      yield* show({ ...reminder, event })
  })

  const planOnce = Effect.gen(function* () {
    const from = plannedTo
    const now = yield* Clock.currentTimeMillis
    const events = yield* upcoming({ start: new Date(from), end: new Date(now + HORIZON_MS + LOOK_AHEAD_MS) })
    const due = remindersDue(
      events.filter((event) => enabled(event.sourceId)),
      from,
      now + HORIZON_MS,
      callMinutes,
    ).filter((reminder) => startMs(reminder.event) > now - LATE_MS)
    plannedTo = now

    const keys = new Set(due.map(keyOf))
    const dropped: Fiber.Fiber<void>[] = []
    for (const [key, { at, timer }] of waiting) {
      // Its event changed, went away or was muted. One whose time has come is already on its way out.
      if (!keys.has(key) && at > now) {
        waiting.delete(key)
        dropped.push(timer)
      }
    }
    yield* Fiber.interruptAll(dropped)
    for (const reminder of due) {
      const key = keyOf(reminder)
      if (!waiting.has(key) && !shown.has(key))
        waiting.set(key, {
          at: reminder.at,
          // Nothing waits for a timer, so a timer that dies says so in problems.log.
          timer: yield* Effect.forkIn(alertAt(reminder, key).pipe(Effect.withErrorReporting), scope, {
            startImmediately: true,
          }),
        })
    }
    for (const [key, at] of shown) {
      if (at < now - FORGET_AFTER_MS) shown.delete(key)
    }
  }).pipe(Effect.withSpan('notifier.planOnce'))

  // One plan at a time: an older plan that ends last would cancel the timers a newer one set.
  const lock = Semaphore.makeUnsafe(1)
  return { plan: lock.withPermit(planOnce) }
})
