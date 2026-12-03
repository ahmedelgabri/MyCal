import { describe, expect, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { TestClock } from 'effect/testing'

import type { ProblemLog } from './debug-info'
import { every, logProblems, Problems, reported, reportProblems } from './services'

function memoryLog(): ProblemLog & { lines: string[] } {
  const lines: string[] = []
  return {
    lines,
    add: (message) => {
      lines.push(message)
    },
    recent: () => [...lines],
  }
}

/** A tick that throws the first time, as a bug would, and counts every run. */
function diesOnce(): { runs: () => number; tick: Effect.Effect<void> } {
  let runs = 0
  return {
    runs: () => runs,
    tick: Effect.sync(() => {
      runs += 1
      if (runs === 1) throw new TypeError('plan is not a function')
    }),
  }
}

describe('a timer', () => {
  it.effect('writes a tick that died to problems.log, and keeps its beat', () => {
    const log = memoryLog()
    const timer = diesOnce()
    return Effect.gen(function* () {
      yield* Effect.forkChild(every(1000, timer.tick))
      yield* TestClock.adjust('2 seconds')
      expect(log.lines).toEqual(['Unexpected: TypeError: plan is not a function'])
      expect(timer.runs()).toBe(2)
    }).pipe(Effect.provide(reportProblems.pipe(Layer.provide(Layer.succeed(Problems, log)))))
  })
})

describe('a failure nobody waits for', () => {
  it.effect('is written with the named functions it came through, the nearest first', () => {
    const log = memoryLog()
    const read = Effect.fn('feeds.read')(function* () {
      yield* Effect.void
      throw new TypeError('no text')
    })
    const refresh = read().pipe(Effect.withSpan('feeds.refresh'))
    return Effect.gen(function* () {
      yield* reported(refresh)
      expect(log.lines).toEqual(['Unexpected: TypeError: no text, in feeds.read < feeds.refresh'])
    }).pipe(Effect.provide(reportProblems.pipe(Layer.provide(Layer.succeed(Problems, log)))))
  })
})

describe('a warning an effect logs', () => {
  it.effect('is written to problems.log; what is only for information is not', () => {
    const log = memoryLog()
    return Effect.gen(function* () {
      yield* Effect.logInfo('Synced 3 calendars')
      yield* Effect.logWarning('Blocks: a block could not be changed: read-only')
      expect(log.lines).toEqual(['Blocks: a block could not be changed: read-only'])
    }).pipe(Effect.provide(logProblems.pipe(Layer.provide(Layer.succeed(Problems, log)))))
  })
})
