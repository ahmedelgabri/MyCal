import { Deferred, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { CalendarEvent, EventsResult } from '../shared/types'
import { createEventFeed, type DayRange, type EventFeed } from './calendar-events'
import { dateOf, dayOf } from './grid/days'
import type { DrawnEvent } from './grid/drawn'
import type { Settings } from './settings'

const PLANNING: CalendarEvent = {
  id: 'planning',
  sourceId: 'google:work',
  title: 'Planning',
  start: '2026-12-13T06:00:00Z',
  end: '2026-12-13T07:00:00Z',
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
}
const RETRO: CalendarEvent = { ...PLANNING, id: 'retro', title: 'Retro' }

const nothing = (): void => undefined
const result = (...events: CalendarEvent[]): EventsResult => ({ events, errors: [] })
const days = (from: Date, count: number): DayRange => ({ from: dayOf(from), to: dayOf(from) + count })
const WEEK = days(new Date(2026, 11, 7), 7)
const YEAR_2026 = days(new Date(2026, 0, 1), 365)
const YEAR_2027 = days(new Date(2027, 0, 1), 365)

interface Setup {
  feed: EventFeed
  /** The requests made, oldest first, each to be answered by the test in the order it wants. */
  requests: { start: Date; answer: (events: EventsResult) => void }[]
  /** What was drawn each time. */
  drawn: (readonly DrawnEvent[])[]
  dots: string[][]
  loadedYears: number[]
  hold: { on: boolean }
}

function setUp(): Setup {
  const requests: Setup['requests'] = []
  const drawn: Setup['drawn'] = []
  const dots: string[][] = []
  const loadedYears: number[] = []
  const hold = { on: false }
  const feed = createEventFeed({
    options: {
      colorOf: () => '#3b78e7',
      orderOf: () => 0,
      isVisible: () => true,
      settings: () => ({ showDeclined: true, showWorkingLocation: true }) as Settings,
      loadEvents: (start) => {
        const answer = Deferred.makeUnsafe<EventsResult>()
        requests.push({
          start: new Date(start),
          answer: (events) => {
            Effect.runSync(Deferred.succeed(answer, events))
          },
        })
        return Deferred.await(answer)
      },
      onLoaded: (_events, start) => {
        loadedYears.push(start.getFullYear())
      },
    },
    draw: (items) => {
      drawn.push(items)
    },
    markYear: (byDay) => {
      dots.push([...byDay.keys()])
    },
    held: () => hold.on,
    // The days around the view are not what these tests are about.
    inBackground: nothing,
  })
  return { feed, requests, drawn, dots, loadedYears, hold }
}

describe('the event feed', () => {
  it('asks for the days in view first, so the first paint does not wait for more', () => {
    const { feed, requests } = setUp()
    feed.show('time', WEEK)
    expect(requests.map(({ start }) => start)).toEqual([dateOf(WEEK.from)])
  })

  it('keeps the selected year’s dots when a slower year arrives after navigating back', () => {
    const { feed, requests, dots, loadedYears } = setUp()
    feed.show('year', YEAR_2026)
    requests[0]?.answer(result(PLANNING))
    feed.show('year', YEAR_2027)
    feed.show('year', YEAR_2026)
    requests[1]?.answer(result())
    expect(dots.at(-1)).toEqual(['2026-12-13'])
    expect(loadedYears.at(-1)).toBe(2026)
  })

  it('draws the newest answer when a reload starts while the first load is still on its way', () => {
    const { feed, requests, drawn } = setUp()
    feed.show('time', WEEK)
    feed.reload()
    requests[1]?.answer(result(RETRO))
    requests[0]?.answer(result(PLANNING))
    expect(drawn.map((items) => items.map(({ event }) => event.title))).toEqual([['Retro']])
  })

  it('leaves events as they are while a pointer is down on them, and catches up after', () => {
    const { feed, requests, drawn, hold } = setUp()
    feed.show('time', WEEK)
    requests[0]?.answer(result(PLANNING))
    hold.on = true
    feed.reload()
    expect(requests).toHaveLength(1)
    hold.on = false
    feed.released()
    requests[1]?.answer(result(RETRO))
    expect(drawn.at(-1)?.map(({ event }) => event.title)).toEqual(['Retro'])
  })

  it('keeps an event that did not change the same object, so it is not drawn again', () => {
    const { feed, requests, drawn } = setUp()
    feed.show('time', WEEK)
    requests[0]?.answer(result(PLANNING, RETRO))
    feed.reload()
    requests[1]?.answer(result({ ...PLANNING }, { ...RETRO, title: 'Retrospective' }))
    const [before, after] = drawn
    expect(after?.[0]).toBe(before?.[0])
    expect(after?.[1]?.event.title).toBe('Retrospective')
  })
})
