import { Effect } from 'effect'
import { useEffect, useState } from 'react'

import { runLatest } from '../shared/run-latest'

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
