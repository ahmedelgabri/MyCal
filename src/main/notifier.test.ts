import { describe, expect, it } from '@effect/vitest'
import { Clock, Effect, type Scope } from 'effect'
import { TestClock } from 'effect/testing'

import type { CalendarEvent } from '../shared/types'
import { makeNotifier } from './notifier'
import { at, standup } from './reminders.fixture'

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

  it.effect('skips an already-scheduled timer that wakes up hours after sleep', () =>
    Effect.gen(function* () {
      const base = yield* Clock.Clock
      let sleepJumpMs = 0
      const wallClock: Clock.Clock = {
        currentTimeMillisUnsafe: () => base.currentTimeMillisUnsafe() + sleepJumpMs,
        currentTimeMillis: Effect.map(base.currentTimeMillis, (ms) => ms + sleepJumpMs),
        currentTimeNanosUnsafe: () => base.currentTimeNanosUnsafe(),
        currentTimeNanos: base.currentTimeNanos,
        monotonicTimeNanosUnsafe: () => base.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: base.monotonicTimeNanos,
        sleep: (duration) => base.sleep(duration),
      }
      yield* TestClock.setTime(at(9, 40))
      const shown: string[] = []
      const notifier = yield* makeNotifier({
        upcoming: () => Effect.succeed([standup]),
        reread: () => Effect.succeed(standup),
        enabled: () => true,
        callMinutes: null,
        show: (reminder) =>
          Effect.sync(() => {
            shown.push(reminder.event.title)
          }),
      }).pipe(Effect.provideService(Clock.Clock, wallClock))
      yield* until(at(9, 45))
      yield* notifier.plan.pipe(Effect.provideService(Clock.Clock, wallClock))
      // Simulate the Mac sleeping for two hours before the pending 09:50 timer wakes up.
      sleepJumpMs = 2 * 60 * 60 * 1000
      yield* until(at(9, 51))
      expect(shown).toEqual([])
    }),
  )
})
