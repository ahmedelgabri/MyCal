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

| Command                | What it does                                                 |
| ---------------------- | ------------------------------------------------------------ |
| `pnpm dev`             | Run the app with hot reload                                  |
| `pnpm start`           | Build and run the production bundle                          |
| `pnpm dist`            | Build `dist/MyCal-<version>-arm64.dmg`                       |
| `pnpm test`            | Run unit tests                                               |
| `pnpm test:e2e`        | Build, then run end-to-end tests against fake calendar data  |
| `pnpm test:packaged`   | Start the app from `dist/` and check that its window opens   |
| `pnpm storybook`       | Show the components by themselves, at localhost:6006         |
| `pnpm build:storybook` | Build that page into `storybook-static/`                     |
| `pnpm check`           | Types, both linters, format check and tests, as CI runs them |

Notes for coding agents are in [AGENTS.md](../AGENTS.md).

## Things to know while developing

- **Storybook.** New components live in `src/renderer/kit/`, each with a `.stories.tsx` file next to it. A component there is a plain view: it reads the design tokens (`src/renderer/tokens.css`) and its props, not a store or the main process. The toolbar switches the theme, and light and dark. A theme is a block of token values in `src/renderer/themes.css`; the values in `tokens.css` are the default theme, Classic. [DECISIONS.md](DECISIONS.md) says why.
- **Cmd-Tab says "Electron" in dev.** Under `pnpm dev` the app switcher and the menu bar show "Electron". macOS takes that name from the `Info.plist` of the program that runs, which in dev is the stock `Electron.app` in `node_modules`; `app.setName` and `productName` do not change it. The Dock icon is MyCal's, because MyCal sets it while it runs. A packaged build (`pnpm dist`) has its own `Info.plist` and shows MyCal. Changing the file in `node_modules` would fix it, but it breaks that app's signature and comes back at each install, so it is left as it is.
- **Calendar access in dev.** Under `pnpm dev`, macOS grants calendar access to the terminal app, not to MyCal. Any process in that terminal can then read your calendars. Revoke it in System Settings, Privacy & Security, Calendars once the packaged app works.
- **Panning depends on a FullCalendar internal.** MyCal supplies its own scroll syncer for FullCalendar's pannable time grid ([DECISIONS.md](DECISIONS.md)). Check panning after each FullCalendar update; `e2e/panning.e2e.ts` covers it.
- **"ResizeObserver loop completed with undelivered notifications"** in the console comes from FullCalendar's time grid and is harmless. The end-to-end tests list it as the only allowed page error.

## The EventKit helper

A small Swift helper in `native/eventkit-helper` reads EventKit and prints JSON. You can run it on its own:

```bash
resources/bin/eventkit-helper status
```

Run from a terminal, macOS asks for calendar access for the terminal app, not for MyCal. In `pnpm dev`, the prompt may name Electron instead of MyCal; the packaged app shows MyCal.
