import { Cause, Effect, Exit, type Fiber, FiberSet, Scope } from 'effect'
import { Atom } from 'effect/reactivity'
import { useCallback, useEffect, useLayoutEffect, type DependencyList, useRef, useState } from 'react'

import { runLatest } from '../shared/run-latest'

/**
 * What fails in `effect` is a page error, as something unexpected should be: the window sends each page
 * error to problems.log. An effect that is only interrupted did not fail.
 */
export const reported = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  effect.pipe(
    Effect.tapCause((cause) =>
      Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.sync(() => reportError(Cause.squash(cause))),
    ),
  )

/**
 * Starts an effect where something outside Effect asks for it, such as a click or a message from the main
 * process. What fails in it goes to problems.log.
 */
export const run = (effect: Effect.Effect<unknown, unknown>): void => {
  fork(effect)
}

/** As `run`, and gives back the fiber, for an effect that may have to be ended before it is done. */
export const fork = <A, E>(effect: Effect.Effect<A, E>): Fiber.Fiber<A, E> =>
  // oxlint-disable-next-line eslint/no-restricted-properties -- `run`, `fork` and `promised` are where the window's fibers start.
  Effect.runFork(reported(effect))

/** As `run`, for code that waits for a Promise. */
export const promised = async <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
  // oxlint-disable-next-line eslint/no-restricted-properties -- As `fork`.
  Effect.runPromise(reported(effect))

/** Waits for the next frame the browser draws; interrupted, it cancels that frame. */
export const nextFrame = Effect.callback<null>((resume) => {
  const frame = requestAnimationFrame(() => {
    resume(Effect.succeed(null))
  })
  return Effect.sync(() => {
    cancelAnimationFrame(frame)
  })
})

// WebKit has no idle callback. Yield to paint without depending on a visible window.
export const whenIdle = Effect.suspend(() =>
  typeof requestIdleCallback === 'undefined'
    ? Effect.sleep(1)
    : Effect.callback<void>((resume) => {
        const idle = requestIdleCallback(() => resume(Effect.void))
        return Effect.sync(() => cancelIdleCallback(idle))
      }),
)

/** The events of the window, the document and their elements, by name. */
type DomEvents = WindowEventMap & DocumentEventMap & HTMLElementEventMap

/**
 * Listens to an event for as long as the scope is open. The handler runs at once, with `runSync`, inside
 * the browser's dispatch, so it can still call `preventDefault` or read and write the layout in one frame.
 */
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
      // oxlint-disable-next-line eslint/no-restricted-properties -- This is `listen`, the one place that adds a listener.
      target.addEventListener(type, listener, options)
    }),
    () =>
      Effect.sync(() => {
        target.removeEventListener(type, listener, options)
      }),
  )
}

/**
 * Starts an effect in a scope of its own and gives back what closes that scope, such as a React effect's
 * cleanup. It starts at once, so its synchronous part is done when this returns.
 */
const startScoped = (effect: Effect.Effect<unknown, never, Scope.Scope>): (() => void) => {
  const scope = Scope.makeUnsafe()
  Effect.runSync(Effect.forkIn(effect.pipe(Scope.provide(scope)), scope))
  return (): void => {
    // oxlint-disable-next-line eslint/no-restricted-properties -- Closing a scope cannot fail.
    Effect.runFork(Scope.close(scope, Exit.void))
  }
}

/**
 * Runs an effect for as long as the component is there, or until `deps` change: its listeners, observers
 * and fibers end with it.
 */
export function useScoped(make: () => Effect.Effect<unknown, never, Scope.Scope>, deps: DependencyList): void {
  // The caller names what the effect depends on, as with useEffect itself.
  useEffect(() => startScoped(make()), deps)
}

/**
 * `useScoped` before the browser paints: what the effect sets up is there when the frame that shows the
 * component is drawn, not one frame later.
 */
