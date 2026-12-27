import { Effect } from 'effect'
import type { RefObject } from 'react'

import { observeSizes, useLatestRun, useLayoutScoped, useNewest } from '../dom-effects'

/** How long a scroll must be still before it counts as over. */
const REST_MS = 120

/** Calls the newest draw's `place` when one of the elements changes its size, and once at the start. */
export function useSizes(elements: readonly RefObject<Element | null>[], place: () => void): void {
  const newest = useNewest(place)
  useLayoutScoped(
    () =>
      observeSizes(
        elements.map(({ current }) => current).filter((el) => el !== null),
        Effect.sync(newest),
      ),
    [],
  )
}

/** Answers what to call at each step of a scroll. Once no step comes, the newest draw's `rest` runs. */
export function useRest(rest: () => void): () => void {
  const newest = useNewest(rest)
  const start = useLatestRun()
  return () => {
    start(Effect.sleep(REST_MS).pipe(Effect.andThen(Effect.sync(newest))))
  }
}
