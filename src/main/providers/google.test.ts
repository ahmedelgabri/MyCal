import { afterEach, describe, expect, it, vi } from '@effect/vitest'
import { Effect } from 'effect'

import type { EventFields } from '../../shared/types'
import { bindingOf, tagOf, UNREAD } from '../engine/tag'
import { createGoogle } from './google'
import type { SeriesMove } from './types'

const API = 'https://api.invalid'
const google = createGoogle({ api: API, people: '', admin: '', authorize: '', token: '' }, () =>
  Effect.succeed({ id: 'id', secret: 'secret' }),
)

const at = (hour: number): EventFields => ({
  title: 'Standup',
  start: `2026-11-18T${String(hour).padStart(2, '0')}:00:00.000Z`,
  end: `2026-11-18T${String(hour).padStart(2, '0')}:30:00.000Z`,
  allDay: false,
  busy: true,
})

/** A Google that keeps one weekly series, takes PATCH to its master, and lists what was sent. */
function googleWithASeries(): { patches: unknown[] } {
  const master = {
    id: 'weekly',
    summary: 'Standup',
    start: { dateTime: '2026-11-02T09:00:00', timeZone: 'UTC' },
    end: { dateTime: '2026-11-02T09:30:00', timeZone: 'UTC' },
    recurrence: ['RRULE:FREQ=WEEKLY'],
  }
  const patches: unknown[] = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname
    if (init?.method === 'PATCH') {
      const body = JSON.parse(init.body as string) as typeof master
      patches.push(body.start)
      Object.assign(master, { start: body.start, end: body.end })
      return Response.json(master)
    }
    if (path.endsWith('/weekly_20261118T090000Z')) return Response.json({ ...master, recurringEventId: 'weekly' })
    return Response.json(master)
  })
  return { patches }
}

/** What the write queue keeps for a series move between two tries. */
function queuedWrite(): { series: () => { kept?: SeriesMove; keep: (move: SeriesMove) => Effect.Effect<void> } } {
  const state: { kept?: SeriesMove } = {}
  return {
    series: () => ({
      ...state,
      keep: (move) =>
        Effect.sync(() => {
          state.kept = move
        }),
    }),
  }
}

describe('moving a whole series', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.effect('sends the same place on a second try, also when the first one reached Google', () =>
    Effect.gen(function* () {
      const { patches } = googleWithASeries()
      const change = {
        sourceId: 'google:me/primary',
        id: 'weekly_20261118T090000Z',
        previous: at(9),
        fields: at(10),
        scope: 'all' as const,
      }
      const queued = queuedWrite()
      yield* google.updateEvent('token', 'primary', change, queued.series())
      // The answer was lost; the queue tries the same write again.
      yield* google.updateEvent('token', 'primary', change, queued.series())
      expect(patches).toEqual([
        { dateTime: '2026-11-02T10:00:00', timeZone: 'UTC' },
        { dateTime: '2026-11-02T10:00:00', timeZone: 'UTC' },
      ])
    }),
  )

  it.effect('omits start and end when renaming a whole series without changing its time', () =>
    Effect.gen(function* () {
      const { patches } = googleWithASeries()
      const change = {
        sourceId: 'google:me/primary',
        id: 'weekly_20261118T090000Z',
        previous: at(9),
        fields: { ...at(9), title: 'Daily' },
        scope: 'all' as const,
      }
      yield* google.updateEvent('token', 'primary', change)
      expect(patches).toEqual([undefined])
    }),
  )
})

/** A Google that holds one event and answers its DELETE with `status`. */
function answering(status: number): void {
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) =>
    init?.method === 'DELETE'
      ? new Response(status === 204 ? null : '{}', { status })
      : Response.json({ id: 'standup', iCalUID: 'standup-uid', etag: '"1"' }),
  )
}

describe('deleting an event', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const remove = google.deleteEvent('token', 'primary', 'standup', 'this', undefined, 'standup-uid')

  it.effect('counts as done only when Google says the delete is finished', () =>
    Effect.gen(function* () {
      answering(204)
      expect(yield* remove).toBe(true)
      answering(202)
      expect(yield* remove).toBe(false)
      const primary = { id: 'primary', title: 'Me', color: '#000000', writable: true }
      const block = google.writeBlock('token', primary, 'google:me/primary', 'standup', { kind: 'delete' }, '"1"')
      expect((yield* Effect.flip(block))._tag).toBe('BadAnswer')
    }),
  )
})

describe("reading Google's answers", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const time = { dateTime: '2026-11-18T09:00:00Z' }

  it.effect('turns off Google reminders for blocks without changing ordinary events', () =>
    Effect.gen(function* () {
      const bodies: unknown[] = []
      vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
        if (typeof init?.body === 'string') bodies.push(JSON.parse(init.body))
        return Response.json({ id: 'copy', start: time, end: time })
      })
      const calendar = { id: 'work', title: 'Work', writable: true }
      const source = { sourceId: 'other/home', id: 'original' }
      const tag = tagOf(bindingOf(source, 'meeting', { slot: '', series: '' }, 'busy'), UNREAD)
      const target = 'google:me/work'
      yield* google.createBlock('token', calendar, target, 'copy', at(9), tag)
      yield* google.writeBlock('token', calendar, target, 'copy', { kind: 'update', fields: at(10), tag }, '"1"')
      yield* google.createEvent('token', calendar, target, at(9))
      yield* google.createEvent('token', calendar, target, at(9), undefined, true)
      const quiet = { reminders: { useDefault: false, overrides: [] } }
      expect(bodies[0]).toMatchObject(quiet)
      expect(bodies[1]).toMatchObject(quiet)
      expect(bodies[2]).not.toHaveProperty('reminders')
      expect(bodies[3]).toMatchObject(quiet)
    }),
  )

  it.effect('keeps the events it can read, of any type, and leaves out one it cannot', () =>
    Effect.gen(function* () {
      vi.stubGlobal('fetch', async () =>
        Response.json({
          items: [
            { id: 'new-kind', summary: 'Standup', start: time, end: time, eventType: 'aKindGoogleAddsLater' },
            { id: 'broken', summary: 'Lunch', start: 9, end: 10 },
          ],
        }),
      )
      const primary = { id: 'primary', title: 'Me', color: '#000000', writable: true }
      const range = { start: new Date('2026-11-18T00:00:00Z'), end: new Date('2026-11-19T00:00:00Z') }
      const { events } = yield* google.fetchEvents('token', primary, 'google:me/primary', range)
      expect(events.map((event) => event.id)).toEqual(['new-kind'])
    }),
  )

  it.effect('answers an invitation without losing what Google keeps of the other guests', () =>
    Effect.gen(function* () {
      const guest = { email: 'ann@example.com', optional: true, responseStatus: 'accepted', additionalGuests: 1 }
      const sent: unknown[] = []
      vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
        if (init?.method === 'PATCH') sent.push(JSON.parse(init.body as string))
        return Response.json({
          id: 'party',
          start: time,
          end: time,
          attendees: [{ email: 'me@example.com', self: true, responseStatus: 'needsAction' }, guest],
        })
      })
      yield* google.respond('token', 'primary', 'party', 'accepted', 'this')
      expect(sent).toEqual([
        { attendees: [{ email: 'me@example.com', self: true, responseStatus: 'accepted' }, guest] },
      ])
    }),
  )
})
