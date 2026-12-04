import { describe, expect, it } from '@effect/vitest'
import { Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'

import { makeSyncTurns } from './sync-turns'

/** A sync that takes a second, and notes each run and how many ran at once. */
const slowSync = (): { runs: boolean[]; most: () => number; sync: (watched: boolean) => Effect.Effect<void> } => {
  const runs: boolean[] = []
  let running = 0
  let most = 0
  return {
    runs,
    most: () => most,
    sync: (watched) =>
      Effect.gen(function* () {
        runs.push(watched)
        running += 1
        most = Math.max(most, running)
        yield* Effect.sleep(1000)
        running -= 1
      }),
  }
}

describe('sync turns', () => {
  it.effect('a focus while the timer syncs waits for it, then asks with the window in front', () =>
    Effect.gen(function* () {
      const { runs, most, sync } = slowSync()
      let watched = false
      const turns = makeSyncTurns(sync, () => watched, 30_000)
      const timer = yield* Effect.forkChild(turns.onTimer)
      yield* TestClock.adjust(100)
      watched = true
      const focus = yield* Effect.forkChild(turns.onFocus)
      yield* TestClock.adjust(5000)
      yield* Fiber.join(timer)
      yield* Fiber.join(focus)
      expect(most()).toBe(1)
      expect(runs).toEqual([false, true])
    }),
  )

  it.effect('a second focus soon after one does nothing, and a timer tick during a sync is skipped', () =>
    Effect.gen(function* () {
      const { runs, sync } = slowSync()
      const turns = makeSyncTurns(sync, () => true, 30_000)
      yield* TestClock.setTime(60_000)
      const first = yield* Effect.forkChild(turns.onFocus)
      yield* TestClock.adjust(100)
      yield* turns.onTimer
      yield* TestClock.adjust(2000)
      yield* Fiber.join(first)
      yield* turns.onFocus
      expect(runs).toEqual([true])
    }),
  )
})
