import { describe, expect, it } from 'vitest'

import type { CalendarEvent } from '../shared/types'
import { remindersDue, stillDue, type Reminder } from './reminders'
import { at, standup } from './reminders.fixture'

const event = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({ ...standup, ...over })

describe('remindersDue', () => {
  it('finds an alert once, in the tick its time falls in', () => {
    expect(remindersDue([event()], at(9, 49), at(9, 50))).toMatchObject([{ minutes: 10, at: at(9, 50) }])
    expect(remindersDue([event()], at(9, 50), at(9, 51))).toEqual([])
    expect(remindersDue([event()], at(9, 48), at(9, 49))).toEqual([])
  })
})

/** The one alert of an event that is due between 09:00 and 10:00. */
function alertFor(over: Partial<CalendarEvent> = {}): Reminder {
  const [reminder] = remindersDue([event(over)], at(9), at(10))
  if (!reminder) throw new Error('The event has no alert in that hour')
  return reminder
}

describe('stillDue', () => {
  it('drops the alert for an event that was deleted, declined or moved', () => {
    const reminder = alertFor()
    expect(stillDue(reminder, event())).toBe(true)
    expect(stillDue(reminder)).toBe(false)
    expect(stillDue(reminder, event({ response: 'declined' }))).toBe(false)
    expect(stillDue(reminder, event({ start: new Date(at(11)).toISOString() }))).toBe(false)
  })
})
