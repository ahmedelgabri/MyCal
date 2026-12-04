# Develop

You need Nix with flakes, direnv, and Xcode 26 or later (for the Swift helper and the app icon). Nothing is installed globally: `direnv allow` loads Node, pnpm and the workflow linters from `flake.nix`, and Electron downloads into `node_modules` the first time you run the app. The backlog script (`scripts/backlog.sh`) also needs `gh`; `jq` comes with macOS.

```bash
direnv allow
```

```bash
pnpm install
```

```bash
pnpm dev
```

MyCal asks for your Google client ID and secret at the first start, as in [Google project](../README.md#google-project). To build them into your own builds instead, put them in `.env.local`:

```bash
MAIN_VITE_GOOGLE_CLIENT_ID=
MAIN_VITE_GOOGLE_CLIENT_SECRET=
```

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run the app with hot reload |
| `pnpm start` | Run the production bundle, without packaging it |
| `pnpm build` | Build the helper, the app and the `mycal` command into `out/` |
| `pnpm mycal -- <args>` | Run the `mycal` command from the last build, against the MyCal that runs |
| `pnpm check` | Everything CI checks on Linux; see below |
| `pnpm test` | Run the unit tests |
| `pnpm test:e2e` | Build, then run the end-to-end tests against stand-ins |
| `pnpm format` | Format every file (oxfmt) |
| `pnpm storybook` | Show the components by themselves, at localhost:6006 |
| `pnpm build:storybook` | Build that page into `storybook-static/` |
| `pnpm dist` | Build `dist/MyCal-<version>-arm64.dmg`; [RELEASING.md](RELEASING.md) has the other packaging commands |
| `pnpm test:packaged` | Start the app from `dist/` and check that its window opens |

The repo uses `jj`, and commit messages follow Conventional Commits: the release notes are made from them. Notes for coding agents are in [AGENTS.md](../AGENTS.md). [ARCHITECTURE.md](ARCHITECTURE.md) says how the parts connect, and [EFFECT.md](EFFECT.md) how Effect is used here.

## What `pnpm check` runs

It runs these in order and stops at the first that fails. It does not build the app and does not run the end-to-end tests.

| Step | What fails it |
| --- | --- |
| `pnpm typecheck` | A type error, in three projects (main, window, end-to-end). It runs `effect-tsgo tsc`: TypeScript 7 with Effect's own checks, such as an Effect that is never run. Plain timers and `try`/`catch` in a generator are errors too; the timer check is off in `e2e/`. |
| `pnpm lint` | oxlint, with type information; every category but style is an error. MyCal's own rules are in `configs/oxlint/rules.mjs`: no `else if`, no doc comment right above another, and no `try` in `src/`. Also: no block nested deeper than two, no `Date.now()` in the main process, and `createHash` in the block engine only in `tag.ts`. |
| `pnpm lint:actions` | `actionlint` and `zizmor` on the workflows. Both come from the Nix shell. |
| `pnpm format:check` | A file that `pnpm format` would change. |
| `pnpm unused` | A file, export or package nothing uses (knip), or a member of an interface that is called or run and that nothing names (`scripts/unused-members.ts`). |
| `pnpm copies` | A block of 5 lines or more that is in two places in `src`, `e2e`, `scripts` or `configs` (jscpd). Put the code in one place that both use. A copy kept on purpose goes between `jscpd:ignore-start` and `jscpd:ignore-end` comments, with the reason in the first one; `themes.css` and `motion.css` have the examples. |
| `pnpm test` | A unit test (vitest), in `src/` and `scripts/`. |

CI runs in UTC. A test of dates can pass on your Mac and fail there, so run `TZ=UTC pnpm check` before a push that touches dates.

## Tests

- **One unit test file:** `pnpm test src/main/engine/engine.test.ts`.
- **End-to-end tests** run the built app. Run `pnpm test:e2e` before a push that changes the app; only the macOS job in CI runs them. For one file after a build: `pnpm exec playwright test panning`.
- **Workers.** Two on a Mac, because the panning tests depend on timing; CI uses three (`--workers=3`).
- **A failed test in CI** leaves a trace. Open it with `pnpm exec playwright show-trace trace.zip`.
- **The outside is faked, the app is not.** Local servers stand in for Google and iCloud, and a fake helper for macOS Calendar; each test has its own profile. [ARCHITECTURE.md](ARCHITECTURE.md#test-mode) says how. What the stand-ins cannot show is in [REAL-ACCOUNT-CHECKS.md](REAL-ACCOUNT-CHECKS.md).
- **A page error fails a test.** The only one allowed is "ResizeObserver loop completed with undelivered notifications", which comes from FullCalendar's time grid and is harmless.

## Things to know while developing

- **Storybook.** New components live in `src/renderer/kit/`, each with a `.stories.tsx` file next to it. A component there is a plain view: it reads the design tokens (`src/renderer/tokens.css`) and its props, not a store or the main process. The toolbar sets the theme, light or dark, the motion and its feel, the sky, the time of day and the side of the sidebar; a story that shows a sky, an hour or the window's sidebar reads the last three with `useStoryLook()` from `.storybook/look.ts`. A theme is a block of token values in `src/renderer/themes.css`; the values in `tokens.css` are the default theme, Classic. [DECISIONS.md](DECISIONS.md) says why.
- **The design mockup.** Storybook opens on "Design/Mockup" (`src/renderer/Design.stories.tsx`, the page in `src/renderer/design/`). It is the spec for the UI, and every picture on it is a story of the kit, drawn with `composeStories`; the page has no data or controls of its own. Overlays stand on it as stills: inside `Still` (`kit/Stage.tsx`) a dialog, popover, menu, list or message draws in the page's flow and leaves the focus and the scroll alone. A state that needs a click or typing, such as an open list, comes from the story's steps (`withSteps` in `kit/overlay-story.ts`): they are the story's `play`, and the mockup runs them in the picture once it scrolls into view. They send plain DOM events, so nothing takes the focus. The stories that draw the calendar stop the clock on Friday 20 November 2026 at 11:18 (`stopClock` in `.storybook/look.ts`), so the same events are past at every visit.
- **A new design.** It starts in plain HTML in `docs/design/drafts.html` ("Design/Drafts" in Storybook), which keeps the CSS and script a draft needs. Once the app has the component, give it a story with the draft's content, put that story on the mockup page in the draft's place, and take the draft out of `drafts.html`.
- **The icon.** Its shapes and each theme's colors are in `src/renderer/app-icon.ts`. Run `scripts/draw-icon-files.sh` after the drawing or a theme's icon colors change; [BRANDING.md](BRANDING.md) says which files it draws.
- **The name in dev.** `pnpm dev` runs the stock `Electron.app` from `node_modules`, and macOS takes the name in the app switcher (Cmd-Tab) and the menu bar from that program's `Info.plist`. `scripts/name-dev-electron.sh` writes "MyCal" into it before each `pnpm dev`. The stock program is only signed by the linker, with no seal over its files, so this does not break its signature. If the switcher still says "Electron" once, quit and start `pnpm dev` again: macOS keeps the old name for a moment.
- **Effect's checks in the editor.** An editor shows Effect's checks when its TypeScript server is `node_modules/.bin/effect-tsgo tsc --lsp --stdio` and is the only one. In Neovim, `.nvim.lua` sets that up when `exrc` is on and Neovim starts in the repo root; `:trust` it once.
- **Panning depends on a FullCalendar internal.** MyCal supplies its own scroll syncer for FullCalendar's pannable time grid ([DECISIONS.md](DECISIONS.md)). Check panning after each FullCalendar update; `e2e/panning.e2e.ts` covers it.

## The native parts

`scripts/build-helper.sh` builds both; `pnpm dev`, `pnpm start` and `pnpm build` run it first.

- **The EventKit helper** (`native/eventkit-helper`, Swift) reads and writes macOS Calendar and prints JSON. You can run it on its own: `resources/bin/eventkit-helper status`.
- **The location module** (`native/location`, Objective-C, built to `resources/bin/location.node`) asks macOS for the Mac's place and searches Apple Maps, from MyCal's own process.

**Calendar access in dev.** Run from a terminal, the helper gets calendar access for the terminal app, not for MyCal, and any process in that terminal can then read your calendars. Under `pnpm dev` the prompt may name Electron. Revoke the access in System Settings, Privacy & Security, Calendars once the packaged app works.
