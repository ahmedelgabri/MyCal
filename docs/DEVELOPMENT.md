# Develop

You need Nix with flakes, direnv, and Xcode 26 or later (for the Swift helper and the app icon).

```bash
direnv allow
```

```bash
pnpm install
```

```bash
pnpm dev
```

MyCal asks for your Google client ID and secret at the first start, as in [Google setup](GOOGLE.md). To build them into your own builds instead, put them in `.env.local`:

```bash
MAIN_VITE_GOOGLE_CLIENT_ID=
MAIN_VITE_GOOGLE_CLIENT_SECRET=
```

`package.json` lists the scripts. `pnpm check` runs every check; its parts are the `check` script.

## Things to know while developing

- **A copy kept on purpose.** The copy check fails on a block that is in two places. Put the code in one place that both use. A copy kept on purpose goes between `jscpd:ignore-start` and `jscpd:ignore-end` comments, with the reason in the first one; `themes.css` and `motion.css` have the examples.
- **Time zones.** `pnpm test` runs the unit tests twice, in this Mac's time zone and in UTC, because CI runs in UTC.
- **End-to-end tests.** Run `pnpm test:e2e` before a push that changes the app; only the macOS job in CI runs them.
- **Website.** `pnpm site` runs the homepage at `/MyCal/`. It shares the “Site/Marketing” story and its fictional events. Run `pnpm exec playwright install chromium` once, then `pnpm test:site` to check the production build.
- **GitHub Pages.** `pnpm build:pages` puts the homepage and Storybook in `site/dist/`. Run `pnpm preview:site` and open `/MyCal/` and `/MyCal/storybook/` on the preview server. The Pages workflow runs the Chromium tests against this build before deploying from public `main`.
- **Storybook.** A new component goes in `src/renderer/kit/` and gets a `.stories.tsx` file next to it. It reads the design tokens and its props, not a store or the main process.
- **The design mockup.** Storybook opens on "Design/Mockup" (`src/renderer/Design.stories.tsx`). It is the spec for the UI.
- **A new design.** It starts in plain HTML in `docs/design/drafts.html` ("Design/Drafts" in Storybook). Once the app has the component, give it a story with the draft's content, put that story on the mockup page in the draft's place, and take the draft out of `drafts.html`.
- **The icon.** Run `scripts/draw-icon-files.sh` after the drawing or a theme's icon colors change; [BRANDING.md](BRANDING.md) says which files it draws.
- **The name in dev.** If the app switcher still says "Electron" after `pnpm dev` starts, quit and start `pnpm dev` again: macOS keeps the old name for a moment.
- **Panning depends on a FullCalendar internal.** MyCal supplies its own scroll syncer for FullCalendar's pannable time grid ([DECISIONS.md](DECISIONS.md)). Check panning after each FullCalendar update; `e2e/panning.e2e.ts` covers it.
- **Calendar access in dev.** Run from a terminal, the EventKit helper gets calendar access for the terminal app, not for MyCal, and any process in that terminal can then read your calendars. Under `pnpm dev` the prompt may name Electron. Revoke the access in System Settings, Privacy & Security, Calendars once the packaged app works.
