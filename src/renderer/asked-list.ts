import { Effect, Option, Schedule } from 'effect'
import { AsyncResult, Atom, AtomRegistry } from 'effect/reactivity'

/** A request to the main process. One that fails is made up to three times more, 1, 2 and 4 s apart. */
export const askMain = <A>(ask: () => Promise<A>): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: ask, catch: (error) => error }).pipe(
    Effect.retry({ schedule: Schedule.exponential(1000), times: 3 }),
  )

/**
 * A list from the main process, kept as it last came. Writing `Option.none()` asks for it again; writing
 * `Option.some(list)` keeps a list that another answer brought along.
 */
export type AskedList<A> = Atom.AtomResultFn<Option.Option<A>, A, unknown>

/**
 * A list asked for only on purpose, such as after a sign-in, a removal or a color change, never in the
 * background. A request for it that still runs may have started before the change the next one is for;
 * every write interrupts it, so its answer is never kept.
 */
export const askedList = <A>(ask: () => Promise<A>): AskedList<A> =>
  Atom.keepAlive(
    Atom.fn((given: Option.Option<A>): Effect.Effect<A, unknown> =>
      Option.isSome(given) ? Effect.succeed(given.value) : Effect.tryPromise({ try: ask, catch: (error) => error }),
    ),
  )

/** The list as it last came; undefined until it comes. */
export const answerOf = <A>(list: AskedList<A>): Atom.Atom<A | undefined> =>
  Atom.keepAlive(Atom.make((get) => Option.getOrUndefined(AsyncResult.value(get(list)))))

/**
 * Asks for a list again and waits until it is there. A caller whose request was interrupted by a later one
 * waits for that one's answer, which is newer.
 */
export async function askAgain<A>(registry: AtomRegistry.AtomRegistry, list: AskedList<A>): Promise<void> {
  registry.set(list, Option.none())
  await Effect.runPromise(AtomRegistry.getResult(registry, list, { suspendOnWaiting: true }))
}

/** The MyCal that runs. It does not change while the window is open. */
export const versionAtom = Atom.keepAlive(Atom.make(askMain(async () => window.calendar.appVersion())))
