# Develop

You need Nix with flakes, direnv, and Xcode 26 or later (for the Swift Contacts helper and the app icon).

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

## Channel parity

Every change must reach Stable, Next and Alpha together. Reuse shared code. Check the other implementation even when the first two channels already work:

- **Window:** Stable and Next use `src/renderer`. Match the same Storybook states and interactions in Alpha's Rune window (`experiments/rune/src`).
- **Backend:** Stable uses `src/main`. Next and Alpha share `src-tauri`. Check the native bridge and tests on both sides.

Test the result in each channel. For window changes run `pnpm test:storybook`, `pnpm test:e2e`, `pnpm test:e2e:tauri` and the [Rune window tests](../experiments/rune/README.md#run-it). Check the affected layouts against Storybook. Report any gaps and get explicit approval before leaving a channel out. [Release all three together](RELEASING.md).

## Things to know while developing

- **A copy kept on purpose.** The copy check fails on a block that is in two places. Put the code in one place that both use. A copy kept on purpose goes between `jscpd:ignore-start` and `jscpd:ignore-end` comments, with the reason in the first one; `themes.css` and `motion.css` have the examples.
- **Time zones.** `pnpm test` runs the unit tests twice, in this Mac's time zone and in UTC. CI uses America/New_York and UTC.
- **End-to-end tests.** Run `pnpm test:e2e` before a push that changes the app; only the macOS job in CI runs them.
- **App updates.** Local and unsigned CI builds do not check GitHub. `e2e/updates.e2e.ts` runs the native updater against a local feed without installing anything. Preview a ready update in Storybook under **Window → Whole window → Update Ready**. Test installation with two [signed releases](REAL-ACCOUNT-CHECKS.md).
- **Website.** `pnpm site` runs the homepage at `/MyCal/`. It shares the “Site/Marketing” story and its fictional events. Run `pnpm exec playwright install chromium` once, then `pnpm test:site` to check the production build.
- **GitHub Pages.** `pnpm build:pages` puts the homepage and Storybook in `site/dist/`. Run `pnpm preview:site` and open `/MyCal/` and `/MyCal/storybook/` on the preview server. The Pages workflow runs the Chromium tests against this build before deploying from public `main`.
- **Storybook is the source of truth for the UI.** Define the intended result there first. Include every UI change in Storybook in the same change as the app. Add or update examples for the affected states, remove obsolete examples and keep `Design/Mockup` current. Use the actual component and its styles. A new component goes in `src/renderer/kit/` and gets a `.stories.tsx` file next to it. It reads the design tokens and its props, not a store or the main process. Check the result against the app in light and dark modes. For interactions, use `play` to verify the visible result.
- **Component tests.** Run `pnpm exec playwright install --only-shell chromium` once, then `pnpm test:storybook`. Vitest renders the stories in Chromium and runs their `play` functions without a running Storybook server. CI runs this separately from `pnpm check`.
- **Coverage.** Run `pnpm test --coverage` for the UTC unit run or `pnpm test:storybook --coverage` for browser tests. Open `coverage/index.html`. Each run replaces the previous report and covers files loaded by that suite, not the entire repository. CI shows both totals in the job summary and keeps the HTML and JSON reports in the `vitest-coverage` artifact for seven days.
- **Storybook coverage.** In local Storybook, enable **Coverage** in the test panel and run all stories with watch mode off. Open the coverage result for the full report. This runs the browser tests only.
- **Accessibility.** The Accessibility panel shows axe findings. Set `parameters.a11y.test` to `'error'` on a story or component to fail CI on violations, as for Forms, Field, List and Switch. Check both light and dark modes: shared colors can pass on one background but fail on another.
- **The design mockup.** Storybook opens on "Design/Mockup" (`src/renderer/Design.stories.tsx`). It is the spec for the UI.
- **A new design.** Build it from the app's kit in `src/renderer/design/Drafts.tsx` ("Design/Drafts" in Storybook). Keep draft interactions local to the story. Once the app has the component, give it a kit story, put that story on "Design/Mockup" and remove the draft.
- **The icon.** Run `scripts/draw-icon-files.sh` after the drawing or a theme's icon colors change; [BRANDING.md](BRANDING.md) says which files it draws.
- **The name in dev.** If the app switcher still says "Electron" after `pnpm dev` starts, quit and start `pnpm dev` again: macOS keeps the old name for a moment.
- **The calendar's grids are our own.** They are in `src/renderer/grid/` ([DECISIONS.md](DECISIONS.md)). The arithmetic (days, rows, overlaps, drags) has unit tests; `e2e/panning.e2e.ts`, `e2e/layout.e2e.ts` and `e2e/year.e2e.ts` cover the views. The measurements are in `scripts/measure/`.
- **Permissions in development.** The Swift helper in `native/eventkit-helper` reads Contacts only. MyCal does not need macOS Calendars access. Under `pnpm dev`, macOS may grant access to Electron or the terminal app instead of MyCal. Other processes in that terminal can use the same permission. Revoke it in **System Settings → Privacy & Security** after testing.
