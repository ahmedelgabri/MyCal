# Status

Last updated: 2026-11-16

## Current phase

Phase 1 is done apart from real-account checks. The interactive editing and manual blocking asked for during phase 1 are built. Next is phase 2: automatic mirror sync.

## Done

| Area | State |
| --- | --- |
| Dev environment | Nix flake (NoCC shell) with Node 22 and pnpm, loaded by direnv. Xcode builds the Swift helper. Nothing global. |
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
| Repository | Pushed to `git@github.com:ahmedelgabri/MyCal.git`, branch `main`. |
| Tests | 58 unit tests. No end-to-end tests: they would need real accounts. |

## Not verified yet

Writes have only been checked with sample data in screenshots. None has run against a real calendar.

- **Google writes.** Create, edit, drag, delete, "All events" on a recurring series, calendar color.
- **Mac writes.** Same list, through the packaged MyCal so the permission belongs to MyCal.
- **Blocks.** Create one in each direction, move and delete the original, check the block follows.
- **Microsoft.** No Entra app yet, so no reads or writes tested.
- **Microsoft redirect on `localhost`.** If the browser resolves `localhost` to IPv6 `::1` only, the redirect fails. Then register `http://127.0.0.1` in Entra and switch the Microsoft client's `redirectHost`.
- **Microsoft all-day events.** Assumed to come back at midnight with `Prefer: outlook.timezone="UTC"`.
- **Second Mac.** Install the DMG on another Mac and check that the app opens and can read calendars there.

## Known limits

- **Blocks only follow changes made in MyCal.** Changes made in Google Calendar, Outlook or macOS Calendar reach blocks once phase 2 sync exists.
- **Series edits and blocks.** For "All events", only the edited occurrence's block follows.
- **Microsoft descriptions** are read-only in MyCal, because Graph only returns a 255-character preview.
- **Microsoft calendars.** Only the default calendar is listed.
- **Calendar access in dev.** In `pnpm dev`, macOS grants calendar access to the terminal app, not to MyCal. Any process in that terminal can read your calendars. Revoke it in System Settings, Privacy & Security, Calendars once the packaged app works.
- **Moving an event to another calendar** is not supported yet.

## Known issues

- `.envrc` still has `dotenv_if_exists .env.local`. It is no longer needed because Vite reads `.env.local` itself, and it exports the Google client secret into the shell. Remove the line by hand if you agree.
- The app uses the default Electron icon.

## Next

1. Test Google and Mac writes and blocks with real calendars, starting with a throwaway calendar.
2. Register the Entra app and test a Microsoft account, or add the account to macOS Calendar and use "This Mac".
3. Phase 2: automatic mirror sync, including changes made outside MyCal, with tags on the events themselves.

## Phases

| Phase | Goal | State |
| --- | --- | --- |
| 1 | Sign-in, calendars, events, editing, manual blocks | Built, waiting for real-account tests |
| 2 | Automatic mirror sync, one direction, busy mode | Not started |
| 3 | Both directions, busy/title/full, private flag, recurrence window | Not started |
| 4 | Sync moves to a Cloudflare Worker with D1 and cron. Mac calendars sync only while the app runs. | Not started |
| 5 | Personal as root, device pairing, account removal with purge | Not started |
| 6 | UI polish, disconnected banner, ICS fallback, app icon | Not started |
