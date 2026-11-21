# Architecture

MyCal is an Electron app. The window never talks to Google or to macOS itself; it asks the main process through a small typed API.

```mermaid
flowchart LR
  subgraph window["Window (renderer, sandboxed)"]
    ui["React UI<br>MyCal's own kit"]
    grid["FullCalendar grid"]
  end

  subgraph main["Main process"]
    api["window.calendar API<br>(preload + IPC)"]
    accounts["Accounts and tokens"]
    store[("events.db<br>SQLite")]
    blocks["Blocks"]
  end

  helper["EventKit helper<br>(Swift)"]
  keychain[("macOS Keychain")]
  google(["Google Calendar API"])
  maccal(["macOS Calendar<br>iCloud, Exchange, CalDAV"])

  ui --> api
  grid --> api
  api --> accounts
  api --> blocks
  api --> helper
  accounts <--> store
  accounts --> google
  accounts -. "encryption key" .-> keychain
  helper --> maccal
```

- **Main process.** It owns all tokens. Refresh tokens and the Google client are encrypted with Electron `safeStorage`, which keeps its key in the macOS Keychain, and stored in `~/Library/Application Support/MyCal/`.
- **Sign-in.** OAuth with PKCE. The browser redirects to a one-shot server on `127.0.0.1`.
- **Window.** It only sees `window.calendar` (`src/shared/api.ts`) through the preload script. The UI is React with MyCal's own components (`src/renderer/kit/`) on Base UI, which read the design tokens in `src/renderer/tokens.css`; shared state is in TanStack Store, and lists from the main process come through TanStack Query.
- **Calendar grid.** FullCalendar 7 with its Forma theme, restyled in `src/renderer/calendar-theme.css`. MyCal adds panning, month scrolling and its own layout for overlapping events.
- **Local events.** Google events that were looked at are kept in `events.db`, a SQLite file that is not encrypted. The calendar draws from it at once and fetches again in the background.
- **Mac calendars.** They come from the EventKit helper, which the app runs as a child process. It ships in `MyCal.app/Contents/Resources/bin`.

| Folder                   | What is in it                                           |
| ------------------------ | ------------------------------------------------------- |
| `src/main`               | Main process: accounts, Google, the event store, blocks |
| `src/preload`            | The bridge that exposes `window.calendar`               |
| `src/renderer`           | The window: React components and the calendar           |
| `src/shared`             | Types and the API both sides use                        |
| `native/eventkit-helper` | The Swift helper for macOS Calendar                     |
| `e2e`                    | End-to-end tests, with a fake Google server and helper  |
