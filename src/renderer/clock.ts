import { Effect } from 'effect'
import { Atom } from 'effect/reactivity'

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
