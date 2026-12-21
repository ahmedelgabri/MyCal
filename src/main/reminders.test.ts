import { describe, expect, it } from 'vitest'

import type { CalendarEvent } from '../shared/types'
import { bindingOf, storedTag, tagOf, UNREAD } from './engine/tag'
import { remindersDue, stillDue, type Reminder } from './reminders'
import { at, standup } from './reminders.fixture'

const event = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({ ...standup, ...over })

describe('remindersDue', () => {
  it('silences a tagged copy even when the original calendar is not connected', () => {
    const original = event({ location: 'https://meet.google.com/abc-defg-hij' })
    const binding = bindingOf(original, 'meeting', { slot: '', series: '' }, 'details')
    const tag = storedTag(tagOf(binding, UNREAD))
    const copy = { ...original, sourceId: 'other/cal', tag }
    expect(remindersDue([copy], at(9), at(10), 1)).toEqual([])
    expect(stillDue(alertFor(), copy)).toBe(false)
    // A tag naming the event itself or a tag this version cannot read is not proof of a copy.
    for (const ordinary of [original, { ...original, tag }, { ...copy, tag: { kind: 'block' } }]) {
      expect(remindersDue([ordinary], at(9), at(10), 1).map((alert) => alert.minutes)).toEqual([10, 1])
    }
  })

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
