import { describe, expect, it } from 'vitest'

import type { CalendarEvent, MenuBarPrefs } from '../shared/types'
import { menuBarView } from './menu-bar-events'

/** A time on 18 November 2026 in this Mac's time zone, in milliseconds. */
const at = (hour: number, minute = 0): number => new Date(2026, 10, 18, hour, minute).getTime()
const iso = (hour: number, minute = 0): string => new Date(at(hour, minute)).toISOString()

const event = (
  id: string,
  title: string,
  from: number,
  to: number,
  over: Partial<CalendarEvent> = {},
): CalendarEvent => ({
  id,
  sourceId: 'acc/work',
  title,
  start: iso(from),
  end: iso(to),
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
  ...over,
})

const PREFS: MenuBarPrefs = { hidden: [], allDay: false, use24Hour: true }
const hhmm = (ms: number): string => {
  const time = new Date(ms)
  return `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`
}
const view = (
  events: CalendarEvent[],
  now: number,
  prefs: Partial<MenuBarPrefs> = {},
): ReturnType<typeof menuBarView> => menuBarView(events, now, { ...PREFS, ...prefs }, hhmm)
const labels = (shown: ReturnType<typeof menuBarView>): string[] => shown.items.map((item) => item.label)

describe('menuBarView', () => {
  const standup = event('standup', 'Standup', 10, 11)
  const review = event('review', 'Design review with the whole studio team', 14, 15)

  it('names the next event of today and how soon it starts', () => {
    expect(view([standup, review], at(9, 48)).title).toBe('Standup in 12 min')
    // A started event is in the menu; the title is about the next one.
    expect(view([standup, review], at(10, 30)).title).toBe('Design review with the… in 3 h 30 min')
    expect(view([standup, review], at(13)).title).toBe('Design review with the… in 1 h')
  })

  it('shows no title when nothing is left today', () => {
    const tomorrow = { ...standup, start: new Date(at(34)).toISOString(), end: new Date(at(35)).toISOString() }
    expect(view([standup, tomorrow], at(11)).title).toBe('')
    expect(view([standup, tomorrow], at(11)).items).toEqual([])
  })

  it('lists what is left of today, and leaves out declined events, working locations, blocks and hidden calendars', () => {
    const events = [
      review,
      standup,
      event('lunch', 'Lunch', 12, 13, { response: 'declined' }),
      event('home', 'Home', 0, 24, { workingLocation: 'home' }),
      event('block', 'Busy', 16, 17, { blockOf: { sourceId: 'acc/home', id: 'x' } }),
      event('gym', 'Gym', 18, 19, { sourceId: 'acc/home' }),
    ]
    expect(labels(view(events, at(9), { hidden: ['acc/home'] }))).toEqual([
      '10:00 Standup',
      '14:00 Design review with the whole studio team',
    ])
  })

  it('puts all-day events first, only when Settings asks for them', () => {
    const holiday = event('holiday', 'Holiday', 0, 0, { allDay: true, start: '2026-11-18', end: '2026-11-19' })
    expect(labels(view([standup, holiday], at(9)))).toEqual(['10:00 Standup'])
    expect(labels(view([standup, holiday], at(9), { allDay: true }))).toEqual(['Holiday', '10:00 Standup'])
    expect(view([standup, holiday], at(9), { allDay: true }).title).toBe('Standup in 1 h')
  })

  it('lists a meeting in several calendars once', () => {
    const copy = { ...standup, uid: 'meet-1', sourceId: 'acc/home' }
    expect(labels(view([{ ...standup, uid: 'meet-1' }, copy], at(9)))).toEqual(['10:00 Standup'])
  })
})
