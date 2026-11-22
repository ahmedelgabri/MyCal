import { describe, expect, it } from '@effect/vitest'
import { Clock, Deferred, Effect, Fiber, type Scope } from 'effect'
import { TestClock } from 'effect/testing'

import type { CalendarEvent } from '../shared/types'
import { makeNotifier } from './notifier'

const at = (hour: number, minute = 0, second = 0): number => Date.UTC(2026, 10, 18, hour, minute, second)
const standup: CalendarEvent = {
  id: 'standup',
  sourceId: 'acc/cal',
  title: 'Standup',
  start: new Date(at(10)).toISOString(),
  end: new Date(at(10, 30)).toISOString(),
  allDay: false,
  busy: true,
  recurring: false,
  editable: true,
  reminders: [10],
}
const NOTHING_HELD: CalendarEvent[] = []

/** A notifier that starts at 09:40 over the events in `held`, with the calendar's answer to a re-read. */
const setup = (
  reread: Effect.Effect<CalendarEvent | undefined>,
  muted = false,
): Effect.Effect<{ held: CalendarEvent[]; shown: string[]; plan: Effect.Effect<void> }, never, Scope.Scope> =>
  Effect.gen(function* () {
    yield* TestClock.setTime(at(9, 40))
    const held = [standup]
    const shown: string[] = []
    const notifier = yield* makeNotifier({
      upcoming: () => Effect.succeed(held),
      reread: () => reread,
      enabled: () => !muted,
      callMinutes: null,
      show: (reminder) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          shown.push(`${reminder.event.title} at ${new Date(now).toISOString().slice(11, 19)}`)
        }),
    })
    return { held, shown, plan: notifier.plan }
  })

/** Answers each call with the next of `answers`; the last answer stays. */
const inTurn =
  (answers: Effect.Effect<CalendarEvent[]>[]): (() => Effect.Effect<CalendarEvent[]>) =>
  () =>
    (answers.length > 1 ? answers.shift() : answers[0]) ?? Effect.succeed([])

/** Moves the test clock to `time`, running every timer due on the way. */
const until = TestClock.setTime

// The timers are fibers that sleep on Effect's clock, so these tests move the TestClock, not vitest's.
describe('notifier', () => {
  it.effect('alerts at the exact time, once, however often it plans', () =>
    Effect.gen(function* () {
      const { shown, plan } = yield* setup(Effect.succeed(standup))
      yield* until(at(9, 45))
      yield* plan
      yield* plan
      yield* until(at(9, 49, 59))
      expect(shown).toEqual([])
      yield* until(at(9, 50))
      expect(shown).toEqual(['Standup at 09:50:00'])
      yield* plan
      yield* until(at(10, 30))
      expect(shown).toHaveLength(1)
    }),
  )

  it.effect('alerts on time from what it holds when the calendar does not answer', () =>
    Effect.gen(function* () {
      const { shown, plan } = yield* setup(Effect.never)
      yield* until(at(9, 45))
      yield* plan
      yield* until(at(9, 50))
      expect(shown).toEqual(['Standup at 09:50:00'])
    }),
  )

  it.effect('stays quiet for an event that was moved or deleted a moment before its alert', () =>
    Effect.gen(function* () {
      const moved = yield* setup(Effect.succeed({ ...standup, start: new Date(at(11)).toISOString() }))
      yield* until(at(9, 45))
      yield* moved.plan
      yield* until(at(9, 51))
      expect(moved.shown).toEqual([])

      const deleted = yield* setup(Effect.succeed(NOTHING_HELD.at(0)))
      yield* until(at(9, 45))
      yield* deleted.plan
      yield* until(at(9, 51))
      expect(deleted.shown).toEqual([])
    }),
  )

  it.effect('drops the timer of an event that left the held events, and of a muted calendar', () =>
    Effect.gen(function* () {
      const gone = yield* setup(Effect.succeed(standup))
      yield* until(at(9, 45))
      yield* gone.plan
      gone.held.length = 0
      yield* gone.plan
      yield* until(at(9, 51))
      expect(gone.shown).toEqual([])

      const muted = yield* setup(Effect.succeed(standup), true)
      yield* until(at(9, 45))
      yield* muted.plan
      yield* until(at(9, 51))
      expect(muted.shown).toEqual([])
    }),
  )

  it.effect('shows an alert missed during sleep at wake, unless the event is well under way', () =>
    Effect.gen(function* () {
      const justLate = yield* setup(Effect.succeed(standup))
      yield* TestClock.setTime(at(10, 3))
      yield* justLate.plan
      yield* until(at(10, 3, 5))
      expect(justLate.shown).toHaveLength(1)

      const tooLate = yield* setup(Effect.succeed(standup))
      yield* TestClock.setTime(at(10, 20))
      yield* tooLate.plan
      yield* until(at(10, 21))
      expect(tooLate.shown).toEqual([])
    }),
  )

  it.effect('keeps an alert a newer plan set when an older plan ends after it', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(at(9, 45))
      const older = yield* Deferred.make<CalendarEvent[]>()
      const shown: string[] = []
      const { plan } = yield* makeNotifier({
        // The older plan read the events before Standup was added, and answers last.
        upcoming: inTurn([Deferred.await(older), Effect.succeed([standup])]),
        reread: () => Effect.succeed(standup),
        enabled: () => true,
        callMinutes: null,
        show: (reminder) =>
          Effect.sync(() => {
            shown.push(reminder.event.title)
          }),
      })

      const planned = yield* Effect.forkChild(Effect.all([plan, plan], { concurrency: 'unbounded' }), {
        startImmediately: true,
      })
      yield* Deferred.succeed(older, [])
      yield* Fiber.join(planned)
      yield* until(at(9, 51))

      expect(shown).toEqual(['Standup'])
    }),
  )
})
