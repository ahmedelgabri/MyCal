# Status

Last updated: 2026-11-16

## Current phase

Phase 1 of 6: desktop app with Google and Microsoft sign-in, showing events from every account.

## Done

| Area | State |
| --- | --- |
| Dev environment | Nix flake with Node 22 and pnpm, loaded by direnv. Nothing global. |
| App shell | Electron 45, electron-vite, TypeScript, sandboxed renderer. |
| Account storage | Refresh tokens encrypted with `safeStorage` (macOS Keychain). |
| Sign-in | One OAuth + PKCE module for both providers, loopback redirect. |
| Events | Google primary calendar and Microsoft `calendarView`, normalized to one shape. |
| UI | Notion Calendar style week, day and month views, light and dark, mini month, account toggles, shortcuts. |
| Tests | 19 unit tests: store, loopback receiver, event normalization, month grid. |

## Not verified yet

- **Real sign-in.** No client IDs exist yet, so neither provider has been tested end to end. This is the next step.
- **Microsoft redirect on `localhost`.** The loopback server listens on `127.0.0.1`. If the browser resolves `localhost` to IPv6 `::1` only, the redirect fails. If that happens, register `http://127.0.0.1` in Entra and switch the Microsoft client's `redirectHost`.
- **Microsoft all-day events.** Events are requested with `Prefer: outlook.timezone="UTC"`. The code assumes all-day events still come back at midnight and reads only the date part. Check this against a real all-day event.

## Known issues

- `.envrc` still has `dotenv_if_exists .env.local`. It is no longer needed because Vite reads `.env.local` itself, and it exports the client secret into the shell. Remove the line by hand if you agree.

## Next

1. Create the Google project and Entra app, fill `.env.local`, and sign in with a Google and a Microsoft account.
2. Fix whatever real data shows up from the "Not verified yet" list.
3. Phase 2: local mirror sync, one direction, busy mode.

## Phases

| Phase | Goal | State |
| --- | --- | --- |
| 1 | Sign-in for both providers, events load | Built, waiting for real-account test |
| 2 | Mirror sync, one direction, busy mode | Not started |
| 3 | Both directions, busy/title/full, private flag, recurrence window | Not started |
| 4 | Sync moves to a Cloudflare Worker with D1 and cron | Not started |
| 5 | Personal as root, device pairing, account removal with purge | Not started |
| 6 | UI polish, disconnected banner, ICS fallback | Not started |
