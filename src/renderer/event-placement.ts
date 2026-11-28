import type { CalendarEvent } from '../shared/types'
import { daySpan, daysTouched } from './dates'

/** Where an event sits in the grid and how it looks, before FullCalendar sees it. */
export interface EventPlacement {
  start: string
  end: string
  allDay: boolean
  /** A timed event drawn in the all-day row: it moves by whole days and cannot be resized there. */
  spansDays: boolean
  classNames: string[]
  /** Working locations go first in the all-day row. */
  order: number
}

/** True for a meeting with one other person who said no: there is no one left to meet. */
export function onlyGuestDeclined(event: CalendarEvent): boolean {
  const others = (event.guests ?? []).filter((guest) => guest.self !== true)
  return others.length === 1 && others[0]?.response === 'declined'
}

export function placeEvent(event: CalendarEvent): EventPlacement {
  const start = new Date(event.start)
  const end = new Date(event.end)
  // Like Google Calendar: working locations sit in the all-day row even when they cover part of a day,
  // and timed events of a day or longer go there too instead of filling the time grid.
  const span = event.allDay ? null : event.workingLocation ? daysTouched(start, end) : daySpan(start, end)
  const classNames = [
    !event.busy && 'is-free',
    event.pending === true && 'is-saving',
    event.response && `is-${event.response}`,
    event.blockOf && 'is-block',
    (event.blockStopped ?? event.blocks?.find((ref) => ref.stopped)?.stopped) && 'is-stopped',
    event.workingLocation && 'is-working-location',
  ].filter((name): name is string => typeof name === 'string')

  return {
    start: span?.start ?? event.start,
    end: span?.end ?? event.end,
    allDay: event.allDay || span !== null,
    spansDays: span !== null,
    classNames,
    order: event.workingLocation ? 0 : 1,
  }
}
