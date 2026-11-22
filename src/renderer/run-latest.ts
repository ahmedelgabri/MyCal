import { Effect, type Fiber, FiberHandle, Scope } from 'effect'

/** A runner for the window's life where each effect interrupts the one it ran before, such as a timer that starts again. */
export const runLatest = (): (<A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>) =>
  Effect.runSync(FiberHandle.makeRuntime<never>().pipe(Scope.provide(Scope.makeUnsafe())))
