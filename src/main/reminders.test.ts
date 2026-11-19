import { describe, expect, it } from 'vitest'

import type { CalendarEvent } from '../shared/types'
import { remindersDue, reminderText, stillDue, type Reminder } from './reminders'

const at = (hour: number, minute = 0): number => Date.UTC(2026, 10, 18, hour, minute)
const event = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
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
  ...over,
})

/** The alert times, in minutes before the start, of what is due between 9 and 10. */
const minutes = (events: CalendarEvent[], callMinutes: number | null): number[] =>
  remindersDue(events, at(9), at(10), callMinutes).map((r) => r.minutes)

describe('remindersDue', () => {
  it('finds an alert once, in the tick its time falls in', () => {
    expect(remindersDue([event()], at(9, 49), at(9, 50))).toMatchObject([{ minutes: 10, at: at(9, 50) }])
    expect(remindersDue([event()], at(9, 50), at(9, 51))).toEqual([])
    expect(remindersDue([event()], at(9, 48), at(9, 49))).toEqual([])
  })

  it('gives one alert for each alert time of an event', () => {
    const twice = event({ reminders: [30, 10] })
    expect(remindersDue([twice], at(9), at(10)).map((r) => r.minutes)).toEqual([30, 10])
  })

  it('adds an alert before a call, once, and only when asked to', () => {
    const call = event({ videoUrl: 'https://meet.google.com/abc-defg-hij' })
    expect(minutes([call], 1)).toEqual([10, 1])
    expect(minutes([call], null)).toEqual([10])
    expect(minutes([event()], 1)).toEqual([10])
    expect(minutes([event({ ...call, reminders: [1] })], 1)).toEqual([1])
    expect(minutes([event({ ...call, allDay: true, reminders: [] })], 1)).toEqual([])
  })

  it('never alerts for declined events, blocks, working locations or events not saved yet', () => {
    const silent = [
      event({ response: 'declined' }),
      event({ blockOf: { sourceId: 'other/cal', id: 'x' } }),
      event({ workingLocation: 'home' }),
      event({ pending: true }),
      event({ reminders: [] }),
    ]
    expect(remindersDue(silent, at(9), at(10))).toEqual([])
  })
})

/** The one alert of an event that is due between 09:00 and 10:00. */
function alertFor(over: Partial<CalendarEvent> = {}): Reminder {
  const [reminder] = remindersDue([event(over)], at(9), at(10))
  if (!reminder) throw new Error('The event has no alert in that hour')
  return reminder
}

const format = (date: Date): string => date.toISOString().slice(11, 16)

describe('stillDue', () => {
  it('drops the alert for an event that was deleted, declined or moved', () => {
    const reminder = alertFor()
    expect(stillDue(reminder, event())).toBe(true)
    expect(stillDue(reminder)).toBe(false)
    expect(stillDue(reminder, event({ response: 'declined' }))).toBe(false)
    expect(stillDue(reminder, event({ start: new Date(at(11)).toISOString() }))).toBe(false)
  })
})

describe('reminderText', () => {
  it('says how long until the start, with the place, and finds the meeting link', () => {
    const reminder = alertFor({ location: 'Room 4', videoUrl: 'https://meet.google.com/abc' })
    expect(reminderText(reminder, at(9, 50), format)).toMatchObject({
      title: 'Standup',
      body: 'In 10 minutes, at 10:00 · Room 4',
      meeting: { url: 'https://meet.google.com/abc' },
    })
  })

  it('leaves out a place that is only a link', () => {
    const reminder = alertFor({ location: 'https://acme.zoom.us/j/1' })
    expect(reminderText(reminder, at(10), format).body).toBe('Starts now')
  })
})
