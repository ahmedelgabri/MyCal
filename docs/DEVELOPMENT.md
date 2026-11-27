# Develop

You need Nix with flakes, direnv, and Xcode 26 or later (for the Swift helper and the app icon). Nothing is installed globally: `direnv allow` loads Node and pnpm from `flake.nix`, and Electron downloads into `node_modules` the first time you run the app.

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

| Command                | What it does                                                                     |
| ---------------------- | -------------------------------------------------------------------------------- |
| `pnpm dev`             | Run the app with hot reload                                                      |
| `pnpm start`           | Build and run the production bundle                                              |
| `pnpm dist`            | Build `dist/MyCal-<version>-arm64.dmg`                                           |
| `pnpm mycal -- <args>` | Run the `mycal` command from the last build, against the MyCal that runs         |
| `pnpm test`            | Run unit tests                                                                   |
| `pnpm test:e2e`        | Build, then run end-to-end tests against fake calendar data                      |
| `pnpm test:packaged`   | Start the app from `dist/` and check that its window opens                       |
| `pnpm storybook`       | Show the components by themselves, at localhost:6006                             |
| `pnpm build:storybook` | Build that page into `storybook-static/`                                         |
| `pnpm unused`          | Files, exports and packages nothing uses (knip)                                  |
| `pnpm copies`          | Copied blocks of code (jscpd); see below                                         |
| `pnpm check`           | Types, linters, format check, unused and copied code, and tests, as CI runs them |

`pnpm copies` fails on any block of 5 lines or more that is in two places in `src`, `e2e` or `scripts`. Put the code in one place that both use. A copy kept on purpose goes between `jscpd:ignore-start` and `jscpd:ignore-end` comments, with the reason in the first one; `themes.css` and `motion.css` have the examples.

Notes for coding agents are in [AGENTS.md](../AGENTS.md).

## Things to know while developing

- **Storybook.** New components live in `src/renderer/kit/`, each with a `.stories.tsx` file next to it. A component there is a plain view: it reads the design tokens (`src/renderer/tokens.css`) and its props, not a store or the main process. The toolbar sets the theme, light or dark, the motion and its feel, the sky, the time of day and the side of the sidebar; a story that shows a sky, an hour or the window's sidebar reads the last three with `useStoryLook()` from `.storybook/look.ts`. A theme is a block of token values in `src/renderer/themes.css`; the values in `tokens.css` are the default theme, Classic. [DECISIONS.md](DECISIONS.md) says why.
- **The design mockup.** Storybook opens on "Design/Mockup" (`src/renderer/Design.stories.tsx`, the page in `src/renderer/design/`). It is the spec for the UI, and every picture on it is a story of the kit, drawn with `composeStories`; the page has no data or controls of its own. Overlays stand on it as stills: inside `Still` (`kit/Stage.tsx`) a dialog, popover, menu, list or message draws in the page's flow and leaves the focus and the scroll alone. A state that needs a click or typing, such as an open list, comes from the story's steps (`withSteps` in `kit/overlay-story.ts`): they are the story's `play`, and the mockup runs them in the picture once it scrolls into view. They send plain DOM events, so nothing takes the focus. The stories that draw the calendar stop the clock on Friday 20 November 2026 at 11:18 (`stopClock` in `.storybook/look.ts`), so the same events are past at every visit.
- **A new design.** It starts in plain HTML in `docs/design/drafts.html` ("Design/Drafts" in Storybook), which keeps the CSS and script a draft needs. Once the app has the component, give it a story with the draft's content, put that story on the mockup page in the draft's place, and take the draft out of `drafts.html`.
- **The icon.** Its shapes and each theme's colors are in `src/renderer/app-icon.ts`; the window draws the Dock picture, the logo and the icons in Settings from that file. The files kept in the repo (`resources/brand/`, `build/icon.icns` and the SVGs in `docs/brand/` that the README shows) are drawn from it by `scripts/draw-icon-files.sh`; run it after the drawing or a theme's icon colors change. `build/icon.icon` holds the same shapes as two SVG layers for macOS 26, which draws the dark, clear and tinted styles and their lit edges itself.
- **The name in dev.** `pnpm dev` runs the stock `Electron.app` from `node_modules`, and macOS takes the name in the app switcher (Cmd-Tab) and the menu bar from that program's `Info.plist`. `scripts/name-dev-electron.sh` writes "MyCal" into it before each `pnpm dev`. The stock program is only signed by the linker, with no seal over its files, so this does not break its signature. If the switcher still says "Electron" once, quit and start `pnpm dev` again: macOS keeps the old name for a moment.
- **Calendar access in dev.** Under `pnpm dev`, macOS grants calendar access to the terminal app, not to MyCal. Any process in that terminal can then read your calendars. Revoke it in System Settings, Privacy & Security, Calendars once the packaged app works.
- **Effect's checks in the editor.** `pnpm typecheck` runs `effect-tsgo tsc`: TypeScript 7 with Effect's own checks, such as an Effect that is never run or yielded. An editor shows them when its TypeScript server is `node_modules/.bin/effect-tsgo tsc --lsp --stdio` and is the only one. In Neovim, `.nvim.lua` sets that up when `exrc` is on and Neovim starts in the repo root; `:trust` it once.
- **Panning depends on a FullCalendar internal.** MyCal supplies its own scroll syncer for FullCalendar's pannable time grid ([DECISIONS.md](DECISIONS.md)). Check panning after each FullCalendar update; `e2e/panning.e2e.ts` covers it.
- **"ResizeObserver loop completed with undelivered notifications"** in the console comes from FullCalendar's time grid and is harmless. The end-to-end tests list it as the only allowed page error.

## The EventKit helper

A small Swift helper in `native/eventkit-helper` reads EventKit and prints JSON. You can run it on its own:

```bash
resources/bin/eventkit-helper status
```

Run from a terminal, macOS asks for calendar access for the terminal app, not for MyCal. In `pnpm dev`, the prompt may name Electron instead of MyCal; the packaged app shows MyCal.
