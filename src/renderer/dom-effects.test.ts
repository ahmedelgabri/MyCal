import { afterEach, expect, it, vi } from '@effect/vitest'
import { Effect, Fiber } from 'effect'

import { whenIdle } from './dom-effects'

afterEach(() => {
  vi.unstubAllGlobals()
})

it.effect('cancels the pending browser callback when an idle wait is interrupted', () =>
  Effect.gen(function* () {
    const cancel = vi.fn<(handle: number) => void>()
    vi.stubGlobal('requestIdleCallback', () => 42)
    vi.stubGlobal('cancelIdleCallback', cancel)
    const waiting = yield* Effect.forkChild(whenIdle, { startImmediately: true })
    yield* Fiber.interrupt(waiting)
    expect(cancel).toHaveBeenCalledWith(42)
  }),
)
