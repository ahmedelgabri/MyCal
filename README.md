<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/mark-dark.svg">
    <img src="docs/brand/mark-light.svg" alt="" width="40" height="40" align="top">
  </picture>
  MyCal
</h1>

Personal macOS desktop calendar for several Google accounts and every calendar configured on the Mac. The goal is to block time across calendars, with or without showing details. The UI is inspired by Notion Calendar.

Apple Silicon only, macOS 14 or later.

## Requirements

- Nix with flakes enabled
- direnv
- Xcode, for the Swift EventKit helper

Nothing is installed globally. `direnv allow` loads Node and pnpm from `flake.nix`. Electron downloads into `node_modules` the first time you run the app.

## Setup

```bash
direnv allow
```

```bash
pnpm install
```

Create `.env.local` with the client ID and secret from the one-time setup below. electron-vite builds them into the main process. Google requires the secret for desktop clients too; it is not confidential for desktop apps.

```bash
MAIN_VITE_GOOGLE_CLIENT_ID=
MAIN_VITE_GOOGLE_CLIENT_SECRET=
```

## One-time Google setup

You do this once as the developer. After that, every account and device only clicks "Add calendar account" and signs in.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Enable the **Google Calendar API** for the project.
3. Under **Google Auth Platform**, set **Audience** to **External**, then **Publish app** to move it to production. In testing mode refresh tokens expire after 7 days. You do not need Google verification for personal use. You see an "unverified app" warning once per account.
4. Under **Data Access**, add the scopes `openid`, `email` and `https://www.googleapis.com/auth/calendar`.
5. Under **Clients**, create an OAuth client of type **Desktop app**.
6. Put its client ID and secret in `MAIN_VITE_GOOGLE_CLIENT_ID` and `MAIN_VITE_GOOGLE_CLIENT_SECRET`.

## Commands

| Command             | What it does                                                 |
| ------------------- | ------------------------------------------------------------ |
| `pnpm dev`          | Run the app with hot reload                                  |
| `pnpm start`        | Build and run the production bundle                          |
| `pnpm dist`         | Build `dist/MyCal-<version>-arm64.dmg`                       |
| `pnpm test`         | Run unit tests                                               |
| `pnpm test:e2e`     | Build, then run end-to-end tests against fake calendar data  |
| `pnpm typecheck`    | Type-check main, preload and renderer                        |
| `pnpm lint`         | Lint TypeScript with oxlint                                  |
| `pnpm lint:actions` | Lint GitHub workflows with actionlint and zizmor             |
| `pnpm check`        | Types, both linters, format check and tests, as CI runs them |

## Keyboard shortcuts

| Key                | Action                   |
| ------------------ | ------------------------ |
| `T`                | Go to today              |
| `J` or `→`         | Next period              |
| `K` or `←`         | Previous period          |
| `D` / `W` / `M`    | Day, week or month view  |
| `⌘,`               | Settings                 |
| `⌘\`               | Hide or show the sidebar |
| `⌘+` / `⌘−` / `⌘0` | Zoom the time grid       |

## Using it

- **Create:** drag across empty time, fill in the form and pick a calendar.
- **Change:** drag to move, drag the bottom edge to resize, or click an event and choose Edit. For a recurring event you choose "This event" or "All events".
- **Delete:** click an event and choose Delete, or press Delete while its popover is open.
- **Block time elsewhere:** click an event, choose "Block on…", pick a calendar and Busy or Copy details. The block moves and disappears with the original when you change it in MyCal.
- **Colors:** hover a calendar in the sidebar and click its color dot.
- **Declined invitations** are hidden unless "Show declined events" is on.

## Calendars on this Mac

The "This Mac" section shows every calendar in macOS Calendar: iCloud, Exchange, CalDAV, subscribed and local calendars. Click "Connect calendars on this Mac" and allow access in the macOS prompt. If you refused, the section opens System Settings, Privacy & Security, Calendars.

A small Swift helper in `native/eventkit-helper` reads EventKit and prints JSON. You can run it on its own:

```bash
resources/bin/eventkit-helper status
```

Run from a terminal, macOS asks for calendar access for the terminal app, not for MyCal.

In `pnpm dev`, the permission prompt may name Electron instead of MyCal. The packaged app shows MyCal.

## Install on another Mac

1. Run `pnpm dist` and copy `dist/MyCal-<version>-arm64.dmg` to the other Mac.
2. Drag MyCal to Applications.
3. The app is only ad-hoc signed, so Gatekeeper blocks the first launch of a copied app. Either right-click MyCal and choose Open once, or run:

```bash
xattr -dr com.apple.quarantine /Applications/MyCal.app
```

The OAuth client IDs from `.env.local` are built into the app, so the other Mac needs no setup. A Mac with device management may block unsigned apps or calendar access.

If an account does not allow third-party OAuth apps, add it to macOS Calendar instead. MyCal then reads it through "This Mac".

## Branding

The mark is a sun rising over a line: a new day on the calendar. Its red, `#e5533a`, is also the app's accent color, used for today and the current time.

| Where                                               | File                                            |
| --------------------------------------------------- | ----------------------------------------------- |
| App icon on macOS 26 and later, in every icon style | `build/icon.icon`, a layered Icon Composer file |
| App icon on older macOS, and the DMG                | `build/icon.icns`                               |
| Dock icon while MyCal runs, light and dark          | `resources/brand/`                              |
| Logo in the sidebar                                 | `src/renderer/Logo.tsx`                         |
| The mark as SVG                                     | `docs/brand/`                                   |

Building the app icon needs Xcode 26 or later.

## How it works

- The main process owns all tokens. Refresh tokens are encrypted with Electron `safeStorage`, which uses the macOS Keychain, and stored in `~/Library/Application Support/MyCal/accounts.json`.
- Sign-in uses OAuth with PKCE. The browser redirects to a one-shot server on `127.0.0.1`.
- The renderer only sees a small typed API (`window.calendar`) through the preload script.
- Google events that were looked at are kept in `~/Library/Application Support/MyCal/events.db`, a SQLite file that is not encrypted. The calendar draws from it at once and fetches again in the background.
- Mac calendars come from the EventKit helper, which the app runs as a child process. It ships in `MyCal.app/Contents/Resources/bin`.
- The calendar grid is FullCalendar 7 with its Forma theme, recolored with Notion tokens in `src/renderer/calendar-theme.css`.
