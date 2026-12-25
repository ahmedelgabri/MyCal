import { describe, expect, it } from 'vitest'

import { eventLink, readEventLink } from './event-links'

describe('event links', () => {
  it('reads back the calendar, the event and the start it was made from', () => {
    const event = {
      sourceId: 'google:me@example.com/team@group.calendar',
      id: 'weekly_20261126',
      start: '2026-11-26T09:30:00Z',
    }
    expect(readEventLink(eventLink(event))).toEqual(event)
  })

  it('refuses a link that is not to a MyCal event, or misses a part', () => {
    expect(readEventLink('https://example.com/event?source=a&id=b&start=2026-11-26')).toBeNull()
    expect(readEventLink('mycal-tauri://event?source=a&id=b&start=2026-11-26')).toBeNull()
    expect(readEventLink('mycal://settings?source=a&id=b&start=2026-11-26')).toBeNull()
    expect(readEventLink('mycal://event?source=a&start=2026-11-26')).toBeNull()
    expect(readEventLink('mycal://event?source=a&id=b&start=soon')).toBeNull()
  })
})
