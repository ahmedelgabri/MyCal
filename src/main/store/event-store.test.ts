import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { StoreFailed } from '../../shared/errors'
import type { CalendarEvent } from '../../shared/types'
import { oldestFetch, openEventStore, withoutRange } from './event-store'

const at = (hour: number): Date => new Date(Date.UTC(2026, 10, 18, hour))
const event = (id: string, from: number, to: number, title = id): CalendarEvent => ({
  id,
  sourceId: 'acc/cal',
  title,
  start: at(from).toISOString(),
  end: at(to).toISOString(),
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
})
const day = { start: at(0), end: at(24) }

describe('event store', () => {
  it.effect('answers only for ranges it holds in full', () =>
    Effect.gen(function* () {
      const store = yield* openEventStore(':memory:')
      expect(yield* store.read('acc/cal', day)).toBeNull()

      yield* store.write('acc/cal', { start: at(0), end: at(12) }, [event('a', 9, 10)], 100)
      expect((yield* store.read('acc/cal', { start: at(8), end: at(11) }))?.events.map((e) => e.id)).toEqual(['a'])
      expect(yield* store.read('acc/cal', day)).toBeNull()
      expect(yield* store.read('acc/other', { start: at(8), end: at(11) })).toBeNull()

      yield* store.write('acc/cal', { start: at(12), end: at(24) }, [event('b', 14, 15)], 200)
      expect(yield* store.read('acc/cal', day)).toMatchObject({ fetchedAt: 100 })
      expect((yield* store.read('acc/cal', day))?.events.map((e) => e.id)).toEqual(['a', 'b'])
    }),
  )

  it.effect('replaces the events of a range, and says whether anything changed', () =>
    Effect.gen(function* () {
      const store = yield* openEventStore(':memory:')
      expect(yield* store.write('acc/cal', day, [event('a', 9, 10), event('b', 14, 15)], 100)).toBe(true)
      expect(yield* store.write('acc/cal', day, [event('b', 14, 15), event('a', 9, 10)], 200)).toBe(false)
      expect(yield* store.read('acc/cal', day)).toMatchObject({ fetchedAt: 200 })

      // Deleted elsewhere: a fresh fetch no longer has it.
      expect(yield* store.write('acc/cal', day, [event('b', 14, 15, 'Renamed')], 300)).toBe(true)
      expect((yield* store.read('acc/cal', day))?.events.map((e) => e.title)).toEqual(['Renamed'])
    }),
  )

  it.effect('keeps what it held when a write fails part way', () =>
    Effect.gen(function* () {
      const store = yield* openEventStore(':memory:')
      yield* store.write('acc/cal', day, [event('a', 9, 10)], 100)
      // The old events are deleted before the new ones go in, and this one cannot go in.
      const broken = { ...event('broken', 11, 12), start: 'not a time' }
      const failed = yield* Effect.flip(store.write('acc/cal', day, [event('b', 14, 15), broken], 200))
      expect(failed).toBeInstanceOf(StoreFailed)
      expect(yield* store.read('acc/cal', day)).toEqual({ events: [event('a', 9, 10)], fetchedAt: 100 })
      expect(yield* store.write('acc/cal', day, [event('b', 14, 15)], 300)).toBe(true)
    }),
  )

  it.effect('keeps an event that reaches into a range when the range next to it is replaced', () =>
    Effect.gen(function* () {
      const store = yield* openEventStore(':memory:')
      yield* store.write('acc/cal', day, [event('long', 10, 14)], 100)
      yield* store.write('acc/cal', { start: at(12), end: at(24) }, [event('long', 10, 14)], 200)
      expect((yield* store.read('acc/cal', { start: at(0), end: at(12) }))?.events.map((e) => e.id)).toEqual(['long'])
    }),
  )

  it.effect('fetches again after a change made in MyCal, and forgets a removed account', () =>
    Effect.gen(function* () {
      const store = yield* openEventStore(':memory:')
      yield* store.write('acc/cal', day, [event('a', 9, 10)], 100)
      yield* store.write('acc2/cal', day, [event('a', 9, 10)], 100)
      yield* store.invalidate('acc/cal')
      expect(yield* store.read('acc/cal', day)).toBeNull()

      yield* store.write('acc/cal', day, [event('a', 9, 10)], 200)
      yield* store.forget('acc')
      expect(yield* store.read('acc/cal', day)).toBeNull()
      expect(yield* store.read('acc2/cal', day)).not.toBeNull()
    }),
  )
})

describe('held ranges', () => {
  const held = [
    { start: 0, end: 10, fetchedAt: 1 },
    { start: 10, end: 20, fetchedAt: 2 },
  ]

  it('finds a gap', () => {
    expect(oldestFetch(held, { start: 5, end: 15 })).toBe(1)
    expect(oldestFetch(held, { start: 12, end: 18 })).toBe(2)
    expect(oldestFetch(held, { start: 15, end: 25 })).toBeNull()
    expect(
      oldestFetch(
        [
          { start: 0, end: 10, fetchedAt: 1 },
          { start: 12, end: 20, fetchedAt: 2 },
        ],
        { start: 5, end: 15 },
      ),
    ).toBeNull()
  })

  it('cuts a range out of the middle of a held one', () => {
    expect(withoutRange([{ start: 0, end: 10, fetchedAt: 1 }], { start: 4, end: 6 })).toEqual([
      { start: 0, end: 4, fetchedAt: 1 },
      { start: 6, end: 10, fetchedAt: 1 },
    ])
  })
})
