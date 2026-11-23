import { Effect, Exit, Latch, Scope } from 'effect'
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

/**
 * Listens to the scroll events of every scroller inside the element `root` finds when the scope opens. They
 * do not bubble, so this listens on the way down. With no element, it listens to nothing.
 */
export const listenToScrolls = (
  root: () => HTMLElement | null,
  handlers: Partial<Record<'scroll' | 'scrollend', (event: Event) => Effect.Effect<void>>>,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.suspend(() => {
    const target = root()
    if (!target) return Effect.void
    return Effect.forEach(
      ['scroll', 'scrollend'] as const,
      (type) => {
        const handle = handlers[type]
        return handle ? listen(target, type, handle, { capture: true, passive: true }) : Effect.void
      },
      { discard: true },
    )
  })

/** An observer that is disconnected when the scope closes. */
const observing = <O extends { disconnect: () => void }>(make: () => O): Effect.Effect<O, never, Scope.Scope> =>
  Effect.acquireRelease(Effect.sync(make), (observer) =>
    Effect.sync(() => {
      observer.disconnect()
    }),
  )

/** Follows the sizes of these elements for as long as the scope is open. `onChange` runs at once, with `runSync`. */
export const observeSizes = (
  targets: readonly Element[],
  onChange: Effect.Effect<void>,
): Effect.Effect<ResizeObserver, never, Scope.Scope> =>
  observing(() => {
    const observer = new ResizeObserver(() => {
      Effect.runSync(onChange)
    })
    for (const target of targets) observer.observe(target)
    return observer
  })

/** Follows the changes to `target` for as long as the scope is open. `onChange` runs at once, with `runSync`. */
export const observeChanges = (
  target: Node,
  options: MutationObserverInit,
  onChange: Effect.Effect<void>,
): Effect.Effect<MutationObserver, never, Scope.Scope> =>
  observing(() => {
    const observer = new MutationObserver(() => {
      Effect.runSync(onChange)
    })
    observer.observe(target, options)
    return observer
  })

/**
 * Work for the next frame, done once however often it was asked for until then. `ask` works at any time;
 * an ask made before `run(work)` starts waits for it. Run `run(work)` in a scope: when the scope closes, a
 * frame that was asked for is cancelled.
 */
export const oncePerFrame = (): {
  ask: Effect.Effect<void>
  run: (work: Effect.Effect<void>) => Effect.Effect<never>
} => {
  const asked = Latch.makeUnsafe()
  return {
    ask: Effect.asVoid(asked.open),
    // The ask is taken back only when the frame comes, so the asks until then are one.
    run: (work) =>
      asked.await.pipe(Effect.andThen(nextFrame), Effect.andThen(asked.close), Effect.andThen(work), Effect.forever),
  }
}
