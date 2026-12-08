import { Cause, Effect } from 'effect'

export type Settled<T, R> = { item: T; ok: true; value: R } | { item: T; ok: false; error: unknown }

/**
 * Like Promise.allSettled, for effects: runs `run` for every item at once, and each outcome keeps the
 * item it came from, so no index lookups are needed. A defect counts as a failure, as a throw would.
 */
export const settleEach = <T, R, E>(
  items: readonly T[],
  run: (item: T) => Effect.Effect<R, E>,
): Effect.Effect<Settled<T, R>[]> =>
  Effect.forEach(
    items,
    (item) =>
      run(item).pipe(
        Effect.map((value): Settled<T, R> => ({ item, ok: true, value })),
        Effect.catchCause((cause) => Effect.succeed<Settled<T, R>>({ item, ok: false, error: Cause.squash(cause) })),
      ),
    { concurrency: 'unbounded' },
  )

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** As `Effect.orElseSucceed`, and says what was let go: the failure goes to problems.log after `message`. */
export const orElseLogged =
  <B>(message: string, fallback: () => B) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | B, never, R> =>
    effect.pipe(
      Effect.catch((error) => Effect.logWarning(`${message}: ${errorMessage(error)}`).pipe(Effect.map(fallback))),
    )
