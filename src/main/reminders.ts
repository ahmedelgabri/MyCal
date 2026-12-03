import { startMs } from '../shared/event-time'
import { meetingLink, type MeetingLink } from '../shared/meeting'
import type { CalendarEvent } from '../shared/types'

/** One alert that is due: an event and how long before its start. */
export interface Reminder {
  event: CalendarEvent
  /** When the alert is due, as a timestamp. */
  at: number
  minutes: number
}

/** Events MyCal never alerts for, whatever alerts they carry. */
const isSilent = (event: CalendarEvent): boolean =>
  event.response === 'declined' ||
  // A block stands for an event that alerts by itself.
  event.blockOf !== undefined ||
  event.workingLocation !== undefined ||
  // Not at the account yet; its alerts come once it is.
  event.pending === true

/**
 * The alert times of an event, in minutes before its start. With `callMinutes`, an event with a meeting
 * link also alerts that long before, so the user can join on time whatever alerts the event carries.
 */
function alertMinutes(event: CalendarEvent, callMinutes: number | null): number[] {
  const own = event.reminders ?? []
  const isCall = callMinutes !== null && !event.allDay && meetingLink(event) !== undefined
  return isCall && !own.includes(callMinutes) ? [...own, callMinutes] : own
}

/** The alerts whose time is after `from`, up to and including `to`, earliest first. */
export function remindersDue(
  events: CalendarEvent[],
  from: number,
  to: number,
  callMinutes: number | null = null,
): Reminder[] {
  return events
    .filter((event) => !isSilent(event))
    .flatMap((event) =>
      alertMinutes(event, callMinutes).map((minutes) => ({ event, minutes, at: startMs(event) - minutes * 60_000 })),
    )
    .filter((reminder) => reminder.at > from && reminder.at <= to)
    .toSorted((a, b) => a.at - b.at)
}

/**
 * True when an event read again just before its alert is still the event the alert was for. An event
 * that was deleted, declined or moved in the meantime gets no alert at the old time.
 */
export function stillDue(reminder: Reminder, fresh?: CalendarEvent): fresh is CalendarEvent {
  return fresh !== undefined && !isSilent(fresh) && startMs(fresh) === startMs(reminder.event)
}

/** What the alert says: when the event starts, and where. */
export function reminderText(
  reminder: Reminder,
  now: number,
  formatTime: (date: Date) => string,
): { title: string; body: string; meeting: MeetingLink | undefined } {
  const { event } = reminder
  const start = startMs(event)
  const minutesLeft = Math.round((start - now) / 60_000)
  const when = (): string => {
    if (event.allDay) return 'All day'
    if (minutesLeft <= 0) return 'Starts now'
    const time = formatTime(new Date(start))
    if (minutesLeft >= 60) return `Starts at ${time}`
    return `In ${minutesLeft} ${minutesLeft === 1 ? 'minute' : 'minutes'}, at ${time}`
  }
  const meeting = meetingLink(event)
  // A meeting link as the place says nothing; the Join button covers it.
  const place =
    event.location !== undefined && event.location !== '' && !URL.canParse(event.location) ? event.location : ''
  return { title: event.title, body: [when(), place].filter(Boolean).join(' · '), meeting }
}
