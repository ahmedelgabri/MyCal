import { Effect, Exit, Scope } from 'effect'
import { useEffect, type DependencyList } from 'react'

/** Waits for the next frame the browser draws; interrupted, it cancels that frame. */
export const nextFrame = Effect.callback<null>((resume) => {
  const frame = requestAnimationFrame(() => {
    resume(Effect.succeed(null))
  })
  return Effect.sync(() => {
    cancelAnimationFrame(frame)
  })
})

/**
 * Listens to an event for as long as the scope is open. The handler runs at once, with `runSync`, inside
 * the browser's dispatch, so it can still call `preventDefault` or read and write the layout in one frame.
 */
/** The events of the window, the document and their elements, by name. */
type DomEvents = WindowEventMap & DocumentEventMap & HTMLElementEventMap

export const listen = <K extends keyof DomEvents>(
  target: EventTarget,
  type: K,
  handle: (event: DomEvents[K]) => Effect.Effect<void>,
  options?: AddEventListenerOptions,
): Effect.Effect<void, never, Scope.Scope> => {
  const listener = (event: Event): void => {
    Effect.runSync(handle(event as DomEvents[K]))
  }
  return Effect.acquireRelease(
    Effect.sync(() => {
      target.addEventListener(type, listener, options)
    }),
    () =>
      Effect.sync(() => {
        target.removeEventListener(type, listener, options)
      }),
  )
}

/**
 * Runs an effect for as long as the component is there, or until `deps` change: its listeners, observers
 * and fibers end with it. It starts at once, so its synchronous part is done when the component's effect is.
 */
export function useScoped(make: () => Effect.Effect<unknown, never, Scope.Scope>, deps: DependencyList): void {
  useEffect(() => {
    const scope = Scope.makeUnsafe()
    Effect.runSync(Effect.forkIn(make().pipe(Scope.provide(scope)), scope))
    return (): void => {
      Effect.runFork(Scope.close(scope, Exit.void))
    }
    // The caller names what the effect depends on, as with useEffect itself.
  }, deps)
}
