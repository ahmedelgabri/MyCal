import { describe, expect, it } from '@effect/vitest'
import { Data, Effect, Logger } from 'effect'

import { orElseLogged, settleEach } from './settle'

class TwoFailed extends Data.TaggedError('TwoFailed')<{ message: string }> {}

const tenfoldExceptTwo = (n: number): Effect.Effect<number, TwoFailed> =>
  n === 2 ? Effect.fail(new TwoFailed({ message: 'two failed' })) : Effect.succeed(n * 10)

describe('settleEach', () => {
  it.effect('pairs every item with its result or error', () =>
    Effect.gen(function* () {
      const outcomes = yield* settleEach([1, 2, 3], tenfoldExceptTwo)
      expect(outcomes).toStrictEqual([
        { item: 1, ok: true, value: 10 },
        { item: 2, ok: false, error: new TwoFailed({ message: 'two failed' }) },
        { item: 3, ok: true, value: 30 },
      ])
    }),
  )
})

describe('orElseLogged', () => {
  it.effect('gives the fallback for a failure, and says what was let go', () => {
    const logged: string[] = []
    const keep = Logger.layer([
      Logger.make(({ logLevel, message }) => {
        logged.push(`${logLevel}: ${String(message)}`)
      }),
    ])
    return Effect.gen(function* () {
      expect(yield* tenfoldExceptTwo(2).pipe(orElseLogged('Not counted: two', () => 0))).toBe(0)
      expect(yield* tenfoldExceptTwo(3).pipe(orElseLogged('Not counted: three', () => 0))).toBe(30)
      expect(logged).toEqual(['Warn: Not counted: two: two failed'])
    }).pipe(Effect.provide(keep))
  })
})
