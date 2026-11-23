import { Effect, Exit, Scope } from 'effect'
import { Atom } from 'effect/reactivity'
import { useLayoutEffect, type DependencyList } from 'react'

import { listen } from './dom-effects'

/** Starts an effect in a scope of its own, and gives back what closes that scope, such as a React effect's cleanup. */
const startScoped = (effect: Effect.Effect<unknown, never, Scope.Scope>): (() => void) => {
  const scope = Scope.makeUnsafe()
  Effect.runSync(Effect.forkIn(effect.pipe(Scope.provide(scope)), scope))
  return (): void => {
    Effect.runFork(Scope.close(scope, Exit.void))
  }
}

/** An observer, such as a `MutationObserver`, that is disconnected when the scope closes. */
export const observer = <O extends { disconnect: () => void }>(make: () => O): Effect.Effect<O, never, Scope.Scope> =>
  Effect.acquireRelease(Effect.sync(make), (made) =>
    Effect.sync(() => {
      made.disconnect()
    }),
  )

/** Whether the page matches a media query now; it follows the query for as long as something reads it. */
export const mediaMatches = (query: string): Atom.Atom<boolean> =>
  Atom.make((get) => {
    const list = window.matchMedia(query)
    get.addFinalizer(startScoped(listen(list, 'change', () => Effect.sync(() => get.setSelf(list.matches)))))
    return list.matches
  })

/**
 * `useScoped` before the browser paints: what the effect sets up is there when the frame that shows the
 * component is drawn, not one frame later.
 */
export function useLayoutScoped(make: () => Effect.Effect<unknown, never, Scope.Scope>, deps: DependencyList): void {
  // The caller names what the effect depends on, as with useLayoutEffect itself.
  useLayoutEffect(() => startScoped(make()), deps)
}
