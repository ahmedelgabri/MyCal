# Status

Last updated: 2026-11-17

## Where things stand

Phase 1 is built: a macOS app that shows, edits and blocks events across Google, Microsoft and the calendars on this Mac. Reading works with real Google and Mac calendars. Writing, blocks and Microsoft have only been checked with sample data. Phase 2, automatic mirror sync, has not started.

## Done

| Area | State |
| --- | --- |
| Dev environment | Nix flake (NoCC shell) with Node 24 and pnpm, loaded by direnv. Xcode builds the Swift helper. Nothing global. |
| Code quality | oxfmt formats everything. oxlint runs every category except style and nursery, type-aware, warnings as errors. `pnpm check` runs types, lint, format and tests. |
| CI | GitHub Actions through the Nix dev shell: types, lint, workflow lint (actionlint, zizmor auditor), format and tests on Linux; the full Apple Silicon build and DMG on macOS. |
| App shell | Electron 45, electron-vite, TypeScript, sandboxed renderer. Window size and position are remembered. |
| Accounts | Google and Microsoft sign-in with OAuth + PKCE. Refresh tokens encrypted with async `safeStorage`. |
| Calendars | Every Google calendar; Microsoft default calendar; every macOS Calendar calendar through EventKit. |
| Reading | Events with details, declined and free status, recurrence, and edit rights. |
| Event popover | Title, time, calendar, badges, meeting link, location, description, open in Google or Outlook. |
| Editing | Drag, resize, create by drag, edit form, delete. "This event" or "All events" for recurring ones. |
| Colors | Change a calendar's color. Written back to Google and macOS; kept locally for Microsoft. |
| Blocks | "Block on…" another calendar, Busy or Copy details. Blocks follow edits and deletes made in MyCal. |
| Declined | Hidden by default, with a "Show declined events" toggle. |
| Security | Only http, https and mailto links leave the app; the window never navigates. |
| UI | FullCalendar 7 with Forma, styled after Notion Calendar. Light and dark. |
| Packaging | `pnpm dist` builds an ad-hoc signed Apple Silicon DMG named MyCal. |
| Repository | `git@github.com:ahmedelgabri/MyCal.git`, branch `main`. |
| Tests | 60 unit tests. No end-to-end tests yet: they need a dedicated test account. |

## Known limits

- **Blocks only follow changes made in MyCal.** Changes made in Google Calendar, Outlook or macOS Calendar reach blocks once phase 2 exists.
- **Series edits and blocks.** For "All events", only the edited occurrence's block follows.
- **Microsoft descriptions** are read-only in MyCal, because Graph only returns a 255-character preview.
- **Microsoft calendars.** Only the default calendar is listed.
- **Moving an event to another calendar** is not supported yet.
- **Calendar access in dev.** In `pnpm dev`, macOS grants calendar access to the terminal app, not to MyCal. Any process in that terminal can read your calendars. Revoke it in System Settings, Privacy & Security, Calendars once the packaged app works.

## Known issues

- `.envrc` still has `dotenv_if_exists .env.local`. Vite reads `.env.local` itself, and the line exports the Google client secret into the shell. Remove it by hand if you agree.
- The app uses the default Electron icon.

## Phases

### Phase 1: desktop app, accounts, editing

- [x] Electron app with Notion-style week, day and month views
- [x] Google and Microsoft sign-in, encrypted token storage
- [x] Every Google calendar, Mac calendars through EventKit
- [x] Event popover, declined toggle, calendar colors
- [x] Create, drag, resize, edit, delete, with "This event" or "All events"
- [x] Linked blocks, Busy or Copy details
- [x] Apple Silicon DMG
- [x] Node 24, strict oxlint, oxfmt
- [ ] Test Google writes on a throwaway calendar: create, edit, drag, delete, "All events", color
- [ ] Test Mac writes in the packaged MyCal, so the calendar permission belongs to MyCal
- [ ] Test blocks in both directions: create, move and delete the original
- [ ] Register the Entra app; test Microsoft sign-in, reading and writing
- [ ] Check the Microsoft `localhost` redirect; if it fails, switch to `127.0.0.1`
- [ ] Check Microsoft all-day events against a real one
- [ ] Install the DMG on a second Mac
- [ ] List every Microsoft calendar through `/me/calendars`
- [ ] Move an event to another calendar in the same account

### Phase 2: automatic mirror sync, one direction

- [ ] Tag blocks on the event itself (Google private extended property, Graph single-value extended property, a marker for EventKit) so links survive without `blocks.json`
- [ ] Mirror rules: source calendar, target calendar, Busy mode; a settings screen to add and remove them
- [ ] Change detection: Google sync tokens, Graph `calendarView/delta`, EventKit change notifications
- [ ] Sync engine: create, update and delete mirrors from changes; skip tagged, free and declined events
- [ ] Expand recurring events into occurrences within a window (7 days back, 90 ahead)
- [ ] Run on a timer while the app is open; show sync status and errors in the sidebar
- [ ] Move manual blocks into the same model
- [ ] Unit tests for the engine with recorded provider responses

### Phase 3: both directions and display modes

- [ ] Two-way rules with loop protection
- [ ] Busy, Title or Details per rule
- [ ] Private flag on mirrors (Google visibility, Graph sensitivity)
- [ ] No reminders on mirrors
- [ ] When someone edits a mirror directly, restore it from the original and warn
- [ ] Configurable recurrence window

### Phase 4: always-on sync service

- [ ] Cloudflare Worker with D1 (accounts, calendars, links, devices, sync cursors) and a 5-minute cron
- [ ] Web OAuth clients for Google and Microsoft; tokens encrypted in D1
- [ ] Share provider adapters and the sync engine between the app and the Worker
- [ ] Per-account backoff when a provider fails
- [ ] The app talks to the service, with a local cache for offline use
- [ ] Mac calendars keep syncing through the app while it runs
- [ ] Optional: a web client that reuses the renderer against the service

### Phase 5: primary account and devices

- [ ] The first account signed in becomes the primary account; others link under it
- [ ] Pair other devices with a one-time code; each gets a scoped key
- [ ] Only the primary account links or removes accounts, manages devices, and sets rules for its own calendars
- [ ] Removing a linked account deletes its mirrors in both directions and revokes its token
- [ ] Reset everything, primary account only, with a typed confirmation

### Phase 6: polish

- [ ] App icon
- [ ] Banner and one-click reconnect for disconnected accounts
- [ ] Read-only ICS feeds for accounts without API access
- [ ] Settings: week start, 12 or 24 hour time, default calendar
- [ ] End-to-end tests against a dedicated test Google account
