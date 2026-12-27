import { Deferred, Effect, Exit, Scope } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import { describe, expect, it } from 'vitest'

import type { CalendarEvent, EventsResult } from '../shared/types'
import { createEventFeed, type CalendarLook, type DayRange, type EventFeed } from './calendar-events'
import { run } from './dom-effects'
import { dateOf, dayOf } from './grid/days'
import type { DrawnEvent } from './grid/drawn'
import { keptAtom } from './registry'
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

const REHEARSAL: CalendarEvent = {
  ...PLANNING,
  id: 'rehearsal',
  start: '2027-03-02T12:00:00Z',
  end: '2027-03-02T13:00:00Z',
}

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
  /** Hides every calendar, as the sidebar does. */
  hideAll: () => void
}

/** `painted` ends when there is time for more than the days in view; most tests are not about that. */
function setUp(painted: Effect.Effect<void> = Effect.never): Setup {
  const registry = AtomRegistry.make()
  const requests: Setup['requests'] = []
  const drawn: Setup['drawn'] = []
  const dots: string[][] = []
  const loadedYears: number[] = []
  const look = keptAtom<CalendarLook>({ colorOf: () => '#3b78e7', orderOf: () => 0, isVisible: () => true })
  const feed = createEventFeed(
    {
      look,
      settings: keptAtom({ showDeclined: true, showWorkingLocation: true } as Settings),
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
    { registry, run, painted },
  )
  registry.subscribe(feed.items, (items) => {
    drawn.push(items)
  })
  registry.subscribe(feed.dots, (byDay) => {
    dots.push([...byDay.keys()])
  })
  const hideAll = (): void => {
    registry.update(look, (now) => ({ ...now, isVisible: () => false }))
  }
  return { feed, requests, drawn, dots, loadedYears, hideAll }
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

  it('shows the dots of the years around the one in view at once, and then asks for that year again', () => {
    const { feed, requests, dots } = setUp(Effect.void)
    feed.show('year', YEAR_2026)
    requests[0]?.answer(result())
    expect(requests.map(({ start }) => start.getFullYear())).toEqual([2026, 2027])
    requests[1]?.answer(result(REHEARSAL))
    feed.show('year', YEAR_2027)
    expect(dots.at(-1)).toEqual(['2027-03-02'])
    expect(requests.map(({ start }) => start.getFullYear())).toContain(2027)
    requests.at(-1)?.answer(result())
    expect(dots.at(-1)).toEqual([])
  })

  it('hides the dots of a calendar the sidebar hides, also in a year asked for ahead', () => {
    const { feed, requests, dots, hideAll } = setUp(Effect.void)
    feed.show('year', YEAR_2026)
    requests[0]?.answer(result())
    requests[1]?.answer(result(REHEARSAL))
    feed.show('year', YEAR_2027)
    expect(dots.at(-1)).toEqual(['2027-03-02'])
    hideAll()
    expect(dots.at(-1)).toEqual([])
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
    const { feed, requests, drawn } = setUp()
    const press = Scope.makeUnsafe()
    feed.show('time', WEEK)
    requests[0]?.answer(result(PLANNING))
    Effect.runSync(feed.holding.pipe(Scope.provide(press)))
    feed.reload()
    expect(requests).toHaveLength(1)
    Effect.runSync(Scope.close(press, Exit.void))
    requests[1]?.answer(result(RETRO))
    expect(drawn.at(-1)?.map(({ event }) => event.title)).toEqual(['Retro'])
  })

  it('draws the days that a drag scrolls to while the pointer is still down', () => {
    const { feed, requests, drawn } = setUp()
    feed.show('time', WEEK)
    requests[0]?.answer(result(PLANNING))
    Effect.runSync(feed.holding.pipe(Scope.provide(Scope.makeUnsafe())))
    feed.show('time', { from: WEEK.from + 28, to: WEEK.to + 28 })
    requests[1]?.answer(result({ ...RETRO, start: '2027-01-06T06:00:00Z', end: '2027-01-06T07:00:00Z' }))
    expect(drawn.at(-1)?.map(({ event }) => event.title)).toEqual(['Retro'])
  })

  it('takes the events of a calendar that the sidebar hides off the screen, and asks for nothing', () => {
    const { feed, requests, drawn, hideAll } = setUp()
    feed.show('time', WEEK)
    requests[0]?.answer(result(PLANNING))
    hideAll()
    expect(drawn.at(-1)).toEqual([])
    expect(requests).toHaveLength(1)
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
