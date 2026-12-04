# MyCal: notes for coding agents

MyCal is a personal macOS calendar app: Electron, TypeScript, React (with @effect/atom-react for state) around FullCalendar 7, Effect in the main process, and a Swift EventKit helper. `README.md` is for people who install and use it; `docs/ARCHITECTURE.md`, `docs/DEVELOPMENT.md` and `docs/RELEASING.md` say how it is built, run and released.

## Where things are

- The backlog is the GitHub project [MyCal](https://github.com/users/ahmedelgabri/projects/2), not a file. Each item is an issue with a **Phase** and a **Status**: Todo, In Progress, Done, Undecided for what is put off, or Won't do for what was decided against. Work on Todo items only. `docs/STATUS.md` says how to read and change it with `gh` and `scripts/backlog.sh`. Before you start work on an item, set its Status to In Progress (`scripts/backlog.sh N Status "In Progress"`); work that has no item yet gets one first. When you finish an item, close its issue and set its Status to Done.
- `docs/FEATURES.md`: what the app does and what is planned, with agreed defaults.
- `docs/REAL-ACCOUNT-CHECKS.md`: what to try by hand with real accounts, because the end-to-end tests use stand-ins. Add a line for each feature that talks to Google or macOS.
- `docs/DECISIONS.md`: product and architecture choices with their reasons. Add an entry for each new one.

## Working in this repo

- Use the Nix dev shell (`direnv` or `nix develop`). Install nothing globally.
- The repo uses `jj`, not `git`. Make small, atomic commits with Conventional Commits messages.
- `pnpm check` must pass before a commit: types with Effect's checks (`effect-tsgo tsc`), oxlint with MyCal's own rules (`configs/oxlint/rules.mjs`), workflow lint, format check, unused code (knip for files and exports, `scripts/unused-members.ts` for members of an interface), copied code (jscpd) and tests.
- Keep the repo free of personal details, such as employers or work machines.
- Add packages as dev dependencies (`pnpm add -D`). Vite bundles everything the app imports into `out/`; electron-builder would also copy every package under `dependencies` into the app, unused.
- In the renderer, code that touches the DOM is React: a component or a hook, with refs and effects. Plain modules are for logic with no DOM. `docs/DECISIONS.md` has the exceptions.
- Write async work, failures and timers with Effect: no `async`/`await`, `.then`, `try`/`catch` or plain timers. A Promise stays only where a library or Electron asks for one, and `Effect.tryPromise` wraps it. Code nearby that breaks a rule is no reason to copy it: fix it, or ask. The checks fail on `try`, on plain timers and, in the main process, on `Date.now()`.
- In the main process, give an effect a name, as `area.name`: `Effect.fn('engine.verify')(function* (…) {…})` for a function, `.pipe(Effect.withSpan('engine.pass'))` for a value. A failure in `problems.log` then says which effects it came through. Read the time with `Clock`, not `Date.now()`. Note a problem for the debug report with `Effect.logWarning`; a logger writes it to `problems.log`.
- Branch flat. A precondition is a guard with an early return. A branch on a kind (`kind`, `_tag`, a closed set of strings) is a table with Effect's `Match`, exhaustive where the set is closed. A loop body with branches is a named function for one item. The linter fails on `else if` and on blocks nested deeper than two.
- Before a push, review the commits to push for reuse, simplicity, wasted work and depth (`/simplify` in Claude Code), and fix what it finds. The tools cannot see a parameter that always has one value, a second copy of a small rule, or work done in the wrong layer.
- A new rule that one check of the syntax can enforce is a rule in `configs/oxlint/rules.mjs`, not a script and not a sentence here.
- No low value tests, don't write them. And if you did, delete them.
- No low value comments, don't write them. And if you did, delete them.

## Tests

- Unit tests (`pnpm test`) cover behavior, not every line.
- End-to-end tests (`pnpm test:e2e`, in `e2e/`) run the real built app with Playwright. **Exception for this project only:** they may fake calendar data. Local servers stand in for Google's API, Google OAuth, and iCloud CalDAV. A fake EventKit helper stands in for macOS Calendar. Everything inside MyCal runs for real. This overrides the general "no mocks in end-to-end tests" rule, for MyCal only.
- Test output must be clean. A page error fails an end-to-end test.
