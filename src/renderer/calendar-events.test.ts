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

/** The answer the test holds for a load: the visible week's, or the whole range's. */
const answerFor = <A>(start: string, week: A, whole: A): A => (start === WEEK.start.toISOString() ? week : whole)

describe('the event feed', () => {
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
        loadEvents: (start) => Deferred.await(answerFor(start, visibleWeek, wholeRange)),
        colorOf: () => '#3b78e7',
        orderOf: () => 0,
        isVisible: () => true,
        settings: () => ({ showDeclined: true, showWorkingLocation: true }) as Settings,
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
