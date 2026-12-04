# MyCal: notes for coding agents

MyCal is a personal macOS calendar app: Electron, TypeScript, React around FullCalendar 7, Effect in the main process and in the window (with `@effect/atom-react` for state), and a Swift EventKit helper. `README.md` is for people who install and use it.

## Where things are

- **The backlog** is the GitHub project [MyCal](https://github.com/users/ahmedelgabri/projects/2), not a file. Work on Todo items only; work that has no item yet gets one first. Set an item to In Progress before you start (`scripts/backlog.sh N Status "In Progress"`). When you finish, close its issue and set it to Done. `docs/BACKLOG.md` has the rest.
- `docs/ARCHITECTURE.md`: the parts and how they connect.
- `docs/DEVELOPMENT.md`: how to run, check and test. `docs/RELEASING.md`: how it is built, signed and released.
- `docs/EFFECT.md`: how Effect is used here, with the details of the rules below.
- `docs/FEATURES.md`: what the app does and what is planned.
- `docs/DECISIONS.md`: product and architecture choices with their reasons. Add an entry for each new one.
- `docs/REAL-ACCOUNT-CHECKS.md`: what to try by hand with real accounts, because the end-to-end tests use stand-ins. Add a line for each feature that talks to Google, iCloud or macOS.

## Working in this repo

- Use the Nix dev shell (`direnv` or `nix develop`). Install nothing globally.
- The repo uses `jj`, not `git`. Make small, atomic commits with Conventional Commits messages; the release notes are made from them.
- `pnpm check` must pass before a commit. `docs/DEVELOPMENT.md` says what it runs.
- Before a push, review the commits to push for reuse, simplicity, wasted work and depth (`/simplify` in Claude Code), and fix what it finds. The tools cannot see a parameter that always has one value, a second copy of a small rule, or work done in the wrong layer.
- Keep the repo free of personal details, such as employers or work machines.
- Add packages as dev dependencies (`pnpm add -D`). Vite bundles everything the app imports into `out/`; electron-builder would also copy every package under `dependencies` into the app, unused.

## How the code is written

- **Effect, in `src/`.** Write async work, failures and timers with Effect: no `async`/`await`, `.then`, `try`/`catch` or plain timers. A Promise stays only where Electron or a library asks for one; the function that hands it over is `async`, and `Effect.tryPromise` wraps one that comes in. The checks fail on `try`, on plain timers and, in the main process, on `Date.now()`: read the time with `Clock`.
- **Names.** In the main process, give an effect a name, as `area.name`: `Effect.fn('engine.verify')(function* (…) {…})` for a function, `.pipe(Effect.withSpan('engine.pass'))` for a value. A failure in `problems.log` then says which effects it came through. Note a problem for the debug report with `Effect.logWarning`.
- **Branch flat.** A precondition is a guard with an early return. A branch on a kind (`kind`, `_tag`, a closed set of strings) is a table with Effect's `Match`, exhaustive where the set is closed. A loop body with branches is a named function for one item. The linter fails on `else if` and on blocks nested deeper than two.
- **DOM code is React.** In the window, code that touches the DOM is a component or a hook, with refs and effects. Plain modules are for logic with no DOM. `docs/EFFECT.md` lists what stays plain.
- **A new rule** that one check of one file can enforce is a rule in `configs/oxlint/rules.mjs`, not a script and not a sentence here.
- Code nearby that breaks a rule is no reason to copy it: fix it, or ask.
- Write no low-value tests or comments. Delete any you wrote.

## Tests

- Unit tests (`pnpm test`) cover behavior, not every line.
- End-to-end tests (`pnpm test:e2e`, in `e2e/`) run the real built app with Playwright. **Exception for this project only:** they may fake calendar data. Local servers stand in for Google's API, Google OAuth, and iCloud CalDAV. A fake EventKit helper stands in for macOS Calendar. Everything inside MyCal runs for real. This overrides the general "no mocks in end-to-end tests" rule, for MyCal only.
- Test output must be clean. A page error fails an end-to-end test.
