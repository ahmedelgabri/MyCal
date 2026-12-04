import { Clock, Effect, Semaphore } from 'effect'

/** When the accounts are asked for changes: on a timer, and when the window gets the focus. */
export interface SyncTurns<E> {
  /** A tick of the timer. One that comes while a sync runs is skipped: the next tick is soon. */
  onTimer: Effect.Effect<void, E>
  /**
   * The window got the focus. It waits for a sync that runs, since one started in the background leaves
   * iCloud out, and then syncs, unless one with the window in front ran within `floorMs`.
   */
  onFocus: Effect.Effect<void, E>
}

/**
 * Runs `sync` one at a time, so that no calendar is asked twice at once for the same changes. `watched`
 * says whether the window is in front, which `sync` is told.
 */
export function makeSyncTurns<E>(
  sync: (watched: boolean) => Effect.Effect<unknown, E>,
  watched: () => boolean,
  floorMs: number,
): SyncTurns<E> {
  const turn = Semaphore.makeUnsafe(1)
  // Counted from the last sync made with the window in front.
  let watchedAt = Number.NEGATIVE_INFINITY
  const run = Clock.currentTimeMillis.pipe(
    Effect.flatMap((now) => {
      const inFront = watched()
      if (inFront) watchedAt = now
      return sync(inFront)
    }),
    Effect.asVoid,
  )
  return {
    onTimer: Semaphore.withPermitsIfAvailable(turn, 1, run).pipe(Effect.asVoid),
    onFocus: Semaphore.withPermits(
      turn,
      1,
      Clock.currentTimeMillis.pipe(Effect.flatMap((now) => (now - watchedAt >= floorMs ? run : Effect.void))),
    ),
  }
}
