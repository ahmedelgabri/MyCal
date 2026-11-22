import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { errorMessage, settleEach } from './settle'

const tenfoldExceptTwo = (n: number): Effect.Effect<number, Error> =>
  n === 2 ? Effect.fail(new Error('two failed')) : Effect.succeed(n * 10)

describe('settleEach', () => {
  it.effect('pairs every item with its result or error', () =>
    Effect.gen(function* () {
      const outcomes = yield* settleEach([1, 2, 3], tenfoldExceptTwo)
      expect(outcomes).toStrictEqual([
        { item: 1, ok: true, value: 10 },
        { item: 2, ok: false, error: new Error('two failed') },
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
