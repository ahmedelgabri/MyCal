import { describe, expect, it } from '@effect/vitest'
import { Data, Effect } from 'effect'

import { errorMessage, settleEach } from './settle'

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

describe('errorMessage', () => {
  it('reads Error messages and stringifies anything else', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom')
    expect(errorMessage('plain')).toBe('plain')
  })
})
