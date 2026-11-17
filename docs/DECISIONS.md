# Decisions

Choices that shape MyCal, with the reasons. Newest first.

## 2026-11-17: Desktop app, not a web app

**Decision.** MyCal stays a macOS desktop app (Electron). It does not become a web app or a PWA.

**Why.** iCloud calendars. Only a native app can read macOS Calendar through EventKit. That gives iCloud, local calendars, and any other account added to macOS Calendar. A browser cannot do this.

**What we gave up.**

- Install from a URL and automatic updates. The app ships as an ad hoc signed DMG, which is fine for a few personal Macs.

**Still possible later.** The renderer only talks to the main process through `CalendarApi` (`src/shared/api.ts`), so a web client could implement the same interface over HTTP if one is ever needed. The always-on sync service stays planned; it does not need the app to be a web app.
