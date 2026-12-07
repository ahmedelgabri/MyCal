import { beforeAll, describe, expect, it } from 'vitest'

import type { CalendarEvent } from '../shared/types'
import { placeEvent } from './event-placement'

beforeAll(() => {
  process.env['TZ'] = 'Europe/Amsterdam'
})

const meeting: CalendarEvent = {
  id: 'm1',
  sourceId: 'acc/cal',
  title: 'Planning',
  // 10:00 to 11:00 in Amsterdam.
  start: '2026-11-18T09:00:00.000Z',
  end: '2026-11-18T10:00:00.000Z',
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
}

describe('placeEvent', () => {
  it('moves a timed event of a day or longer to the all-day row, covering every day it touches', () => {
    const oncall = { ...meeting, start: '2026-11-30T10:00:00.000Z', end: '2026-12-07T10:00:00.000Z' }
    expect(placeEvent(oncall)).toMatchObject({ start: '2026-11-30', end: '2026-12-08', allDay: true, spansDays: true })
  })
})
