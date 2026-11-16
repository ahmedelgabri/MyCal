# Status

Last updated: 2026-11-16

## Current phase

Phase 1 of 6: desktop app showing events from Google, Microsoft and calendars on this Mac.

## Done

| Area | State |
| --- | --- |
| Dev environment | Nix flake (NoCC shell) with Node 22 and pnpm, loaded by direnv. Xcode builds the Swift helper. Nothing global. |
| App shell | Electron 45, electron-vite, TypeScript, sandboxed renderer. |
| Account storage | Refresh tokens encrypted with `safeStorage` (macOS Keychain). |
| Sign-in | One OAuth + PKCE module for both providers, loopback redirect. |
| Events | Google primary calendar and Microsoft `calendarView`, normalized to one shape. |
| Mac calendars | Swift EventKit helper; "This Mac" sidebar section with access prompt and per-calendar toggles. Read-only. |
| UI | FullCalendar 7 with Forma, styled after Notion Calendar. Week, day and month views, light and dark, mini month, shortcuts. |
| Packaging | `pnpm dist` builds an ad-hoc signed Apple Silicon DMG named MyCal. |
| Tests | 23 unit tests: store, loopback receiver, Google and Graph normalization, Mac event normalization, month grid. |

## Not verified yet

- **Google sign-in end to end.** The Google project and `.env.local` now exist. Next step: run `pnpm dev`, add the Google account, and check events load.
- **Microsoft sign-in.** No Entra app yet.
- **Microsoft redirect on `localhost`.** The loopback server listens on `127.0.0.1`. If the browser resolves `localhost` to IPv6 `::1` only, the redirect fails. If that happens, register `http://127.0.0.1` in Entra and switch the Microsoft client's `redirectHost`.
- **Microsoft all-day events.** The code assumes all-day events still come back at midnight with `Prefer: outlook.timezone="UTC"`. Check against a real all-day event.
- **Mac calendar access prompt.** Not triggered yet, to avoid granting access to the wrong app. Check it in the packaged MyCal: the prompt should name MyCal, and calendars should appear after allowing.
- **Second Mac.** Install the DMG on another Mac and check that the app opens and can read calendars there.

## Known issues

- `.envrc` still has `dotenv_if_exists .env.local`. It is no longer needed because Vite reads `.env.local` itself, and it exports the Google client secret into the shell. Remove the line by hand if you agree.
- `.env.example` exists in the working copy but is not committed. Decide whether to keep it.
- The app uses the default Electron icon.

## Next

1. Sign in with the personal Google account in `pnpm dev` and fix whatever real data shows up.
2. Allow calendar access in the packaged MyCal and check the "This Mac" section.
3. Register the Entra app and test a Microsoft account, or add the account to macOS Calendar and use "This Mac" if OAuth is blocked.
4. Phase 2: local mirror sync, one direction, busy mode, with Mac calendars as possible targets.

## Phases

| Phase | Goal | State |
| --- | --- | --- |
| 1 | Sign-in for both providers and Mac calendars, events load | Built, waiting for real-account tests |
| 2 | Mirror sync, one direction, busy mode | Not started |
| 3 | Both directions, busy/title/full, private flag, recurrence window | Not started |
| 4 | Sync moves to a Cloudflare Worker with D1 and cron. Mac calendars sync only while the app runs. | Not started |
| 5 | Personal as root, device pairing, account removal with purge | Not started |
| 6 | UI polish, disconnected banner, ICS fallback, app icon | Not started |
