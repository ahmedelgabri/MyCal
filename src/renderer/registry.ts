import { scheduleTask } from '@effect/atom-react'
import { Effect } from 'effect'
import { Atom, AtomRegistry } from 'effect/reactivity'

import { mediaMatches } from './dom-effects'

/**
 * The window's one atom registry, where every atom keeps its value. React reads it through
 * `RegistryContext`, which `main.tsx` puts above `App`; the code that steers the window reads and writes it here.
 */
export const registry = AtomRegistry.make({ scheduleTask })

/** A value the window keeps for as long as it is open, read by nobody or by many. */
export const keptAtom = <A>(value: A): Atom.Writable<A> => Atom.keepAlive(Atom.make(value))

/** Under this width the window has no room for the sidebar, or for more than one column of hours. */
const NARROW = '(max-width: 720px)'

/** Whether the window is narrow now; it follows the window as it is resized. */
export const narrowWindow = Atom.keepAlive(mediaMatches(NARROW))

/** The time now, read again every `ms` for as long as something reads it. */
export const clock = (ms: number): Atom.Atom<Date> =>
  Atom.make((get) => {
    const ticks = Effect.runFork(
      Effect.sleep(ms).pipe(Effect.andThen(Effect.sync(() => get.setSelf(new Date()))), Effect.forever),
    )
    get.addFinalizer(() => {
      ticks.interruptUnsafe()
    })
    return new Date()
  })
