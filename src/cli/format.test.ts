import { describe, expect, it } from 'vitest'

import type { CommandEvent } from '../shared/commands'
import { calendarTable, eventTable } from './format'

const event = (
  title: string,
  calendar: string,
  start: string,
  end: string,
  more: Partial<CommandEvent> = {},
): CommandEvent => ({
  title,
  start,
  end,
  allDay: start.length === 10,
  calendar,
  color: '#3b78e7',
  calendarColor: calendar === 'Work' ? '#3b78e7' : '#f6bf26',
  link: 'mycal://event',
  sourceId: calendar,
  id: title,
  ...more,
})

const holiday = event('Public holiday', 'Holidays', '2026-11-27', '2026-11-28')
const review = event(
  'Review of the quarterly roadmap',
  'Work',
  '2026-11-27T14:00:00+01:00',
  '2026-11-27T15:00:00+01:00',
)
const standup = event('Standup', 'Work', '2026-11-27T09:30:00+01:00', '2026-11-27T10:00:00+01:00', {
  location: 'Room 4',
})
const swim = event('Swim', 'Personal', '2026-11-28T10:00:00+01:00', '2026-11-28T11:00:00+01:00')
const friday = new Date(2026, 10, 27)

describe('eventTable', () => {
  it('lines up calendar, time, title and location across the days, with no title cut', () => {
    // The headings are in this Mac's language.
    expect(eventTable([holiday, standup, review, swim], friday, 2, false).split('\n')).toEqual([
      expect.stringMatching(/Friday.*27|27.*Friday/u),
      'Holidays  All day      Public holiday',
      'Work      09:30–10:00  Standup                          Room 4',
      'Work      14:00–15:00  Review of the quarterly roadmap',
      '',
      expect.stringMatching(/Saturday.*28|28.*Saturday/u),
      'Personal  10:00–11:00  Swim',
      '',
    ])
  })

  it('sets the calendar on its color in a terminal, in the text color that reads on it', () => {
    const [work, holidays] = eventTable([standup, holiday], friday, 1, true).split('\n')
    expect(work).toContain('\u001B[48;2;59;120;231;97m Work     \u001B[0m')
    expect(holidays).toContain('\u001B[48;2;246;191;38;30m Holidays \u001B[0m')
  })

  it('says when a day has no events', () => {
    expect(eventTable([], friday, 1, false)).toBe('No events\n')
  })

  it('lists the calendars as a table: name on its color, account and ID', () => {
    const work = { sourceId: 'google:me@example.com/work', title: 'Work', account: 'me@example.com', color: '#3b78e7' }
    const family = { sourceId: 'ics:family', title: 'Family', color: '#f6bf26' }
    expect(calendarTable([work, family], false)).toBe(
      'Work    me@example.com  google:me@example.com/work\nFamily                  ics:family\n',
    )
    expect(calendarTable([work], true)).toContain('\u001B[48;2;59;120;231;97m Work \u001B[0m')
  })
})
