# Architecture

This page describes the Electron app. The **main process** owns accounts, tokens, files and network calls. The **window** (React) uses a typed API to request calendar data. [MyCal Next](TAURI.md) and [MyCal Alpha](../experiments/rune/README.md) use a shared Rust backend. All three connect directly to Google and iCloud and read iCal subscriptions. None reads calendars through macOS.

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
  services <--> accounts(["Google Calendar<br/>iCloud CalDAV"])
  services --> feeds(["iCal subscriptions<br/>read only"])
  services --> helper["Swift helper"] --> contacts(["macOS Contacts"])
  services --> locator["Node-API module"] --> location(["Core Location<br/>Apple Maps"])
  services --> bar(["Menu bar, Dock,<br/>notifications"])
  services -.-> keychain[("macOS Keychain")]
  ipc -. "update feed and signed app" .-> releases(["GitHub Releases"])
```

The linter holds the import boundaries between these parts (the window, the services, Electron, the engine): see `.oxlintrc.json`.

## Calendars by kind

A source ID identifies a calendar. Its prefix selects the handler in `ipc.ts` (see `src/shared/sources.ts`). The CLI ignores saved `mac:` IDs. Connecting the same account directly gives its calendars new IDs.

| Kind      | Events come from         | Writes go to                            |
| --------- | ------------------------ | --------------------------------------- |
| Google    | `events.db`, then Google | The write queue                         |
| iCloud    | `events.db`, then CalDAV | The write queue, or the account at once |
| iCal link | Cached iCal data         | Nowhere: read-only                      |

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
  par Window startup
    M->>W: Open the window
    W->>F: Render the grid with flushSync
    F->>W: Report the visible range
  and Service startup
    M->>M: Attach IPC handlers and open events.db
  end
  par First events
    W->>M: events(range)
    M-->>W: Account and subscription events
    W->>F: Draw events
  and Calendar lists
    W->>M: Load accounts and subscriptions in parallel
    M-->>W: Accounts and subscriptions
  end
  opt Subscriptions exist or account calendar IDs changed
    W->>F: Reload the visible range
  end
  opt First welcome with no calendars
    W->>W: Offer Google, iCloud or a calendar link
    W->>M: Request Contacts access for guest suggestions
  end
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
  par Connected accounts
    I->>A: events(range)
    A->>S: Read cached events
    alt Full range cached
      S-->>A: Events
      opt Cache at least 20 seconds old
        A-)P: Refresh in the background
      end
    else Missing dates
      A->>P: Fetch the range
      alt Fetch succeeds
        A->>S: Store events and range
      else Fetch fails
        A->>S: Read any cached part of the range
      end
    end
    A-->>I: Events or errors per calendar
  and Read-only subscriptions
    I->>S: Read cached iCal data
    S-->>I: Subscription data
    I->>I: Expand occurrences in range
  end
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

A block reserves time on another calendar as “Busy” or with the event details. How it follows the original depends on the source:

- **Google or iCloud:** the engine (`src/main/engine/`) reads a tag on the destination event. Each Mac with both calendars can follow changes made in any app.
- **Read-only subscription:** MyCal keeps the link in `blocks.json` on this Mac. The block does not follow changes to the feed.

For older profiles, `blocks.ts` ignores links with a `mac:` ID on either side before `engine/migrate.ts` tries to tag account blocks. Neither event changes. See [Upgrading to MyCal 2](USAGE.md#upgrading-to-mycal-2).

### The states of a tagged block

```mermaid
stateDiagram-v2
  state "block_seen (Google and iCloud)" as seen {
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
  state "block_deletes (deletion log)" as deletes {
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
| `blocks.json` | Subscription blocks and older links awaiting migration | No |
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
- **macOS permissions.** The Swift helper (`native/eventkit-helper`) requests Contacts access only. Its name predates the removal of EventKit. MyCal itself has the permission for location, and the location module rounds the place to 0.1°.

## Test mode

The end-to-end tests (`e2e/`, Playwright) run the built app against stand-ins. `layers.ts` chooses them, and `src/main/test-mode.ts` checks that they are safe.

Test mode fails closed, and new code must keep it so. A new effect on the Mac (a notification, the clipboard, the browser, the Dock, the menu bar, the Keychain) goes through `DesktopActions` or `Secrets`, or behind a `testMode` check. A new network host gets an address that `test-mode.ts` can point at loopback.
