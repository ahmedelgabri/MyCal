# MyCal on Effect: status

This branch (`effect`, jj workspace `../calendar-effect`) rewrites MyCal with [Effect](https://effect.website) 4, to measure whether it is worth it. It never goes to `main` unless Ahmed decides so. It is pushed only when he asks.

## Scope and rules

- **First the main process**, every service in `src/main`. **Then the renderer's logic** with no DOM: the event feed, the lists, the actions. React components stay React.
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
2. [ ] Shared pieces: typed errors (`ApiError`, signed out, sign-in expired, helper failure, offline), the runtime the IPC handlers run effects with. Started: `src/main/errors.ts` has the helper's, the stores', the requests' and the sign-in's errors; the runtime comes with `ipc.ts`.
3. [x] `macos/eventkit.ts`: `makeEventKit` returns every operation as an effect with `HelperFailed | HelperTimedOut`; a time limit (`timeoutOrElse`) interrupts the run, and the abort signal ends the helper; the watcher is a fiber that restarts on `Schedule.spaced`. `createEventKit` wraps it in Promises until `ipc.ts` moves.
4. [x] `json-file.ts`, `accounts/store.ts`, `google-client.ts`, `blocks.ts` links: their interfaces return effects with `StoreFailed`, `KeychainFailed`, `UnknownAccount` and `InvalidInput`; a `Semaphore` keeps file changes in order, in place of a promise chain. Callers run them with `Effect.runPromise` until they move. The `Codec` stays Promise-based until `ipc.ts` moves; `codecEffects` wraps it.
5. [x] `store/event-store.ts`: stays synchronous. `node:sqlite`'s `DatabaseSync` neither waits nor fails like a file or a request, so effects around each call would only wrap simple code. It becomes a service the others are given when `ipc.ts` turns into layers.
6. [x] `oauth/`: `signIn` and `refreshTokens` return effects. The loopback server is acquired and released in a scope, the code comes through a `Deferred`, and the 5-minute limit is `timeoutOrElse` with `SignInFailed`.
7. [x] `providers/google.ts`: every request is an effect with `ApiError | Offline | BadAnswer`; a rejected `fetch` is `Offline`, JSON that does not parse and answers the pure helpers cannot read are `BadAnswer`.
8. [x] `accounts/service.ts`: effects inside, Promises outside (`Effect.runPromise` per method), so `ipc.ts` and `pending-writes.ts` stay as they are. One token request per account through a `Deferred`; the places that caught everything before catch the whole `Cause`, so a throw from the event store (not on Effect yet) is handled as before.
9. [ ] `pending-writes.ts`: the queue and its drain, retries on a `Schedule`.
10. [ ] `feeds/`, `block-service.ts`, `updates.ts`, `debug-info.ts`.
11. [ ] `notifier.ts`, `alerts.ts`: alert timers as fibers.
12. [ ] `ipc.ts`, `index.ts`: services as `Layer`s, timers as scheduled fibers, one runtime.
13. [ ] Measure the main process against the baseline.
14. [ ] Renderer logic: `calendar-events.ts`, `sources.ts`, `event-actions.ts`, `pending-delete.ts`.
15. [ ] Measure everything against the baseline, and write the verdict.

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

- **Lint and Effect.** Effect's typed errors are classes, and the repo allowed one class per file. That rule is now off on main (#208). The errors are kept together in `src/main/errors.ts`.
- **Tests as effects.** `@effect/vitest` 4.1.5 is added. The lint rule for `expect` outside a test is told about `it.effect`. An error is checked by its class (`toBeInstanceOf`), since `_tag` trips the underscore rule.
- **Typed errors over IPC.** Electron sends a failed handler's error as `error.toString()`, which starts with the class name. A tagged error's name is its tag, so the window showed `ApiError: …` where it showed the message before. The renderer's `errorText` now drops any class name, not only `Error`.
- **Moving step by step works.** A service gets an Effect core and keeps a Promise wrapper (`Effect.runPromise`) for its callers, so every step keeps all tests passing.

## Log

- 2026-11-22: branch made from `f19bff05`; baseline measured; `effect@4.1.5` added.
- 2026-11-22: the macOS helper on Effect. `pnpm check` and 141 of 141 end-to-end tests pass.
- 2026-11-22: rebased on main (invitation delete, current-time line, sunrise switch fixes). The file stores on Effect. 258 unit and 144 end-to-end tests pass.
- 2026-11-22: OAuth, the Google provider and the account service on Effect. 259 unit and 144 end-to-end tests pass.
