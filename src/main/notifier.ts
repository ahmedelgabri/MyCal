import type { CalendarEvent } from '../shared/types'
import type { TimeRange } from './providers/types'
import { remindersDue, stillDue, type Reminder } from './reminders'

/** Alerts can be set up to four weeks before an event, so that far ahead is where due alerts can come from. */
const LOOK_AHEAD_MS = 28 * 24 * 60 * 60 * 1000

interface Deps {
  /** The events MyCal holds for a range, without asking the accounts. */
  upcoming: (range: TimeRange) => Promise<CalendarEvent[]>
  /** The event as the account has it right now; undefined if it is gone. Throws when it cannot be reached. */
  reread: (event: CalendarEvent) => Promise<CalendarEvent | undefined>
  /** Whether alerts are on for a calendar. */
  enabled: (sourceId: string) => boolean
  show: (reminder: Reminder) => void
  now: () => number
}

export interface Notifier {
  /** Shows the alerts that became due since the last tick. */
  tick: () => Promise<void>
}

/**
 * Decides when to alert. MyCal keeps no timer per event: at each tick it looks at the events it holds
 * and takes the alerts whose time fell since the tick before. Each event is read again from its account
 * just before its alert, so one that was moved, deleted or declined a minute ago stays quiet.
 */
export function createNotifier({ upcoming, reread, enabled, show, now }: Deps): Notifier {
  let last = now()
  return {
    async tick() {
      const from = last
      const to = now()
      last = to
      const events = await upcoming({ start: new Date(from), end: new Date(to + LOOK_AHEAD_MS) })
      const due = remindersDue(
        events.filter((event) => enabled(event.sourceId)),
        from,
        to,
      )
      await Promise.all(
        due.map(async (reminder) => {
          // Without a connection the stored event is the best there is; a late alert beats none.
          const fresh = await reread(reminder.event).catch(() => reminder.event)
          if (stillDue(reminder, fresh)) show({ ...reminder, event: fresh })
        }),
      )
    },
  }
}
