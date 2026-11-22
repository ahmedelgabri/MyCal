import type { CalendarEvent } from '../shared/types'

/** A time on the day the reminder tests are about, in milliseconds. */
export const at = (hour: number, minute = 0, second = 0): number => Date.UTC(2026, 10, 18, hour, minute, second)

/** Half an hour from 10:00, with an alert 10 minutes before it. */
export const standup: CalendarEvent = {
  id: 'standup',
  sourceId: 'acc/cal',
  title: 'Standup',
  start: new Date(at(10)).toISOString(),
  end: new Date(at(10, 30)).toISOString(),
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
  reminders: [10],
}
