import { beforeAll, describe, expect, it } from 'vitest'

import type { CommandCalendar } from '../shared/commands'
import type { CalendarEvent } from '../shared/types'
import { commandEvent, sourceIdsOf } from './command-server'

beforeAll(() => {
  process.env['TZ'] = 'Europe/Amsterdam'
})

const event: CalendarEvent = {
  id: 'standup',
  sourceId: 'google:me@example.com/work',
  title: 'Standup',
  start: '2026-11-18T09:00:00.000Z',
  end: '2026-11-18T09:30:00.000Z',
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
  videoUrl: 'https://meet.google.com/abc-defg-hij',
}
const work: CommandCalendar = { sourceId: event.sourceId, title: 'Work', account: 'me@example.com', color: '#3b78e7' }

describe('commandEvent', () => {
  it('names and colors an event as the sidebar does, with times a script can read and a link to it', () => {
    expect(commandEvent(event, new Map([[work.sourceId, work]]))).toEqual({
      title: 'Standup',
      // One hour ahead of UTC in Amsterdam in November.
      start: '2026-11-18T10:00:00+01:00',
      end: '2026-11-18T10:30:00+01:00',
      allDay: false,
      calendar: 'Work',
      color: '#3b78e7',
      calendarColor: '#3b78e7',
      meeting: 'https://meet.google.com/abc-defg-hij',
      link: 'mycal://event?source=google%3Ame%40example.com%2Fwork&id=standup&start=2026-11-18T09%3A00%3A00.000Z',
      // The short ID, the same in each release, so scripts can keep it.
      calendarId: '95764d6f61',
      id: 'standup',
    })
  })
})

describe('sourceIdsOf', () => {
  const home = 'google:me@example.com/home'
  const known = [event.sourceId, home]

  it('finds calendars by short ID, and by source ID for scripts written before short IDs', () => {
    expect(sourceIdsOf(['95764d6f61', home], known)).toEqual(new Set([event.sourceId, home]))
  })

  it('names an ID no calendar has', () => {
    expect(sourceIdsOf(['95764d6f61', 'nope'], known)).toBe(
      'No calendar has the ID nope. `mycal calendars` lists them.',
    )
  })
})
