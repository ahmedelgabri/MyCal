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

interface Deps {
  /** The events MyCal holds for a range, without asking the accounts. */
  upcoming: (range: TimeRange) => Promise<CalendarEvent[]>
  /** The event as its calendar has it right now; undefined if it is gone. Fails when it cannot be reached. */
  reread: (event: CalendarEvent) => Promise<CalendarEvent | undefined>
  enabled: (sourceId: string) => boolean
  /** How many minutes before a call to alert, whatever alerts the event has; null for not at all. */
  callMinutes: number | null
  show: (reminder: Reminder) => void
}

export interface Notifier {
  /** Sets a timer for every alert due soon. Call it whenever the held events may have changed. */
  plan: () => Promise<void>
}

const keyOf = ({ event, minutes }: Reminder): string => [event.sourceId, event.id, event.start, minutes].join('|')

/**
 * Shows each alert at its exact time. Every alert due soon has its own timer, and `plan` sets them again
 * from the held events whenever those change. The event is read again from its calendar shortly before
 * the alert, so one that was moved, deleted or declined a moment ago stays quiet. The alert never waits
 * for that answer: when the time comes without one, it goes by what MyCal holds.
 */
export function createNotifier({ upcoming, reread, enabled, callMinutes, show }: Deps): Notifier {
  let plannedTo = Date.now()
  const waiting = new Map<string, { at: number; cancel: () => void }>()
  const shown = new Map<string, number>()

  function schedule(reminder: Reminder): void {
    const key = keyOf(reminder)
    const delay = reminder.at - Date.now()
    let answer: { event: CalendarEvent | undefined } | undefined
    const readAgain = async (): Promise<void> => {
      try {
        answer = { event: await reread(reminder.event) }
      } catch {
        // Not reachable: the held event decides.
      }
    }
    const ask = setTimeout(
      () => {
        void readAgain()
      },
      Math.max(delay - LEAD_MS, 0),
    )
    const fire = setTimeout(
      () => {
        waiting.delete(key)
        shown.set(key, reminder.at)
        const event = answer ? answer.event : reminder.event
        if (stillDue(reminder, event)) show({ ...reminder, event })
      },
      delay > 0 ? delay : LATE_GRACE_MS,
    )
    waiting.set(key, {
      at: reminder.at,
      cancel: () => {
        clearTimeout(ask)
        clearTimeout(fire)
      },
    })
  }

  async function planOnce(): Promise<void> {
    const from = plannedTo
    const now = Date.now()
    const events = await upcoming({ start: new Date(from), end: new Date(now + HORIZON_MS + LOOK_AHEAD_MS) })
    const due = remindersDue(
      events.filter((event) => enabled(event.sourceId)),
      from,
      now + HORIZON_MS,
      callMinutes,
    ).filter((reminder) => startMs(reminder.event) > now - LATE_MS)
    plannedTo = now

    const keys = new Set(due.map((reminder) => keyOf(reminder)))
    for (const [key, timer] of waiting) {
      // Its event changed, went away or was muted. One whose time has come is already on its way out.
      if (!keys.has(key) && timer.at > now) {
        timer.cancel()
        waiting.delete(key)
      }
    }
    for (const reminder of due) {
      const key = keyOf(reminder)
      if (!waiting.has(key) && !shown.has(key)) schedule(reminder)
    }
    for (const [key, at] of shown) {
      if (at < now - FORGET_AFTER_MS) shown.delete(key)
    }
  }

  // One plan at a time: an older plan that ends last would cancel the timers a newer one set.
  let planning: Promise<unknown> = Promise.resolve()

  return {
    async plan() {
      const next = planning.then(planOnce, planOnce)
      planning = next.catch(() => null)
      return next
    },
  }
}
