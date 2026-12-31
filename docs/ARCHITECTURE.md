# Architecture

MyCal is an Electron app with two processes. The **main process** owns every account, token, file and network call. The **window** (the renderer) draws the calendar and asks the main process for everything through one typed API. A **Swift helper** talks to macOS Contacts, and a native **location module** asks macOS where the Mac is.

This page has only what no one file says: how the parts connect, and the rules that cross files. The reasons are in [DECISIONS.md](DECISIONS.md). How to run, build and release is in [DEVELOPMENT.md](DEVELOPMENT.md) and [RELEASING.md](RELEASING.md). The traps in Effect are in [EFFECT.md](EFFECT.md).

## The parts

```mermaid
flowchart LR
  subgraph main["Main process"]
    ipc["ipc.ts<br/>channels, timers"] --> services["Services<br/>built in layers.ts"]
    services <--> db[("events.db")]
    services <--> files[("JSON files")]
  end
  window["Window<br/>React"] --> preload["Preload<br/>window.calendarBridge"]
  preload <--> ipc
  cli["mycal command"] -- "mycal.sock" --> ipc
  services --> net(["Google, iCloud CalDAV,<br/>iCal links"])
  services --> helper["Contacts helper<br/>Swift, child process"] --> mac(["macOS Contacts,<br/>Location, Maps"])
  services --> locator["Location module<br/>Node-API"] --> mac
  services --> bar(["Menu bar, Dock,<br/>notifications"])
  services -. "encrypts secrets" .-> keychain[("macOS Keychain")]
  ipc -. "update feed and signed app" .-> releases(["GitHub Releases"])
```

The linter holds the import boundaries between these parts (the window, the services, Electron, the engine): see `.oxlintrc.json`.

## Calendars by kind

A source ID names one calendar, and its start says the kind (`src/shared/sources.ts`). Each handler in `ipc.ts` uses this to find the part that does the work.

| Kind      | Events come from          | Writes go to                            |
| --------- | ------------------------- | --------------------------------------- |
| Google    | `events.db`, then Google  | The write queue                         |
| iCloud    | `events.db`, then CalDAV  | The write queue, or the account at once |
| iCal link | The kept text of the link | Nowhere: read-only                      |

