# MyCal on Effect: status

MyCal moved to [Effect](https://effect.website) 4 on 2026-11-22. The work was done on a separate branch and measured against the code before; Ahmed then made it `main`. This file is the record: the plan as it was followed, how to measure, the measures, the findings and the verdict. `docs/DECISIONS.md` has the decision.

## Scope and rules

- **First the main process**, every service in `src/main`. **Then the renderer**: its logic with no DOM on Effect, and its state on `@effect/atom-react` instead of TanStack Store and Query (asked for on 2026-11-22). React components stay React.
- **One service at a time.** After each step `pnpm check` and the end-to-end tests pass, and the step is one commit.
- **The same behavior.** The tests are the contract. A test changes only when it tested how a thing was built, not what it does.
- **Measured against `main`** with the same tools: `scripts/measure/`.

## How to measure

| Measure | How |
| --- | --- |
| Code, check times, bundle | `nix develop --command bash scripts/measure/code.sh` |
| Cold start and memory | Copy `scripts/measure/cold-start.e2e.ts` to `e2e/zz-measure.e2e.ts`, run `pnpm exec playwright test zz-measure` after `pnpm build`, then delete the copy. Five starts with a signed-in profile of 3,000 events. |
| App size | `pnpm dist:unsigned`, then `du -sh dist/mac-arm64/MyCal.app` and the DMG and `app.asar` sizes |
| Stability | `pnpm exec playwright test --workers=14 --repeat-each 3`, two runs |
| Error handling | By hand, per service: which failures are typed, which were unhandled before |

## Baseline: main at `f19bff05` (2026-11-22)

| Measure                      | Value                                                         |
| ---------------------------- | ------------------------------------------------------------- |
| `src/main`                   | 35 files, 5,397 lines; 30 `try`, 14 `.catch(`, 7 `setTimeout` |
| `src/renderer`               | 107 files, 13,283 lines; 23 `try`, 8 `.catch(`                |
| Type-check, lint, unit tests | 0.5 s, 0.4 s, 1.8 s (258 tests)                               |
| Bundle (`out/`)              | main 360 KB, preload 12 KB, renderer 2,964 KB                 |
| App                          | `MyCal.app` 263 MB, DMG 122 MB, `app.asar` 3.3 MB             |
| Cold start, 5 runs           | first window 225–294 ms, first event 712–807 ms               |
| Memory 3 s after start       | 690–701 MB (all processes)                                    |
| End-to-end                   | 141 tests in about 1.9 min                                    |
| Under load                   | 846 of 846 passed (two runs of 423)                           |

## Plan

Each line is one commit or a few. Ticked when done, with what changed in the measures when it matters.

1. [x] Set-up: `effect` as a dev dependency, these notes, the measuring tools.
2. [x] Shared pieces: typed errors (`ApiError`, signed out, sign-in expired, helper failure, offline), the runtime the IPC handlers run effects with. `src/main/errors.ts` (now `src/shared/errors.ts`) has the helper's, the stores', the requests' and the sign-in's errors; the runtime is one `ManagedRuntime` in `ipc.ts`, made in step 12.
3. [x] `macos/eventkit.ts`: `makeEventKit` returns every operation as an effect with `HelperFailed | HelperTimedOut`; a time limit (`timeoutOrElse`) interrupts the run, and the abort signal ends the helper; the watcher is a fiber that restarts on `Schedule.spaced`. `createEventKit` wraps it in Promises until `ipc.ts` moves.
4. [x] `json-file.ts`, `accounts/store.ts`, `google-client.ts`, `blocks.ts` links: their interfaces return effects with `StoreFailed`, `KeychainFailed`, `UnknownAccount` and `InvalidInput`; a `Semaphore` keeps file changes in order, in place of a promise chain. Callers run them with `Effect.runPromise` until they move. The `Codec` stays Promise-based until `ipc.ts` moves; `codecEffects` wraps it.
5. [x] `store/event-store.ts`: stays synchronous. `node:sqlite`'s `DatabaseSync` neither waits nor fails like a file or a request, so effects around each call would only wrap simple code. It becomes a service the others are given when `ipc.ts` turns into layers.
6. [x] `oauth/`: `signIn` and `refreshTokens` return effects. The loopback server is acquired and released in a scope, the code comes through a `Deferred`, and the 5-minute limit is `timeoutOrElse` with `SignInFailed`.
7. [x] `providers/google.ts`: every request is an effect with `ApiError | Offline | BadAnswer`; a rejected `fetch` is `Offline`, JSON that does not parse and answers the pure helpers cannot read are `BadAnswer`.
8. [x] `accounts/service.ts`: effects inside, Promises outside (`Effect.runPromise` per method), so `ipc.ts` and `pending-writes.ts` stay as they are. One token request per account through a `Deferred`; the places that caught everything before catch the whole `Cause`, so a throw from the event store (not on Effect yet) is handled as before.
9. [x] `pending-writes.ts`: the drain is an effect in one shared fiber (`forkDetach`, started at once, joined by every caller while it runs), and a write's outcome (sent, offline, waits, refused) is a value. `perform` stays a Promise for `ipc.ts`; the retry beat stays its `setInterval` until step 12.
10. [x] `feeds/service.ts`, `block-service.ts`, `updates.ts`, `debug-info.ts`: a feed is fetched in one request under `timeoutOrElse` (30 s, `TimedOut`), with `Offline`, `ApiError` and `BadAnswer` (no calendar, over 25 MB); links go through `codecEffects`; each feed's failure is caught by its `Cause`, so the others still show. Blocks use `settleEach`, so the Promise `settle` is gone; the update check is an effect with `fetchCask`. The problem log stays synchronous, like the event store: lines must keep their order and none may be lost at a crash.
11. [x] `notifier.ts`, `alerts.ts`: `makeNotifier` is scoped; each alert is a fiber that sleeps on the `Clock`, forked in that scope and interrupted when a plan drops it; the re-read is its child fiber; plans take turns on a `Semaphore`. `alerts.ts` keeps the scope for MyCal's life and plans again on `Schedule.spaced`. The notifier tests move a `TestClock`, not vitest's fake timers.
12. [x] `ipc.ts`, `index.ts`: services as `Layer`s, timers as scheduled fibers, one runtime. Each service has a key in `services.ts`; `layers.ts` builds them all and chooses test mode's stand-ins in that one place. `ipc.ts` makes one `ManagedRuntime` from that layer, runs every handler through it, starts the timers as fibers of it, and disposes it when MyCal quits, after the 5 s write drain; that ends the timers, the alert fibers and the helper's watcher. The codec, the helper, the account service, the write queue, the block service and the feed service hand effects to `ipc.ts`; their Promise wrappers, `codecEffects`, `createEventKit` and `inTurn` are gone. A defect, or a failure in a fiber nothing waits for, goes to `problems.log` through an `ErrorReporter`. `index.ts` only waits for `registerIpc`.
13. [x] Measure the main process against the baseline (2026-11-22, after step 12):

    | Measure | Main | Effect branch |
    | --- | --- | --- |
    | `src/main` | 35 files, 5,397 lines | 37 files, 6,328 lines (+17%) |
    | `try` / `.catch(` / `setTimeout` | 30 / 14 / 7 | 13 / 3 / 3 |
    | Type-check, lint, unit tests | 0.5 s, 0.4 s, 1.8 s (258) | 0.5 s, 0.5 s, 2.4 s (262) |
    | Main bundle | 360 KB | 708 KB (the Effect library) |
    | App, DMG, `app.asar` | 263 MB, 122 MB, 3.3 MB | 263 MB, 122 MB, 3.6 MB |
    | Cold start: window, first event | 225–294 ms, 712–807 ms | 237–247 ms, 729–740 ms |
    | Memory 3 s after start | 690–701 MB | 690–692 MB |
    | Under load | 846 of 846 | 2,159 of 2,160 (one `google-setup.e2e.ts:24` time-out; 40 of 40 alone) |

    New behavior: typed errors on every main-process failure; time limits end the helper and the fetch they limit; dead fibers are written to `problems.log` instead of only the console.

14. [x] Renderer: its state on `@effect/atom-react` 4.1.5 in place of TanStack Store and TanStack Query, which are gone. Every atom is in one registry (`registry.ts`); `main.tsx` puts it in `RegistryContext` above `App`, components read atoms with `useAtomValue` and `useAtom`, and the code that steers the window uses `registry.get`, `set`, `update` and `subscribe`.
    - Stores to atoms: the settings (`settings.ts`; `onChange` with the changed keys and `REDRAWS` stay as they were), the toast, the sync status, the sidebar peek, the refresh, the shown dates, the mini month, the popover, the open popups, and the sidebar's hidden, collapsed and ordered calendars and event errors.
    - Queries to atoms: the accounts, Mac calendars and links are `Atom.fn` atoms (`asked-list.ts`): writing `Option.none()` asks the main process, `Option.some(list)` keeps a list another answer brought (`setMacCalendars`). Each write interrupts the request that still runs, so `askAgain` is a write and a wait (`AtomRegistry.getResult` with `suspendOnWaiting`), and its test is the same. The version and the Google project are effect atoms; Settings asks for the project again when it opens, after its setup, and when the window comes back into view, as the query did.
    - Kept plain at first: `calendar-events.ts`, `event-actions.ts`, `pending-delete.ts`. See the findings, and #219, which moves them.

15. [x] Measure everything against the baseline, and write the verdict (below).

## Effect 4 notes

Effect 4 differs from 3 in names; check the installed types (`node_modules/effect/dist/*.d.ts`) before using an API.

- Services: `Context.Service<Self, Shape>()("Key")` (a class) or `Context.Service<Shape>("Key")`.
- Layers: `Layer.succeed`, `Layer.sync`, `Layer.effect`, `Layer.provide`, `Layer.mergeAll`.
- Errors: `Data.TaggedError("Tag")<{ … }>`.
- Running from IPC and Electron callbacks: `ManagedRuntime`.
- `Effect.callback(register(resume, signal))` replaces `new Promise`; the `AbortSignal` fires on interruption, and Node's `execFile` and `spawn` take it to end the child.
- `Effect.timeoutOrElse({ duration, orElse })` for a time limit with a typed error of our own; `Effect.timeout` fails with `Cause.TimeoutError`.
- `Effect.repeat({ while, schedule })`, `Schedule.spaced(ms)`.
- `Effect.try({ try, catch })` is exported as `try`.
- `Semaphore.makeUnsafe(1)` and `semaphore.withPermit(effect)`.
- Tests: `it.effect(name, () => Effect.gen(...))` from `@effect/vitest`; `Effect.flip` to check an error; `Effect.all([...], { concurrency: 'unbounded' })`.

## Findings so far

- **Lint and Effect.** Effect's typed errors are classes, and the repo allowed one class per file. That rule is now off on main (#208). The errors are kept together in `src/main/errors.ts` (now `src/shared/errors.ts`).
- **Tests as effects.** `@effect/vitest` 4.1.5 is added. The lint rule for `expect` outside a test is told about `it.effect`. An error is checked by its class (`toBeInstanceOf`), since `_tag` trips the underscore rule.
- **Typed errors over IPC.** Electron sends a failed handler's error as `error.toString()`, which starts with the class name. A tagged error's name is its tag, so the window showed `ApiError: …` where it showed the message before. The renderer's `errorText` now drops any class name, not only `Error`.
- **Moving step by step works.** A service gets an Effect core and keeps a Promise wrapper (`Effect.runPromise`) for its callers, so every step keeps all tests passing.
- **One run at a time with a shared fiber.** The write queue keeps the running drain's fiber and starts a new one only when `pollUnsafe()` says it ended. Clearing the field in an `ensuring` would not do: a drain that ends at once, as with an empty queue, clears it before it is set, and then every later drain joins that ended fiber.
- **Timers on Effect's clock.** The live `Clock` sleeps with `setTimeout`, so alerts come at the same times. But a forked fiber starts on the scheduler's `setImmediate`, which vitest's fake timers also hold, so an effect under fake timers can wait for a timer step that never comes. The notifier tests therefore use `TestClock` from `effect/testing`, which `it.effect` provides: `TestClock.setTime` wakes each sleep in turn and waits until the woken fibers are idle, so a re-read ends before the alert after it.
- **Lint and `Effect.map`.** `array-callback-return` takes `Effect.map(f)` for an array's `map`, so a callback that returns nothing fails it. Side effects go in `Effect.flatMap(() => Effect.sync(…))` or a generator.
- **Synchronous code on Effect.** Kept plain at first (steps 5 and 10) as "little gain"; #221 moved both, for typed failures and a rollback on every path.
- **Same words for the same failure, at first.** A feed that took too long kept saying "The operation was aborted due to timeout", the words `fetch` used for its own limit. #219 changed them to "The link did not answer within 30 seconds."
- **Services that need each other.** The account service tells the write queue to send when an account answers again, and the alerts to plan again when events change; both of those need the account service. Layers cannot depend on each other in a circle, so a small hub of signals (`Signals` in `services.ts`) stands between: a service emits, `ipc.ts` listens and reacts, as the callbacks did. Its listeners run at once on purpose: a `PubSub` would hand each signal to a fiber a moment later.
- **`Effect.repeat` runs at once; `Effect.schedule` waits first.** `setInterval` waits first, so the timers use `Effect.schedule` with `Schedule.spaced`. Each tick runs in a detached fiber, so a slow tick does not push the next one back, and stopping a beat (a new link refresh setting, or the quit) does not cut off a fetch that runs, as `clearInterval` did not.
- **Disposing a `ManagedRuntime` ends what it started.** It interrupts and waits for every fiber started with its `runFork` and `runPromise`, so the timers need no list of their own; a fiber forked detached from them is not ended. After it, every run fails with "ManagedRuntime disposed", and it must not be disposed from inside one of its own fibers.
- **Defects to problems.log.** Effect 4 has no `Supervisor`; it has `ErrorReporter` and `Effect.withErrorReporting({ defectsOnly })`. The reporter layer is provided under every service layer, so fibers forked while the services are built, such as the alert timers, carry it as well as every fiber the runtime runs. A fiber started with plain `Effect.runFork` does not, which is one more reason none is left in the services.
- **The same rejection over IPC.** `runPromise` rejects with the original error, also for a defect, so the window shows what it showed before. Checks that threw at once, such as an empty name for a calendar from a link, now fail with `InvalidInput`; otherwise they would count as defects and fill `problems.log`.
- **An effect that runs again must read the time when it runs.** `fillStore(now = new Date())` fixed today when the effect was made, and a timer runs the same effect for days. Today is now read inside `Effect.suspend`.
- **Lint and generators.** `unicorn/consistent-function-scoping` counts an `Effect.gen` generator as a scope: a helper in it that uses only the outer function's parameters must move out.
- **Atoms are dropped when nobody reads them.** A registry removes an atom's value once no component or other atom uses it, so every state atom is `Atom.keepAlive` (`keptAtom` in `registry.ts`). A TanStack store kept its value without that.
- **Hooks read the registry from React context.** `App`'s own hooks run above anything `App` renders, so the provider is in `main.tsx`. TanStack Store needed no provider; the popups and the popover render inside `App` and see the same registry.
- **A refresh that interrupts.** TanStack Query needed `askAgain` to choose between `client.query` and `refetchQueries` so a running request was not reused. An `Atom.fn` write interrupts the running request's fiber, so the newest request wins without a check, and every waiting caller gets its answer.
- **TanStack Query's defaults, made by hand.** A failed request is made up to three times more, 1, 2 and 4 s apart (`askMain`, with `Effect.retry`). The Google project is asked for again when Settings opens and when the window comes back into view (`Atom.refreshOnWindowFocus`). Gone: TanStack held a request back while the browser said it was offline, and asked for the Google project again when the connection came back; the main process needs no connection to answer. A `useQuery` asked when a component first read it; `Atom.fn` waits for a write, so the lists are asked for by the start in `main.tsx` alone, which asked for them already.
- **What else changed.** A list given with `setMacCalendars` interrupts a Mac calendars request that still runs; with TanStack that older answer came later and replaced it.
- **Types and lint.** `registry.update` takes its write type from the callback, so a string literal widened and needed the type (`SyncStatus`). `Atom.map(list, f)` trips `unicorn/no-array-callback-reference`, like `Effect.map`; `Atom.make((get) => …)` does the same.
- **Little gain for the event feed, the actions and the undo.** The event feed's fetches overlap, and only the newest fills the cache, but each older one must still answer FullCalendar, so interrupting it, which is what Effect offers, would break it; a counter stays. The actions are a row of dialogs and one request each, with one `try`. The undo is one timer and one cancel; a fiber with `Effect.sleep` and `interruptUnsafe` would be the same code with a runtime around it.
- **The actions and the undo on Effect (#219).** Each action is one effect: a closed dialog fails it with `Cancelled`, a failed request with `RequestFailed`, and one place at the edge stops quietly on the first and shows the second in the toast. The `if (answer === null) return` after each dialog is gone, and a drag is put back with one `tapError` for both. Blocks on several calendars are an `Effect.forEach`. The undo's timer is a fiber that sleeps; undo interrupts it. The actions keep a Promise face for the menus and React, as the services do for Electron.
- **Timers in the window (#219).** The toast's timer runs in `runLatest`, a `FiberHandle` runner where each effect interrupts the one before. The sky's clock is an atom that ticks in a fiber and stops when nothing reads it; the update check is a stream atom that the banner reads only while Settings allows it. The two timers kept plain then, a `setTimeout(0)` after a pointer release and a popup's removal, are fibers since #224.
- **Bugs the second round found (#219).** `isOffline` also took any `TypeError` as "no connection", for code that called `fetch` before the move. After it every request turned that `TypeError` into `Offline`, so the only ones left were bugs, and a write that hit one stayed at the head of the queue for good. Stored settings were spread over the defaults with no check; a value of the wrong type reached the app. `events.db` was never closed at quit.
- **Settings from a `Schema`.** `Settings` is derived from a `Schema.Struct`, and each stored setting is decoded on its own, so one bad value falls back to its default and leaves the rest.
- **Typed errors reach the window.** Electron's `contextBridge` copies an error with its message only: its class and fields are lost, so a tagged error cannot be rebuilt in the preload. So a failed handler answers `{ ok: false, error }` with the tag and fields as data, and the window rebuilds the class for its message (`calendar` in `calendar-api.ts`). The errors moved to `src/shared/errors.ts` for that.
- **Checked arguments (#219).** Each request's arguments are decoded with a `Schema` before its handler runs. The shared types the window sends are now derived from those schemas, so their fields became `readonly`; the two places that built a repeat rule by setting its fields one by one now build it from parts.
- **The event store and the problem log on Effect (#221).** They stay synchronous inside, run with `Effect.try`, but every store method now fails with `StoreFailed` instead of throwing, and its three transactions are one `acquireUseRelease` that rolls back on a failure or an interruption. A store failure in a window request reaches the window typed, and `handle` still writes it to `problems.log`, as it was when it threw. The problem log's file access runs with `runSync`, so its lines keep their order.
- **The event store on Effect's SQL client (#223).** `@effect/sql-sqlite-node` 4.1.5 wraps the same `node:sqlite` driver; its `SqlClient`, `Migrator` and `SqlError` are in `effect/sql/*`, and `make` needs `Reactivity.layer` from `effect/reactivity/Reactivity`. Migrations come from `Migrator.fromRecord`, since the app is bundled. The client turns on WAL and a 5 s busy timeout itself, and starts transactions with `BEGIN IMMEDIATE`. Its one connection is behind a semaphore, so `Effect.runSync` on a query fails with `AsyncFiberError` while another fiber holds a transaction; the write queue's `keep` and the start's read of the link setting no longer use `runSync`. `SqlError`'s own message is generic ("Failed to execute statement"); SQLite's words are in its `cause`, so `StoreFailed` carries those, as before. `SqlSchema.findAll` fails the whole read on one bad row, so rows are decoded one at a time with `Schema.decodeUnknownOption`.
- **The calendar's DOM code on Effect (#224).** Panning, the month and year scrolls and the calendar's pointer release listen with `listen` in a scope (`useScoped`); the scroll syncer's listeners live in a scope per group of scrollers, closed when FullCalendar hands it another. The grid sizes are followed by a `ResizeObserver` per view, run in `useLatestRun`, so the next view's observer ends the one before. The all-day fit and the overlap layout ask for their work with `oncePerFrame`: a `Latch` that a fiber waits on, then a frame; asks until that frame are one, and an ask made before the fiber starts waits for it. The release's `setTimeout(0)` is `Effect.sleep(0)` in a fiber of the component's scope. The story window waits for the calendar's first report in a `Deferred`, with a 5 s limit that throws in the story. The steering's place and move functions (the panning's, the month's and the year's `place`, `show`, `goTo`, `step`, the view switch, the grid sizes' `measure` and `watch`) return effects and are composed as effects. FullCalendar's callbacks, React's layout effects and the `CalendarHandle` methods run them with `runSync` where they called them before, so they still run at once, in the same order and frame; a `flushSync` inside one can run another `runSync` from a FullCalendar callback, and Effect allows that. Kept plain: the event elements' own listeners (FullCalendar owns those elements), and the view state and flags the effects read (`focus`, `focusOffset`, `inView`, `weekStart`, `shownView`, `pointerDown`, `started`, `changing`, the scroll syncer's `mouseIsDown` and `lastWheel`): plain code reads them too, and a `Ref` would add nothing to one synchronous run.
- **Branches as tables (#268).** A branch on a kind is `Match.discriminatorsExhaustive('kind')`, or `Match.tagsExhaustive` for errors: a case nobody handles does not compile. `Match.withReturnType<T>()` comes first when the handlers return literals, or their types widen. A table whose handlers all return `void`, used as a statement, fails `typescript/strict-void-return`; build it with `Match.type<T>()` and call it. The linter forbids `else if` (a rule of MyCal's own, in `configs/oxlint/rules.mjs`) and blocks nested deeper than two.
- **Time from `Clock` (#270).** The main process reads `Clock.currentTimeMillis`, so `TestClock` moves the time for a whole test. An `it.effect` test starts at 1970: one whose data is around the real time sets `TestClock.setTime(Date.now())` first. A check that needs time to pass between two steps needs `TestClock.adjust` between them.
- **Named effects (#271).** `Effect.fn('area.name')` for a function and `Effect.withSpan('area.name')` for a value each add a frame to a failure's stack, and the reporter writes those names to `problems.log`. `Effect.fn(…)(…)()` called at once is flagged by Effect's checker (`effectFnIife`): a value uses `Effect.gen` with `withSpan`. A parameter with a default value needs its type written out inside `Effect.fn`, or it is `any`. A method of a service object keeps the parameter types of its interface inside `Effect.fn`. A generator inside a wrapper (a lock, a transaction, `Layer.effect`) gets its name with `withSpan` on the wrapper. Each IPC handler is named `ipc.<request>` once, in `handle`. A generator with no name of its own is inside a named effect.
- **Problems through the `Logger` (#272).** `Effect.logWarning` replaces the `ProblemLog` object that was passed to the engine and the stores. `logProblems` is a `Logger.layer` that writes warnings and errors to `problems.log`; given without `mergeWithExisting`, it replaces the console logger. A plain callback logs with `background(Effect.logWarning(…))`.
- **Bundle.** The renderer grew from 2,964 KB to 3,372 KB: Effect's runtime, which TanStack's two libraries did not need.

## Log

- 2026-11-22: branch made from `f19bff05`; baseline measured; `effect@4.1.5` added.
- 2026-11-22: the macOS helper on Effect. `pnpm check` and 141 of 141 end-to-end tests pass.
- 2026-11-22: rebased on main (invitation delete, current-time line, sunrise switch fixes). The file stores on Effect. 258 unit and 144 end-to-end tests pass.
- 2026-11-22: OAuth, the Google provider and the account service on Effect. 259 unit and 144 end-to-end tests pass.
- 2026-11-22: the write queue, feeds, blocks, the update check, the problem log and the alerts on Effect. 260 unit and 144 end-to-end tests pass.
- 2026-11-22: the services as layers, one runtime, timers as fibers, defects in `problems.log` (steps 2 and 12). 262 unit and 144 end-to-end tests pass, and the unsigned packaged app starts with an empty profile.
- 2026-11-22: the renderer's state on `@effect/atom-react`; TanStack Store and Query removed (step 14). 262 unit and 144 end-to-end tests pass, and Storybook builds.

## Verdict (2026-11-22)

Measured on the same Mac, main and the branch one after the other.

| Measure | Main | Effect branch |
| --- | --- | --- |
| `src/main` | 5,397 lines | 6,328 lines (+17%) |
| `src/renderer` | 13,283 lines | 13,351 lines (+0.5%) |
| `try` / `.catch(` / `setTimeout` in `src/main` | 30 / 14 / 7 | 13 / 3 / 3 |
| Bundles: main, renderer | 360 KB, 2,964 KB | 708 KB, 3,372 KB |
| App, DMG, `app.asar` | 263 MB, 122 MB, 3.3 MB | 263 MB, 122 MB, 4.0 MB |
| Cold start, 3,000 events: window, first event | 234–254 ms, 721–745 ms | 243–283 ms, 763–816 ms (+60 ms) |
| Memory 3 s after start | 687–693 MB | 686–718 MB |
| Unit tests, time | 258, 1.8 s | 262, 2.4 s |
| Under load, three runs each (1,296) | 2 failed | 3 failed (the same flaky year test as main's) |

**What Effect gave**

- Every main-process failure has a type, and a function's type says which failures it can have.
- Order and sharing are library tools: a `Semaphore` for file writes and alert plans, a `Deferred` per account for token refreshes, one shared fiber for the write-queue drain.
- Resources close on every path: the sign-in server, the Calendar watcher, the timers, at quit too.
- Failures nobody saw (a timer tick, a background task) are written to `problems.log`.
- Time in tests: the notifier runs on `TestClock`.
- In the renderer, one registry for all state; a new ask for a list interrupts an old one.

**What it did not give**

- No bug that existed before was found by the migration. One regression it caused (class names in error messages) was caught before commit.
- No change you see in the app, its speed, memory or size, except the slower start below.

**What it cost**

- 17% more main-process code; bundles 350 KB (main) and 408 KB (renderer) larger.
- About 60 ms more to the first event at a cold start, from the renderer step (likely the larger bundle; not profiled).
- A new style with a learning curve; Effect 4 renamed much of 3; atom-react and Effect's atoms are marked unstable in 4.1.5.
- Friction with the lint rules, a signal hub to break a cycle between services, and Promise wrappers wherever the code meets Electron.

**Recommendation**

Keep `main` as it is. If anything is taken from this branch, take the main process (typed errors, scoped resources, timers as fibers, logged defects), where the gain is real and the cost is code size, not speed. Leave the renderer on TanStack: atom-react cost start time and an unstable API for little gain over what TanStack already gave.
