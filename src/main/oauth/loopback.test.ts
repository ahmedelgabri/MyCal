import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { SignInFailed } from '../../shared/errors'
import { loopbackReceiver, type LoopbackReceiver } from './loopback'

const redirect = (to: LoopbackReceiver, query: string): Effect.Effect<Response> =>
  Effect.promise(async () => fetch(`http://127.0.0.1:${to.port}/?${query}`))

describe('loopback receiver', () => {
  it.effect('gives the code when the state matches', () =>
    Effect.gen(function* () {
      const receiver = yield* loopbackReceiver('s1')
      yield* redirect(receiver, 'code=abc&state=s1')
      expect(yield* receiver.code).toBe('abc')
    }).pipe(Effect.scoped),
  )

  it.effect('fails when the state does not match', () =>
    Effect.gen(function* () {
      const receiver = yield* loopbackReceiver('s1')
      yield* redirect(receiver, 'code=abc&state=other')
      const failure = yield* Effect.flip(receiver.code)
      expect(failure).toBeInstanceOf(SignInFailed)
      expect(failure.message).toContain('state mismatch')
    }).pipe(Effect.scoped),
  )

  it.effect('fails with the provider error description', () =>
    Effect.gen(function* () {
      const receiver = yield* loopbackReceiver('s1')
      yield* redirect(receiver, 'error=access_denied&error_description=User+said+no&state=s1')
      expect((yield* Effect.flip(receiver.code)).message).toContain('User said no')
    }).pipe(Effect.scoped),
  )

  it.effect('ignores requests to other paths such as the favicon', () =>
    Effect.gen(function* () {
      const receiver = yield* loopbackReceiver('s1')
      const favicon = yield* Effect.promise(async () => fetch(`http://127.0.0.1:${receiver.port}/favicon.ico`))
      expect(favicon.status).toBe(404)

      yield* redirect(receiver, 'code=abc&state=s1')
      expect(yield* receiver.code).toBe('abc')
    }).pipe(Effect.scoped),
  )
})
