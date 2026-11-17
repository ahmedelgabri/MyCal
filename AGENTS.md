# MyCal: notes for coding agents

MyCal is a personal macOS calendar app: Electron, TypeScript, React (with TanStack Query and TanStack Store) around FullCalendar 7, and a Swift EventKit helper. `README.md` explains setup and how it works.

## Where things are

- `docs/STATUS.md`: the plan, by phase. Update it when work is done or the plan changes.
- `docs/FEATURES.md`: what the app does and what is planned, with agreed defaults.
- `docs/DECISIONS.md`: product and architecture choices with their reasons. Add an entry for each new one.

## Working in this repo

- Use the Nix dev shell (`direnv` or `nix develop`). Install nothing globally.
- The repo uses `jj`, not `git`. Make small, atomic commits with Conventional Commits messages.
- `pnpm check` must pass before a commit: types, oxlint, workflow lint, format check and tests.
- Keep the repo free of personal details, such as employers or work machines.
- Add packages as dev dependencies (`pnpm add -D`). Vite bundles everything the app imports into `out/`; electron-builder would also copy every package under `dependencies` into the app, unused.
- No low value tests, don't write them. And if you did, delete them.
- No low value comments, don't write them. And if you did, delete them.

## Tests

- Unit tests (`pnpm test`) cover behavior, not every line.
- End-to-end tests (`pnpm test:e2e`, in `e2e/`) run the real built app with Playwright. **Exception for this project only:** they may fake calendar data. A local server stands in for Google's API and OAuth, and a fake EventKit helper stands in for macOS Calendar. Everything inside MyCal runs for real. This overrides the general "no mocks in end-to-end tests" rule, for MyCal only.
- Test output must be clean. A page error fails an end-to-end test.