- **iCloud.** Only a plain event goes to the queue: no guests, no repeat, not special. An edit or a delete also needs a strong revision and the UID that MyCal holds. Each other write goes to the account at once.
- **Other changes** (an answer to an invitation, a move, a working location) go to the account at once. For a Google calendar the queue drains first, so the order stays.
- **Each write path tells both block systems.** After a sent update or delete it calls `blocks.follow` or `blocks.forget`, then `engine.originalChanged`. See [Blocks that follow their event](#blocks-that-follow-their-event).

## Flows

### From the start to the first events

```mermaid
sequenceDiagram
  participant M as Main process
  participant W as Window
  participant F as Calendar grid
  M->>M: registerIpc builds the services and starts the timers
  M->>W: create the window
  W->>W: settings, lists, first render (flushSync)
  F->>W: the days in view
  W->>M: events(range)
  M-->>W: stored account events and link events
  W->>F: events, in fallback colors
  W->>M: listAccounts (also fills the store), listFeeds
  M-->>W: the lists
  W->>F: reload, change only what differs (colors)
```

The first render in `src/renderer/main.tsx` uses `flushSync`, so that the `CalendarHandle` is there from the next line. Code that steers the calendar comes after this line.

### Loading events for a range

```mermaid
sequenceDiagram
  participant F as Calendar grid
  participant E as Event feed
  participant I as ipc.ts
  participant A as Accounts
  participant S as events.db
  participant P as Google or iCloud
  F->>E: the days in view
  E->>I: events(range), unless it holds those days
  I->>A: events(range)
  A->>S: read(range)
  alt held in full
    S-->>A: events
    A-)P: when fetched 20 s ago or more, fetch again, then eventsChanged
  else not held
    A->>P: fetch now
    A->>S: write(range)
  end
  I->>I: link events from the kept text
  I->>I: asShown adds pending writes and block marks
  I-->>E: events and errors
  E-->>F: filtered, stacked, colored
```

- **Each layer keeps what did not change.** The feed gives the grids the same object for an event that is the same as before, the grids give a day the same list, and a day with the same list is not drawn again. A new field of an event must be compared in `event-copies.ts`, or a change of it does not show.
- **The feed is atoms** (`src/renderer/calendar-events.ts`): the days in view, the events loaded, the settings and the sidebar's choices. What is drawn follows from them. While a pointer is down on the calendar or a change is being sent, no new answer for the days on screen is taken.

- **`asShown`** (`src/main/services.ts`) is the one view for the window, the menu bar, the alerts and the `mycal` command. It adds the pending writes, the block marks and the stopped blocks. A new reader of events must use it, or it shows events that the user already changed or deleted.
- **`eventsChanged`** is emitted after a sync, a fill, a settled write, a link fetch and an import. `ipc.ts` then tells the window and plans the alerts and the menu bar again. The window does `view.reload()`: fetch again, change what differs.

### App updates and shutdown

The main process saves **Check for updates automatically** in SQLite before the switch changes. If saving fails, Settings keeps the previous choice and shows an error. The menu bar uses the saved choice at launch and daily without a window. A window supplies its preference only if SQLite has none. Otherwise it reads the saved choice. **Check now** works independently and reports when the build has no update feed.

`src/main/updates.ts` shares one native check across callers. After two minutes callers stop waiting, but Electron can still finish the download. Only a verified update triggers the window banner and menu action. The CLI reads the ready version from the existing socket reply. It never requests a check.

Closing the window or pressing `⌘Q` leaves the process running. Both **Quit MyCal Completely** and **Restart to Update** go through `before-quit` in `src/main/ipc.ts` so the window can send pending deletions and the write queue can drain. Only then can an explicit restart call `quitAndInstall()`, which closes the windows first. On full quit, macOS installs the staged update without reopening MyCal.

## Blocks that follow their event

A block is a copy of an event on another calendar. It holds the time, as "Busy" or with the details. A block follows its original, whatever app or person changed the original. [DECISIONS.md](DECISIONS.md) has the rules and the reasons.

There are two ways. The **engine** (`src/main/engine/`) follows tagged blocks on Google and iCloud calendars. The **old links** (`blocks.json`; `blocks.ts`, `block-service.ts`) handle blocks of events from iCal links. An old link follows only what MyCal changes. `isOldLink` in `engine/migrate.ts` decides which way applies.

Each block carries a tag on the event itself, so each Mac that sees the tag can follow the block.

### The states of a block

```mermaid
stateDiagram-v2
  state "block_seen" as seen {
    state "unmanaged-now" as unmanagedNow
    [*] --> managed: adopt, checked
    managed --> unmanagedNow: observe, adopt
    unmanagedNow --> managed: checked
    managed --> removed: observe, deleteIfStill
    unmanagedNow --> removed: observe
    managed --> detached: observe
    removed --> unmanagedNow: adopt
    detached --> unmanagedNow: adopt
  }
  state "block_deletes" as deletes {
    state "maybe-sent" as maybeSent
    [*] --> held: guard
    [*] --> maybeSent: sendDelete
    held --> maybeSent: deleteHeld
    maybeSent --> confirmed: sendDelete, recoverOne
    held --> [*]: stillHeld, keepHeld
    maybeSent --> [*]: sendDelete, recoverOne
    confirmed --> [*]: recoverOne
  }
```

- The functions on the `block_seen` arrows are in `record.ts`. The functions on the `block_deletes` arrows are in `engine.ts`.
- **Two fingerprints.** `prints` on a followed row is the stored versions of the block and of its original; a change in either makes the block due. `batch` names the blocks that a question to the user was about, so an answer never applies to other blocks.
- **One at a time.** One lock covers `pass`, `retry`, `originalChanged`, `answerHold` and each function of `actions.ts` but `blocksFrom`. `shown` and `held` do not take it, because the window reads them on each `events` request. A new function that writes must take the lock. A new read for the window must not.

## What is stored where

All files are in the profile folder, `~/Library/Application Support/MyCal/`.

| File | What it holds | Encrypted |
| --- | --- | --- |
| `accounts.json` (mode 600) | Google and iCloud accounts and their credentials | Refresh tokens and app-specific passwords |
| `google-client.json` (mode 600) | The user's own Google client ID and secret | Yes |
| `events.db` (SQLite, WAL) | Google and iCloud events and the ranges held, calendar lists, sync tokens, the write queue, the text of links, the names and addresses of contacts, the three block tables, and main-process settings (saved people, link refresh, automatic update checks) | Only the address of each link |
| `blocks.json` | The old links between a block and its event | No |
| `notifications.json` | Notifications on or off, muted calendars | No |
| `menu-bar.json` | What the menu bar shows: hidden calendars, all-day events, the clock format, how many days | No |
| `calendars.json` | The calendars as the window lists them (ID, name, account, color), for the `mycal` command | No |
| `mycal.sock` (mode 600) | The socket for the `mycal` command. It is there while MyCal runs | No |
| `problems.log` | The last 50 problems, with no mail addresses | No |
| `window-state.json` | The size and place of the window | No |
| `localStorage` of the window | The settings (with the Mac's place for the sky to 0.1°), the last view and the state of the sidebar | No |

The main process never stores macOS Contacts results or the Mac's place.

## Security

- **Network.** Google (Calendar, People, Admin directory) and iCloud CalDAV over https. Links over https only. Electron’s macOS updater reads the public GitHub Releases feed and verifies the new app before it tells the window, menu bar and CLI that an update is ready. A place search goes to Apple Maps through the location module.
- **macOS permissions.** The helper requests Contacts access. MyCal itself has the permission for location, and the location module rounds the place to 0.1°.

## Test mode

The end-to-end tests (`e2e/`, Playwright) run the built app against stand-ins. `layers.ts` chooses them, and `src/main/test-mode.ts` checks that they are safe.

Test mode fails closed, and new code must keep it so. A new effect on the Mac (a notification, the clipboard, the browser, the Dock, the menu bar, the Keychain) goes through `DesktopActions` or `Secrets`, or behind a `testMode` check. A new network host gets an address that `test-mode.ts` can point at loopback.
