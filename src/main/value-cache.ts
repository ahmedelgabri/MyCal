import { Effect, Option, SynchronizedRef } from 'effect'

/**
 * Fiber-safe single-value cache backed by `SynchronizedRef`.
 * Warm reads are lock-free; cold misses serialize behind the ref's semaphore so concurrent readers
 * load once and never overwrite a concurrent write or invalidation. Failures are never cached.
 */
export interface ValueCache<A, E> {
  readonly get: Effect.Effect<A, E>
  readonly set: (value: A) => Effect.Effect<void>
  readonly update: (f: (current: A) => A) => Effect.Effect<void>
  readonly invalidate: Effect.Effect<void>
}

export function makeValueCache<A, E>(load: Effect.Effect<A, E>): ValueCache<A, E> {
  const ref = SynchronizedRef.makeUnsafe<Option.Option<A>>(Option.none())
  return {
    get: SynchronizedRef.get(ref).pipe(
      Effect.flatMap(
        Option.match({
          onSome: Effect.succeed,
          onNone: () =>
            SynchronizedRef.modifyEffect(ref, (current) =>
              Option.isSome(current)
                ? Effect.succeed([current.value, current] as const)
                : load.pipe(Effect.map((value) => [value, Option.some(value)] as const)),
            ),
        }),
      ),
    ),
    set: (value) => SynchronizedRef.set(ref, Option.some(value)),
    update: (f) => SynchronizedRef.update(ref, Option.map(f)),
    invalidate: SynchronizedRef.set(ref, Option.none()),
  }
}
