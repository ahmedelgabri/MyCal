import { scheduleTask } from '@effect/atom-react'
import { Atom, AtomRegistry } from 'effect/reactivity'

/**
 * The window's one atom registry, where every atom keeps its value. React reads it through
 * `RegistryContext`, which `main.tsx` puts above `App`; the code that steers the window reads and writes it here.
 */
export const registry = AtomRegistry.make({ scheduleTask })

/** A value the window keeps for as long as it is open, read by nobody or by many. */
export const keptAtom = <A>(value: A): Atom.Writable<A> => Atom.keepAlive(Atom.make(value))