export function useLayoutScoped(make: () => Effect.Effect<unknown, never, Scope.Scope>, deps: DependencyList): void {
  // The caller names what the effect depends on, as with useLayoutEffect itself.
  useLayoutEffect(() => startScoped(make()), deps)
}

/** Whether the page matches a media query now; it follows the query for as long as something reads it. */
export const mediaMatches = (query: string): Atom.Atom<boolean> =>
  Atom.make((get) => {
    const list = window.matchMedia(query)
    get.addFinalizer(startScoped(listen(list, 'change', () => Effect.sync(() => get.setSelf(list.matches)))))
    return list.matches
  })
/** Under this width the window has no room for the sidebar, or for more than one column of hours. */
const NARROW = '(max-width: 720px)'

/** Whether the window is narrow now; it follows the window as it is resized. */
export const narrowWindow = Atom.keepAlive(mediaMatches(NARROW))

/** The time now, read again every `ms` for as long as something reads it. */
export const clock = (ms: number): Atom.Atom<Date> =>
  Atom.make((get) => {
    get.addFinalizer(
      startScoped(Effect.sleep(ms).pipe(Effect.andThen(Effect.sync(() => get.setSelf(new Date()))), Effect.forever)),
    )
    return new Date()
  })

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

/** An observer, such as a `MutationObserver`, that is disconnected when the scope closes. */
export const observer = <O extends { disconnect: () => void }>(make: () => O): Effect.Effect<O, never, Scope.Scope> =>
  Effect.acquireRelease(Effect.sync(make), (made) =>
    Effect.sync(() => {
      made.disconnect()
    }),
  )

/** Follows the sizes of these elements for as long as the scope is open. `onChange` runs at once, with `runSync`. */
export const observeSizes = (
  targets: readonly Element[],
  onChange: Effect.Effect<void>,
): Effect.Effect<ResizeObserver, never, Scope.Scope> =>
  observer(() => {
    const sizes = new ResizeObserver(() => {
      Effect.runSync(onChange)
    })
    for (const target of targets) sizes.observe(target)
    return sizes
  })

/** Follows the changes to `target` for as long as the scope is open. `onChange` runs at once, with `runSync`. */
export const observeChanges = (
  target: Node,
  options: MutationObserverInit,
  onChange: Effect.Effect<void>,
): Effect.Effect<MutationObserver, never, Scope.Scope> =>
  observer(() => {
    const changes = new MutationObserver(() => {
      Effect.runSync(onChange)
    })
    changes.observe(target, options)
    return changes
  })

/** `runLatest` for a component's life: what still runs when the component goes is interrupted too. */
export function useLatestRun(): (effect: Effect.Effect<void>) => void {
  const [start] = useState(() => {
    const latest = runLatest()
    return (effect: Effect.Effect<void>): void => {
      latest(effect)
    }
  })
  useEffect(
    () => () => {
      start(Effect.void)
    },
    [start],
  )
  return start
}

/** `run` for a component's life: what still runs when the component goes is interrupted. */
export function useRun(): (effect: Effect.Effect<unknown, unknown>) => void {
  const [{ start, fibers }] = useState(() => {
    const set = Effect.runSync(FiberSet.make().pipe(Scope.provide(Scope.makeUnsafe())))
    return {
      fibers: set,
      start: (effect: Effect.Effect<unknown, unknown>): void => {
        FiberSet.addUnsafe(set, fork(effect))
      },
    }
  })
  useEffect(
    () => () => {
      run(FiberSet.clear(fibers))
    },
    [fibers],
  )
  return start
}

/**
 * A function that stays the same and calls the newest draw's `call`: for what runs later than the draw it
 * was made in, such as when a size changes or a drag ends.
 */
export function useNewest<A extends unknown[], R>(call: (...args: A) => R): (...args: A) => R {
  const newest = useRef(call)
  useLayoutEffect(() => {
    newest.current = call
  })
  return useCallback((...args: A) => newest.current(...args), [])
}
