# Effect in MyCal

MyCal is written with [Effect](https://effect.website) 4: the main process since 2026-11-22, and the window's logic, state and DOM code since then. This file says how Effect is used here and what was learned on the way. The rules in short are in [AGENTS.md](../AGENTS.md); [DECISIONS.md](DECISIONS.md) says why MyCal moved.

## How we write Effect here

### Effect 4 names

Effect 4 renamed much of Effect 3. Check the installed types (`node_modules/effect/dist/*.d.ts`) before you use an API.

- **Services:** `Context.Service<Self, Shape>()("Key")` (a class) or `Context.Service<Shape>("Key")`.
- **Layers:** `Layer.succeed`, `Layer.sync`, `Layer.effect`, `Layer.provide`, `Layer.mergeAll`.
- **Errors:** `Data.TaggedError("Tag")<{ … }>`, or `Schema.TaggedErrorClass` for one that crosses to the window.
- **A callback API:** `Effect.callback(register(resume, signal))` replaces `new Promise`. The `AbortSignal` fires on interruption; Node's `execFile` and `spawn` take it to end the child.
- **A time limit:** `Effect.timeoutOrElse({ duration, orElse })` fails with an error of our own; `Effect.timeout` fails with `Cause.TimeoutError`.
- **Others:** `Effect.try({ try, catch })`, `Semaphore.makeUnsafe(1)`, `Effect.repeat({ while, schedule })`, `Schedule.spaced(ms)`.

### Services, layers and the runtime

- **One runtime.** `src/main/ipc.ts` makes one `ManagedRuntime` from the layer in `src/main/layers.ts` and runs every handler and timer through it. Disposing it at quit interrupts and waits for every fiber it started. A fiber forked detached is not ended, and the runtime must not be disposed from one of its own fibers.
- **No plain `Effect.runFork` in a service.** Only fibers of the runtime carry the reporter and the logger, so a failure in any other fiber does not reach `problems.log`.
- **Services that need each other talk through signals.** Layers cannot depend on each other in a circle. A service emits on `Signals` (`src/main/services.ts`) and `ipc.ts` listens and reacts. The listeners run at once on purpose; a `PubSub` would hand each signal to a fiber a moment later.
- **A Promise stays only at an edge:** where Electron, FullCalendar or React asks for one. `Effect.tryPromise` wraps one that comes in.

### Errors

- **Every failure has a type.** The errors are tagged classes in `src/shared/errors.ts`. A function's type says which ones it can fail with.
- **A branch on the kind of error is an exhaustive table** (`Match.tagsExhaustive`), so a new error does not compile until it is placed. `answerOf` in `src/main/accounts/service.ts` is the example.
- **A check on input fails with `InvalidInput`.** A plain `throw` counts as a defect and fills `problems.log`.
- **Typed errors cross to the window as data.** Electron's `contextBridge` copies an error with its message only. A failed handler answers `{ ok: false, error }` with the tag and fields, and the window rebuilds the class (`src/renderer/calendar-api.ts`).
- **Request arguments and stored settings are decoded with a `Schema`.** The shared types come from those schemas, so their fields are `readonly`. Each stored setting is decoded on its own: one bad value falls back to its default and leaves the rest.

### Time, timers and schedules

- **Read the time with `Clock`** (`Clock.currentTimeMillis`), in the main process always. The linter fails on `Date.now()` there.
- **An effect that runs again must read the time when it runs.** A default such as `now = new Date()` is fixed when the effect is made; read it inside the effect.
- **`Effect.repeat` runs at once; `Effect.schedule` waits first.** A timer that waits first, as `setInterval` did, is `Effect.schedule` with `Schedule.spaced` (`every` in `src/main/services.ts`). Each tick runs in a fiber of its own, so a slow tick does not push the next one back.
- **No plain timers.** Effect's checker fails on `setTimeout` and `setInterval`. In the window, a timer is a fiber: `runLatest` (each effect interrupts the one before), or an atom that ticks in a fiber and stops when nothing reads it.

### One at a time

- **A `Semaphore` keeps work in order:** changes to a JSON file, plans of the alerts, the block engine's passes, the syncs (`src/main/sync-turns.ts`).
- **One shared fiber for a drain.** The write queue keeps the running drain's fiber and starts a new one only when `pollUnsafe()` says it ended. Do not clear the field in an `ensuring`: a drain that ends at once clears it before it is set, and every later drain then joins that ended fiber.

### Names and problems.log

- **Give an effect a name, as `area.name`.** `Effect.fn('engine.verify')(function* (…) {…})` for a function, `.pipe(Effect.withSpan('engine.pass'))` for a value. Effect keeps a frame for each one a failure came through, and the reporter writes those names to `problems.log`, nearest first.
- **Details of `Effect.fn`:**
  - Called at once, `Effect.fn(…)(…)()` is flagged by Effect's checker (`effectFnIife`). A value uses `Effect.gen` with `withSpan`.
  - A parameter with a default value needs its type written out, or it is `any`.
  - A method of a service object keeps the parameter types of its interface.
  - A generator inside a wrapper (a lock, a transaction, `Layer.effect`) gets its name with `withSpan` on the wrapper.
  - Each IPC handler is named `ipc.<request>` once, in `handle`.
- **Note a problem with `Effect.logWarning`.** `logProblems` (`src/main/services.ts`) is a `Logger.layer` that writes warnings and errors to `problems.log`. A plain callback logs with `background(Effect.logWarning(…))`.
- **A defect, or a failure in a fiber nothing waits for, is reported.** Effect 4 has `ErrorReporter` and `Effect.withErrorReporting({ defectsOnly })`, not a `Supervisor`. `reported` in `src/main/services.ts` runs such an effect.

### Branches as tables

- **A branch on a kind is a `Match` table:** `Match.discriminatorsExhaustive('kind')`, or `Match.tagsExhaustive` for errors. A case nobody handles does not compile.
- **`Match.withReturnType<T>()` comes first** when the handlers return literals, or their types widen.
- **A table whose handlers all return `void`**, used as a statement, fails `typescript/strict-void-return`. Build it with `Match.type<T>()` and call it.

### The window: atoms and the registry

- **State is in atoms of `@effect/atom-react`, in one registry** (`src/renderer/registry.ts`). The provider is in `main.tsx`, above `App`, because `App`'s own hooks read it.
- **Every state atom is kept alive** (`keptAtom`). A registry drops an atom's value once nothing reads it.
- **A list from the main process is an `Atom.fn` atom** (`src/renderer/asked-list.ts`). A write asks again and interrupts the request that still runs, so the newest request wins. `askMain` tries a failed request three more times, 1, 2 and 4 s apart.
- **An action is one effect.** A closed dialog fails it with `Cancelled`, a failed request with `RequestFailed`. One place at the edge stops quietly on the first and shows the second in the toast.

### The window: DOM code as effects

- **A listener lives in a scope:** `listen` with `useScoped`. A `ResizeObserver` per view runs in `useLatestRun`, so the next view's observer ends the one before.
- **Work once per frame is `oncePerFrame`:** a `Latch` that a fiber waits on, then a frame.
- **FullCalendar's callbacks and React's layout effects run an effect with `runSync`,** so it still runs at once, in the same order and frame.
- **Kept plain:** the event elements' own listeners, because FullCalendar owns those elements, and the view state the effects read (`focus`, `inView`, `pointerDown` and the like), because plain code reads it too.

### The event store

- **The store is on Effect's SQL client** (`@effect/sql-sqlite-node`, over `node:sqlite`). `SqlClient.make` needs `Reactivity.layer`. Migrations come from `Migrator.fromRecord`, since the app is bundled.
- **No `Effect.runSync` on a query.** The one connection is behind a semaphore, so it fails with `AsyncFiberError` while another fiber holds a transaction.
- **SQLite's own words are in `SqlError`'s `cause`.** Its message is generic, so `StoreFailed` carries the cause's.
- **Rows are decoded one at a time** (`Schema.decodeUnknownOption`). `SqlSchema.findAll` fails the whole read on one bad row.

### Tests

- **A test of an effect is `it.effect`** from `@effect/vitest`. `Effect.flip` checks an error.
- **Time is `TestClock`** from `effect/testing`, never vitest's fake timers: a forked fiber starts on a `setImmediate` that fake timers also hold, so it can wait for a step that never comes.
- **An `it.effect` test starts at 1970.** One whose data is around the real time sets `TestClock.setTime(Date.now())` first. Time that must pass between two steps needs `TestClock.adjust` between them.

### Where lint and Effect meet

- **A helper inside an `Effect.gen`** that uses only the outer function's parameters must move out: `unicorn/consistent-function-scoping` counts the generator as a scope.
- **`registry.update` takes its write type from the callback,** so a string literal widens and needs its type written.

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
- **Since then** the rest moved too: the event store and the problem log, the actions and the undo, the calendar's DOM code, branches as tables, time from `Clock`, named effects and the `Logger`. The `try`, `.catch(` and timer counts in `src` are now zero, and the checks keep them there.

### How to measure again

| Measure | How |
| --- | --- |
| Code, check times, bundle | `nix develop --command bash scripts/measure/code.sh` |
| Cold start and memory | Copy `scripts/measure/cold-start.e2e.ts` to `e2e/zz-measure.e2e.ts`, run `pnpm exec playwright test zz-measure` after `pnpm build`, then delete the copy. Five starts with a signed-in profile of 3,000 events. |
| App size | `pnpm dist:unsigned`, then `du -sh dist/mac-arm64/MyCal.app` and the DMG and `app.asar` sizes |
| Stability | `pnpm exec playwright test --workers=14 --repeat-each 3`, two runs |
