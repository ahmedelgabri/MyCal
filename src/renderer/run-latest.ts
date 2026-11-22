import { Effect, type Fiber, FiberHandle, Scope } from 'effect'
import { useEffect, useState } from 'react'

/** A runner for the window's life where each effect interrupts the one it ran before, such as a timer that starts again. */
export const runLatest = (): (<A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>) =>
  Effect.runSync(FiberHandle.makeRuntime<never>().pipe(Scope.provide(Scope.makeUnsafe())))

/** `runLatest` for a component's life: what still runs when the component goes is interrupted too. */
export function useLatestRun(): (effect: Effect.Effect<void>) => void {
  const [run] = useState(() => {
    const latest = runLatest()
    return (effect: Effect.Effect<void>): void => {
      latest(effect)
    }
  })
  useEffect(
    () => (): void => {
      run(Effect.void)
    },
    [run],
  )
  return run
}
