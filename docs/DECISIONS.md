# Decisions

Choices that shape MyCal, with the reasons. Newest first.

## 2026-11-17: Preact for the UI

**Decision.** The renderer's UI is built from Preact components, with `@preact/signals` for shared state and `@tanstack/preact-query` for data loaded from the main process. TanStack Router comes in only if MyCal gets more than one screen.

**Why.** The UI started as hand-written DOM code. With Settings, pickers, menus, dialogs and sidebar lists, each part rebuilt its own DOM and tracked its own state, and every new piece cost more. FullCalendar 7 already depends on Preact, so MyCal uses the same version and ships a single copy.

**What stays as it is.** FullCalendar draws the calendar grid; MyCal configures it rather than wrapping it in components. Menus, pickers and dialogs keep promise-based calls (`showMenu`, `openEditor`), so the code that uses them did not change.

## 2026-11-17: Stay on Electron for now

**Decision.** MyCal stays on Electron. Tauri was considered before the local database and sync engine make the backend much bigger.

**Why not Tauri now.** It means rewriting the backend in Rust (about 1,400 lines plus tests), a second language and toolchain, and macOS-only CI for the Rust checks.

**What Tauri would have given.** A much smaller app and lower memory and energy use while MyCal runs in the background all day. Notifications scheduled with macOS from inside the app, which fire even when MyCal is closed. A possible iPhone app later.

**Notifications and background running.** MyCal must alert correctly at all times, so it runs from login in the background and keeps syncing while the Mac is awake. A sleeping Mac shows no notifications, so this needs no server. MyCal keeps its own timers and re-reads an event just before alerting, which is more accurate than a reminder macOS holds.

**Revisit when.** Electron's memory or energy use in the background becomes a problem, reminders must fire after MyCal is quit, or an iPhone app becomes a goal. Keeping the sync code free of Electron APIs keeps a later move cheaper.

## 2026-11-17: Local-first, a sync server only later

**Decision.** MyCal works without a server. Google and iCloud hold the shared data, and each Mac keeps a local copy. An always-on sync server can come later, only if stale blocks while every Mac is off become a real problem.

**Why.**

- **Fast and offline.** A local event database and a queue of pending writes make navigation, startup and edits instant, and keep the app usable offline.
- **No server to run or secure.** Refresh tokens stay on each Mac.
- **iCloud needs a Mac anyway.** A server cannot reach EventKit, so iCloud rules sync only while a Mac runs MyCal, server or not.

**How it works.**

- Blocks and mirrors are tagged on the events themselves, so every Mac recognizes them.
- Mirror event IDs are deterministic where the provider allows it (Google), so two Macs cannot create the same mirror twice.
- Rules, the account list and the primary account role live in the primary Google account's Drive app data folder. Each Mac signs in to each account itself; tokens never sync.
- MyCal runs at login so sync covers most of the day.

**What we gave up.**

- Sync while no Mac runs MyCal. Changes made on a phone wait until a Mac opens MyCal.
- Instant change notifications from Google, which need a public endpoint. MyCal polls with sync tokens instead.
- Enforced account removal. Removing an account is a flag in the shared config that each Mac follows.

**Keeping the server cheap to add.** The sync engine stays free of desktop APIs and gets tokens through an interface. Every write is safe to run twice. Each rule says whether it can run anywhere or only on a Mac.

## 2026-11-17: Desktop app, not a web app

**Decision.** MyCal stays a macOS desktop app (Electron). It does not become a web app or a PWA.

**Why.** iCloud calendars. Only a native app can read macOS Calendar through EventKit. That gives iCloud, local calendars, and any other account added to macOS Calendar. A browser cannot do this.

**What we gave up.**

- Install from a URL and automatic updates. The app ships as an ad hoc signed DMG, which is fine for a few personal Macs.

**Still possible later.** The renderer only talks to the main process through `CalendarApi` (`src/shared/api.ts`), so a web client could implement the same interface over HTTP if one is ever needed. The always-on sync service stays planned; it does not need the app to be a web app.
