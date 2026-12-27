# Effect in MyCal

MyCal is written with [Effect](https://effect.website) 4, in the main process and in the window. The checks (`pnpm check`) hold the rules: typed failures, no `try`, no `await` outside a wrapped Promise, no plain timers, names as `area.name`, and more; their messages say what to write. This file has the traps that no check sees, and the record of the move. [DECISIONS.md](DECISIONS.md) says why MyCal moved.

## Traps

### APIs

- **Effect 4 renamed much of Effect 3.** Check the installed types (`node_modules/effect/dist/*.d.ts`) before you use an API from memory.
- **`Effect.callback(register(resume, signal))`** wraps a callback API. The `AbortSignal` fires on interruption; Node's `execFile` and `spawn` take it to end the child.
- **`Effect.timeoutOrElse({ duration, orElse })`** fails with an error of our own; `Effect.timeout` fails with `Cause.TimeoutError`.
- **SQLite's own words are in `SqlError`'s `cause`.** Its message is generic, so `StoreFailed` carries the cause's.

### Fibers and the runtime

- **A fiber forked detached is not ended at quit.** Disposing the one runtime (`src/main/ipc.ts`) interrupts and waits for the fibers it started, and only those. Do not dispose it from one of its own fibers.
- **The windows close before the runtime ends.** At quit, `before-quit` sends what waits, and the runtime ends only at `will-quit`, when no window is left. Do not call `quitAndInstall()` directly from the window or menu: Electron would close the windows before they could send pending deletions. See [App updates and shutdown](ARCHITECTURE.md#app-updates-and-shutdown).
- **Services that need each other talk through `Signals`** (`src/main/services.ts`), and `ipc.ts` reacts. The listeners run at once on purpose; a `PubSub` would hand each signal to a fiber a moment later and change the order.
- **One shared fiber for a drain.** The write queue keeps the running drain's fiber and starts a new one only when `pollUnsafe()` says it ended. Do not clear the field in an `ensuring`: a drain that ends at once clears it before it is set, and every later drain then joins that ended fiber.

### Failures

- **A `throw` is a defect** and fills `problems.log`; a check on input fails with a typed error such as `InvalidInput`. The exception is the iCloud code inside `known(…)` (`src/main/providers/icloud/dav.ts`), which turns a thrown typed error back into a failure.

- **A fiber that no one waits for logs nothing when it fails.** In the window, `run`, `fork` and `promised` (`src/renderer/dom-effects.ts`) send a failure to problems.log; a fiber forked into a scope with `Effect.forkIn` needs `reported` itself.
- **A log outside the runtime goes to the console,** not to problems.log. For work outside the runtime, `run` in `src/main/index.ts` provides the same problems.log. The shutdown handlers in `src/main/ipc.ts` are an exception: their outer effects must outlive the runtime. Keep the pending writes and their error reporting inside `runtime.runPromise`. Close the timers and command socket, then dispose of the runtime from outside it.

### Answers from outside

- **`Schema.Struct` drops the keys it does not name.** An object that goes back to where it came from, such as Google's guest list, keeps them with `Schema.StructWithRest(…, [Schema.Record(Schema.String, Schema.Unknown)])`.
- **A list is decoded one item at a time** (`eachDecoded` in `src/main/providers/types.ts`), so that one item MyCal cannot read does not fail the rest. A kind the provider may add to, such as an event's type, is any string.

### Time

- **An effect that runs again must read the time when it runs.** A default such as `now = new Date()` is fixed when the effect is made; read it inside the effect.
- **`Effect.repeat` runs at once; `Effect.schedule` waits first.** A timer that waits first, as `setInterval` did, is `Effect.schedule` with `Schedule.spaced` (`every` in `src/main/services.ts`).
- **An `it.effect` test starts at 1970.** One whose data is around the real time sets `TestClock.setTime(Date.now())` first. Time that must pass between two steps needs `TestClock.adjust` between them.

### Types

- **`Match.withReturnType<T>()` comes first** when the handlers return literals, or their types widen.
- **A `Match` table whose handlers all return `void`**, used as a statement, fails `typescript/strict-void-return`. Build it with `Match.type<T>()` and call it.
- **A method of a service object** written with `Effect.fn` keeps the parameter types of its interface.
- **`registry.update` takes its write type from the callback,** so a string literal widens and needs its type written.

### The window

- **A registry drops an atom's value once nothing reads it.** A state atom is kept alive (`keptAtom` in `src/renderer/registry.ts`); one that should stop when nothing reads it, such as a ticking clock, is not.
- **What reads a value follows its atom.** The calendar reads the settings and the sidebar's choices (`settings.state`, `sources.look`) and draws again by itself; nothing tells it to.
- **Work of a component ends with it:** `useScoped` for listeners and observers, `useRun` for requests, `useLatestRun` for what replaces itself. A change that is being sent uses `run`, since it must not stop halfway.
- **Kept plain on purpose:**
  - Calculations, such as where a day's events go (`grid/day-layout.ts`, `grid/days.ts`, `grid/row-fit.ts`). They do not wait, fail, read the clock or hold anything, so an Effect would only wrap the answer.
  - What the calendar's grids know of their scroll position, because the browser owns it and it changes many times a second.

## History

MyCal moved on a separate branch, one service at a time, with `pnpm check` and the end-to-end tests passing after each step. The tests were the contract: a test changed only when it tested how a thing was built. The branch was measured against the code before, on the same Mac.

| Measure (2026-11-22)                           | Before                 | On Effect              |
| ---------------------------------------------- | ---------------------- | ---------------------- |
| `src/main`                                     | 5,397 lines            | 6,328 lines (+17%)     |
| `src/renderer`                                 | 13,283 lines           | 13,351 lines (+0.5%)   |
| `try` / `.catch(` / `setTimeout` in `src/main` | 30 / 14 / 7            | 13 / 3 / 3             |
| Bundles: main, renderer                        | 360 KB, 2,964 KB       | 708 KB, 3,372 KB       |
| App, DMG, `app.asar`                           | 263 MB, 122 MB, 3.3 MB | 263 MB, 122 MB, 4.0 MB |
| Cold start, 3,000 events: window, first event  | 234–254 ms, 721–745 ms | 243–283 ms, 763–816 ms |
| Memory 3 s after start                         | 687–693 MB             | 686–718 MB             |

- **What it gave:** a type for every failure, order and sharing as library tools, resources that close on every path, unseen failures in `problems.log`, time under test, and one registry for the window's state.
- **What it cost:** more code in the main process, larger bundles, about 60 ms at a cold start, and a new style to learn. No bug that existed before was found by the move.
- **Since then** the rest moved too. `try` and plain timers are gone from `src`, and the checks keep them out.

To measure again: `nix develop --command bash scripts/measure/code.sh` for the code and the bundles, and `nix develop --command pnpm measure:start` for cold start and memory.
