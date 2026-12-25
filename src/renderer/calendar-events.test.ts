import type { CalendarApi, EventSourceFuncInfo } from '@fullcalendar/react'
import { Deferred, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { CalendarEvent, EventsResult } from '../shared/types'
import { createEventFeed } from './calendar-events'
import type { Settings } from './settings'

// The views module listens on the document and the window when it loads; this test needs no more of a window than that.
vi.hoisted(() => {
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', new EventTarget())
})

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

const nothing = (): undefined => undefined

const WEEK = { start: new Date('2026-12-07T00:00:00Z'), end: new Date('2026-12-14T00:00:00Z') }
const PAN_RANGE = { start: new Date('2026-11-02T00:00:00Z'), end: new Date('2027-02-01T00:00:00Z') }

const answerFor = <A>(start: string, range: { start: Date }, match: A, other: A): A =>
  start === range.start.toISOString() ? match : other

const defaults = {
  colorOf: () => '#3b78e7',
  orderOf: () => 0,
  isVisible: () => true,
  settings: () => ({ showDeclined: true, showWorkingLocation: true }) as Settings,
}

describe('the event feed', () => {
  it('replaces both WebKit instances when a view fetch finishes during a drag', async ({ onTestFinished }) => {
    vi.stubEnv('MYCAL_WEBKIT', 'true')
    onTestFinished(() => {
      vi.unstubAllEnvs()
    })
    const events: { id: string; start: string }[] = []
    const api = {
      view: { type: 'timeGridWeek' },
      addEvent: (input: { id: string; start: string }) => {
        events.push(input)
      },
      getEvents: () =>
        events.map((event) => ({
          id: event.id,
          remove: () => {
            events.splice(events.indexOf(event), 1)
          },
        })),
    } as unknown as CalendarApi
    let event = PLANNING
    const feed = createEventFeed({
      options: {
        ...defaults,
        loadEvents: () => Effect.succeed({ events: [event], errors: [] }),
        onLoaded: nothing,
      },
      calendar: () => api,
      shownView: () => 'timeGridWeek',
      visibleRange: () => null,
      expanding: () => false,
      scheduleBackground: nothing,
      markYear: nothing,
      pressed: () => false,
    })
    const [input] = await feed.source(WEEK as EventSourceFuncInfo)
    const id = String(input?.id)
    event = { ...PLANNING, start: '2026-12-13T06:30:00Z' }
    events.push({ id, start: event.start }, { id, start: PLANNING.start })
    await Effect.runPromise(feed.follow)
    expect(events.map((item) => item.start)).toEqual([event.start])
  })

  it('keeps the selected year’s dots when a slower year arrives after navigating back', async () => {
    const delayed = Effect.runSync(Deferred.make<EventsResult>())
    const current = { start: new Date(2026, 0, 1), end: new Date(2027, 0, 1) } as EventSourceFuncInfo
    const next = { start: current.end, end: new Date(2028, 0, 1) } as EventSourceFuncInfo
    const shown: string[][] = []
    const loaded: number[] = []
    const feed = createEventFeed({
      options: {
        ...defaults,
        loadEvents: (start) =>
          answerFor<Effect.Effect<EventsResult>>(
            start,
            current,
            Effect.succeed({ events: [PLANNING], errors: [] }),
            Deferred.await(delayed),
          ),
        onLoaded: (_, start) => {
          loaded.push(start.getFullYear())
        },
      },
      calendar: () => ({}) as CalendarApi,
      shownView: () => 'multiMonthYear',
      visibleRange: () => null,
      expanding: () => false,
      scheduleBackground: nothing,
      markYear: (days) => {
        shown.push([...days.keys()])
      },
      pressed: () => false,
    })
    await feed.source(current)
    const pending = feed.source(next)
    await feed.source(current)
    Effect.runSync(Deferred.succeed(delayed, { events: [], errors: [] }))
    await pending
    expect(shown.at(-1)).toEqual(['2026-12-13'])
    expect(loaded.at(-1)).toBe(2026)
  })

  it('draws each event once when a reload starts while the first, visible-week load is still on its way', async () => {
    const visibleWeek = Effect.runSync(Deferred.make<EventsResult>())
    const wholeRange = Effect.runSync(Deferred.make<EventsResult>())
    const added: string[] = []
    const api = {
      view: { type: 'timeGridWeek' },
      addEvent: (input: { id: string }) => {
        added.push(input.id)
      },
      getEventById: () => null,
      refetchEvents: nothing,
    } as unknown as CalendarApi
    const feed = createEventFeed({
      options: {
        loadEvents: (start) => Deferred.await(answerFor(start, WEEK, visibleWeek, wholeRange)),
        ...defaults,
        onLoaded: nothing,
      },
      calendar: () => api,
      shownView: () => 'timeGridWeek',
      visibleRange: () => WEEK,
      expanding: () => false,
      scheduleBackground: nothing,
      markYear: nothing,
      pressed: () => false,
    })

    const firstPaint = feed.source(PAN_RANGE as EventSourceFuncInfo)
    const reload = Effect.runPromise(feed.follow)
    const loaded = { events: [PLANNING], errors: [] }
    Effect.runSync(Deferred.succeed(visibleWeek, loaded))
    const drawnByFullCalendar = (await firstPaint).map((input) => input.id)
    Effect.runSync(Deferred.succeed(wholeRange, loaded))
    await reload

    expect([...drawnByFullCalendar, ...added]).toHaveLength(1)
  })
})
