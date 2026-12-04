# Architecture

MyCal is an Electron app with two processes. The **main process** owns every account, token, file and network call. The **window** (the renderer) draws the calendar and asks the main process for everything through one typed API. A **Swift helper** talks to macOS Calendar and Contacts, and a native **location module** asks macOS where the Mac is.

This page says where things are and how they connect. The reasons are in [DECISIONS.md](DECISIONS.md). How to run, build and release is in [DEVELOPMENT.md](DEVELOPMENT.md) and [RELEASING.md](RELEASING.md). The Effect patterns are in [EFFECT.md](EFFECT.md), under "How we write Effect here".

## The parts

```mermaid
flowchart LR
  subgraph main["Main process"]
    ipc["ipc.ts<br/>channels, timers"] --> services["Services<br/>built in layers.ts"]
    services <--> db[("events.db")]
    services <--> files[("JSON files")]
  end
  window["Window<br/>React, FullCalendar"] --> preload["Preload<br/>window.calendarBridge"]
  preload <--> ipc
  cli["mycal command"] -- "mycal.sock" --> ipc
  services --> net(["Google, iCloud CalDAV,<br/>iCal links"])
  services --> helper["EventKit helper<br/>Swift, child process"] --> mac(["macOS Calendar, Contacts,<br/>Location, Maps"])
  services --> locator["Location module<br/>Node-API"] --> mac
  services --> bar(["Menu bar, Dock,<br/>notifications"])
  services -. "encrypts secrets" .-> keychain[("macOS Keychain")]
  ipc -. "update check" .-> tap(["Homebrew tap"])
```

- **One window at most.** MyCal keeps running in the menu bar when the window closes.
- **The window holds no secrets.** It sees only `window.calendarBridge`.
- **The main process joins events** from Google, iCloud (CalDAV), the calendars on this Mac, and iCal links. The kind of a calendar is in its source ID: see [Calendars by kind](#calendars-by-kind).

## How a request travels

1. The window calls `calendar` (`src/renderer/calendar-api.ts`). Each request is an Effect that fails with `RequestFailed`.
2. The preload (`src/preload/index.ts`) turns the call into `ipcRenderer.invoke` on a channel from `channels` (`src/shared/api.ts`). Each `on…` becomes a listener.
3. `handle` in `src/main/ipc.ts` decodes the arguments with the `Schema` of the request from `REQUEST_ARGS` (`src/shared/api.ts`). Arguments that do not fit are a defect, and go to `problems.log`.
4. The handler runs as the span `ipc.<name>` and answers `{ ok: true, value }` or `{ ok: false, error }`. `sendable` (`src/shared/errors.ts`) makes the error plain data, and `received` makes it an error again in the window.

## Main process

`src/main/index.ts` starts the app. It reads test mode, keeps one window (`newWindow`, `openWindow`), listens for files and links from macOS, and lets only `https:`, `http:` and `mailto:` links leave the app. It opens no window when macOS starts MyCal at login, or when the argument `--background` is there.

### How the services are built

- `src/main/services.ts` has one key for each service (20 keys, the type `MainServices`) and the tools that they share: `Signals`, `reported`, `every`, `asShown`.
- `src/main/layers.ts` builds each service once, in `mainLayer`, and chooses the stand-ins of test mode. No other file does that.
- `src/main/ipc.ts` (`registerIpc`) runs the layer in one `ManagedRuntime`, starts the timers as fibers of it, listens to the signals, and connects each channel to a service.

```mermaid
flowchart BT
  problems["Problems<br/>logProblems, reportProblems"] --> base["Secrets, EventDb, BlockLinks,<br/>MacHelper, DesktopActions, SignIn"]
  base --> files["AccountFile, GoogleClientFile"] --> providers["ProviderAdapters"] --> acc["Accounts, Feeds"]
  acc --> writers["Writers"] --> eng["Blocks, Engine"] --> writes["Writes"] --> held["HeldEvents"]
  held --> alerts["AlertTimers"] --> menubar["MenuBar"] --> ipc["ipc.ts<br/>one ManagedRuntime"]
  acc & eng & writes & alerts -. "emit" .-> signals(["Signals"])
  signals -. "on" .-> ipc
```

A solid arrow means "is built before": a service can use only the services below it.

- **Signals.** A service does not know `ipc.ts` or the services above it. It emits on the `Signals` hub (`eventsChanged`, `accountsChanged`, `syncStatus`, `feedsChanged`, `notice`, `showEvent`, `blocksDue`, `blocksHeld`, `blocksFailing`). `ipc.ts` listens, tells the window, and starts the work that follows.
- **Background work and timers.** `background` in `ipc.ts` and `reported` run an effect that no caller waits for. `every(ms, tick)` is a timer: each tick is a fiber of its own, and a tick that fails does not stop the timer.
- **Problems.** Two layers in `services.ts` write to `problems.log`. `logProblems` is a `Logger` for each `Effect.logWarning` and above. `reportProblems` is an `ErrorReporter` for defects, and for failures in fibers that no caller waits for. `debug-info.ts` keeps the last 50 lines, without mail addresses.
- **Names.** A reported failure names the effects that it came through, from `Effect.fn('area.name')` and `Effect.withSpan('area.name')`. Time comes from `Clock`. `AGENTS.md` has the rules.

### The services

All paths are in `src/main/`.

| Files | What they do |
| --- | --- |
| `accounts/service.ts` | Google and iCloud accounts: tokens, events, writes, sync, people, contacts, rooms. It reads `events.db` first, fills it, and syncs changes. Each account has its own sync state; the window sees the worst one. |
| `accounts/store.ts`, `google-client.ts`, `oauth/` | `accounts.json` and `google-client.json`. Google sign-in with PKCE, and the one-request server on `127.0.0.1` that the browser comes back to. |
| `providers/google.ts`, `providers/icloud/` | Google Calendar v3, People v1, and the Admin directory for the rooms of a Workspace. iCloud over CalDAV. |
| `providers/types.ts`, `providers/edits.ts` | The `ProviderAdapter` interface and the request helpers; time shifts and repeat rules. |
| `store/event-store.ts` | `events.db`. Numbered migrations in the code make its tables. A range counts as held only when it was fetched in full. |
| `pending-writes.ts`, `sync-turns.ts` | The write queue, and the rule that one sync runs at a time. See [Flows](#flows). |
| `feeds/` | Calendars from iCal links: fetch (https only, 30 s, 25 MB), parse with ical.js, keep the text. `import.ts` reads `.ics` files. |
| `macos/eventkit.ts` | Runs the Swift helper for each command: JSON in on stdin or argv, JSON out on stdout. A long-lived `watch` child reports changes in macOS Calendar. |
| `macos/location.ts` | Loads the location module, for the Mac's place and for the place search of Apple Maps. `eventkit.ts` calls it. |
| `engine/`, `blocks.ts`, `block-service.ts` | Blocks. See [Blocks that follow their event](#blocks-that-follow-their-event). |
| `alerts.ts`, `notifier.ts`, `reminders.ts`, `menu-bar-events.ts` | See [Notifications and the menu bar](#notifications-and-the-menu-bar). |
| `command-server.ts`, `command-line.ts`, `hand-over.ts`, `event-links.ts`, `import-files.ts` | See [Outside the window](#outside-the-window). |
| `menu.ts`, `brand.ts`, `desktop.ts` | The app menu, the Dock icon and the menu bar icon. What MyCal does to the Mac outside its window: real, or recorded in test mode. |
| `updates.ts` | Compares the version with the cask in the Homebrew tap. Installs nothing. |
| `json-file.ts`, `settle.ts`, `window-state.ts`, `test-mode.ts` | JSON files with a schema, `settleEach` and `errorMessage`, the size and place of the window, and the checks of [test mode](#test-mode). |

### Calendars by kind

A source ID names one calendar, and its start says the kind (`src/shared/sources.ts`). Each handler in `ipc.ts` uses this to find the part that does the work.

| Kind | Source ID | Test | Events come from | Writes go to |
| --- | --- | --- | --- | --- |
| Google | `google:<account>/<calendar>` | `isGoogleSource` | `events.db`, then Google | The write queue |
| iCloud | `icloud:<account>/<calendar>` | `isICloudSource` | `events.db`, then CalDAV | The write queue, or the account at once |
| This Mac | `mac:<calendar>` | `isMacSource` | The helper, each time | The helper, at once |
| iCal link | `ics:<id>` | `isFeedSource` | The kept text of the link | Nowhere: read-only |

## Window

State is in atoms of `@effect/atom-react`, all in one registry (`registry.ts`). Components read atoms with hooks, and `main.tsx` reads and writes them through the registry. All paths in this section are in `src/renderer/`.

`main.tsx` builds the window in three steps. Listeners (`calendar.on…`) are set in each step, next to the code that they call.

1. **Before the first render:** the settings, the lists, the atoms, and `applyToMainProcess()`, which sends the main process its settings (appearance, open at login, suggestions, rooms, link refresh, notifications, menu bar, menu keys). It runs again on each change in Settings.
2. **The first render,** with `flushSync`, so that the `CalendarHandle` is there from the next line. Code that steers the calendar comes after this line.
3. **The last block,** in this order: the saved view, `loadCalendars`, a file from Finder, the sync state, an event to show (from a notification or a `mycal://` link), the Mac's place for the sky, the first-run flow, the notice about calendars on this Mac, and the question about held block deletes.

| Files | What they do |
| --- | --- |
| `App.tsx` | The layout: sidebar, top bar, banners, calendar, popover, dialogs and toast. |
| `calendar-view.tsx` | The calendar, steered through `CalendarHandle`: `today`, `prev`, `next`, `gotoDate`, `changeView`, `applySettings`, `holdChanges`, `showEvent`, and two ways to draw again. `redraw` uses the events that it has; `reload` fetches. |
| `calendar-events.ts`, `event-copies.ts` | The event feed for FullCalendar. It keeps one fetched range, and on a reload changes only the events that differ (`eventChanges`). |
| `use-panning.ts`, `panning.ts`, `month-scroll.ts`, `year-scroll.ts` | Time without an end: more days are drawn than fit, and the drawn range moves when a pan or a scroll comes to rest. |
| `scroll-sync.ts`, `overlap-layout.ts` | The headers that stay with the grid, and the layout for events at the same time. [DECISIONS.md](DECISIONS.md) has the reasons. |
| `sources.ts`, `asked-list.ts` | The lists from the main process (accounts, Mac calendars, links) as atoms. Hidden, collapsed and ordered calendars, and the color of each. |
| `event-actions.ts`, `pending-delete.ts`, `editing.ts` | What the user does to events, and the logic of the editor and of a drag. A delete waits 5 s for Undo. |
| `CommandMenu.tsx`, `commands.ts`, `setting-commands.ts`, `setting-list.ts` | The command menu. One list of settings feeds Settings and the menu. |
| `dom-effects.ts`, `user-action.ts` | DOM listeners and frames as scoped Effects. A user action from start to finish: `run`, `answer`, `confirmed`, `settled`, and `Cancelled`. |
| `settings.ts`, `storage.ts`, `shortcuts.ts` | The settings atom, `localStorage` (see [What is stored where](#what-is-stored-where)), and the keys of the page. |
| `AccountFlow.tsx`, `kit/`, `*.css` | The first run and "Add an account". The components and the design tokens: see [DEVELOPMENT.md](DEVELOPMENT.md). |

## Flows

### From the start to the first events

```mermaid
sequenceDiagram
  participant M as Main process
  participant W as Window
  participant F as FullCalendar
  M->>M: registerIpc builds the services and starts the timers
  M->>W: create the window
  W->>W: settings, lists, first render (flushSync)
  F->>W: source(range)
  W->>M: events(range)
  M-->>W: stored account events, Mac events, link events
  W->>F: events, in fallback colors
  W->>M: macCalendars, listAccounts (also fills the store), listFeeds
  M-->>W: the lists
  W->>F: reload, change only what differs (colors)
```

### Loading events for a range

```mermaid
sequenceDiagram
  participant F as FullCalendar
  participant E as Event feed
  participant I as ipc.ts
  participant A as Accounts
  participant S as events.db
  participant P as Google or iCloud
  F->>E: source(range)
  E->>I: events(range), unless the same range is cached
  I->>A: events(range)
  A->>S: read(range)
  alt held in full
    S-->>A: events
    A-)P: when fetched 20 s ago or more, fetch again, then eventsChanged
  else not held
    A->>P: fetch now
    A->>S: write(range)
  end
  I->>I: Mac events from the helper, beside the accounts
  I->>I: then link events, from the kept text
  I->>I: asShown adds pending writes and block marks
  I-->>E: events and errors
  E-->>F: filtered, stacked, colored
```

Each `events` request also starts a new alert plan and a menu bar refresh. Mac events are never stored.

### Where a write goes

```mermaid
flowchart TD
  change["createEvent, updateEvent,<br/>deleteEvent in ipc.ts"] --> kind{"Source ID"}
  kind -- "mac:" --> helper["Helper writes at once"]
  kind -- "google:" --> queue["Write queue<br/>pending_writes"]
  kind -- "icloud:" --> plain{"Plain event?"}
  plain -- "yes" --> queue
  plain -- "no" --> direct["Account writes at once,<br/>then changedHere"]
  queue --> perform["performWith<br/>sends to the account"]
  helper & perform & direct --> old["Old links<br/>blocks.follow, blocks.forget"]
  perform & direct --> eng["engine.originalChanged"] --> pass["engine.pass"]
```

- **A plain iCloud event** has no guests, no repeat and is not special (`canWaitForICloud`). An edit or a delete also needs a strong revision and the UID that MyCal holds (`iCloudBase`).
- **`performWith`** (`layers.ts`) is where the queue, the old links and the engine meet. After a sent update or delete it calls `blocks.follow` or `blocks.forget`, then `engine.originalChanged`. The queue then emits `blocksDue`, and `ipc.ts` runs `engine.pass`.
- **`Writers`** gives the old links one writer for each kind of calendar: the helper, the account, or the account with an iCloud revision.
- **A delete carries the UID that the window showed.** Without it, the delete is refused (`unidentified`).
- **Other changes** (an answer to an invitation, a move, a working location) go to the account at once. For a Google calendar the queue drains first, so the order stays.

### A queued edit

```mermaid
sequenceDiagram
  participant W as Window
  participant Q as Write queue
  participant A as Account
  W->>W: the user drags an event, and answers the questions that apply
  W->>Q: updateEvent(change)
  Q->>Q: add to pending_writes in events.db
  Q-->>W: done at once, the event is pale ("is-saving") with no actions
  Q->>A: send, in order, each account on its own
  alt saved
    Q->>W: remove the write, eventsChanged
  else offline, signed out, busy or 5xx
    Q->>Q: keep it and try again later
  else refused
    Q->>W: remove the write, notice "… was not saved", the event goes back
  end
```

The queue tries again every 30 s, when an account answers again, after sign-in, when the Mac wakes, at ⌘R, before MyCal quits, and at the next start.

### Staying in sync

| Timer (main process) | Every | What it does |
| --- | --- | --- |
| Fill the store | 30 min | Events from 3 months back to 12 months ahead, when the last fill is 6 h old or more |
| Sync changes | 60 s, and when the window gets the focus | Only what changed, then `engine.pass`. An iCloud calendar is asked every 5 min, or every 60 s while the window has the focus, and waits longer after a failed poll |
| Send waiting writes | 30 s | The write queue |
| Calendars from links | 15 min, or as set | Fetch each link again |
| Plan alerts | 60 s | The notification timers |
| Contacts | 1 h | The contacts of each account, once a day |

**One sync at a time** (`sync-turns.ts`). A timer tick is skipped while a sync runs. A focus sync waits for the sync that runs, and then runs unless a sync with the window in front ran in the last 30 s. At wake and at ⌘R, `catchUp` in `ipc.ts` drains the queue, syncs, fetches the links, and runs `engine.retry`.

**iCloud sync.** MyCal reads a calendar's sync token before the ranged read, and stores each token with the events that it describes. A changed resource replaces every stored occurrence of it. A bad or incomplete answer never erases stored events: it causes a full read of the range.

The main process tells the window what changed. The window also reloads every minute while it is in view, and when the Mac is online again.

| Cause | Channel | What the window does |
| --- | --- | --- |
| Sync, fill, settled write, link text, macOS change, import | `onEventsChanged` | `view.reload()`: fetch again, change what differs |
| An account is signed out, or back | `onAccountsChanged` | Loads the accounts again |
| The sync state or the count of failing blocks changed | `onSyncStatus` | Updates the sync line |
| The errors of a link changed | `onFeedsChanged` | Loads the links again |
| The helper's `watch` reported a change | `onMacCalendarsChanged` | Loads the Mac calendars again |
| The guard holds block deletes | `onHeldBlocks` | Asks "Delete them" or "Keep them" |
| A refused write, or a warning about a block | `onNotice` | Shows a toast |
| A click on a notification or a menu bar event, or a `mycal://` link | `onShowEvent` | Takes the event or the link, and shows the event |

### Notifications and the menu bar

1. `notifier.ts` reads the events that MyCal holds for the next 28 days (`HeldEvents`, no network) and finds each alert. It leaves out muted calendars, declined events, blocks, working locations and unsaved events.
2. Each alert due in the next 10 minutes gets a timer. 20 s before it, the event is read again. At the time, MyCal checks that the alert is still due and shows the notification.
3. The plan is made again every minute, after each change to events, and when Settings change.
4. `menu-bar-events.ts` shows the next event of today from the same `HeldEvents`. Its choices are in `menu-bar.json`, so they also apply when MyCal starts without a window.
5. ⌘Q closes the window and takes MyCal out of the Dock. MyCal stays in the menu bar, and the menu there quits it.

### Quitting

The `before-quit` listener in `ipc.ts` does this, in order:

1. The window sends a delete that waits for Undo (`onQuit`), and the write queue drains. Both together get 5 s at most.
2. The command socket closes.
3. The runtime ends (2 s at most). This stops the timers, the alerts and the helper's `watch`, and closes `events.db`. Writes that are left go out at the next start.

## Blocks that follow their event

A block is a copy of an event on another calendar. It holds the time, as "Busy" or with the details. A block follows its original, whatever app or person changed the original. [DECISIONS.md](DECISIONS.md) has the rules and the reasons.

### What is where

There are two ways. The **engine** (`src/main/engine/`) follows tagged blocks on Google and iCloud calendars. The **old links** (`blocks.json`; `blocks.ts`, `block-service.ts`) are for a block with a calendar on this Mac at either end, or of an event from an iCal link. An old link follows only what MyCal changes. `isOldLink` in `engine/migrate.ts` decides which way applies.

| File in `engine/` | What it has |
| --- | --- |
| `io.ts` | `BlockIO`: the only way the engine reaches a calendar (`readBlock`, `readOriginal`, `write`, `create`). `blockIO` in `layers.ts` builds it from `blockFacts`, `originalFacts`, `writeBlock` and `createBlock` of `Accounts`. |
| `tag.ts` | Reads and writes the tag, and makes the hashes. |
| `reads.ts` | Judges what a provider answered: a block is managed, unmanaged, gone or unknown. Unknown never leads to a write. |
| `decide.ts` | Pure. Maps the two reads to one action: `none`, `defer`, `observe`, `replan`, `update` or `delete`. |
| `record.ts`, `store.ts` | What MyCal knows of each block, and each change from one state to the next. The row schemas of the three tables. |
| `engine.ts`, `guard.ts` | The pass, the check, held and sent deletes, and `shown`. `guard.ts` has only the count rule, `holds`. |
| `actions.ts` | What the user does: `create`, `remove`, `removeUntagged`, `move`, `blocksFrom`, `removeAccount`. |
| `migrate.ts` | Tags the block of each link in `blocks.json` once, and retires the link. |

**The tag.** Each block carries a tag on the event itself, so each Mac that sees the tag can follow the block. Google keeps it in the private extended properties (`mycal-…`), and iCloud keeps it as `X-MYCAL-…` properties next to `X-MYCAL-BLOCK:1`. Its fields: `cal` (a hash of the source ID of the original's calendar), `id` (the event ID of the original), `uidh` (a hash of its iCalendar UID), `slot` and `series` (which occurrence of which series), `mode` (`busy` or `details`) and `src` (the version of the original that the block was written from).

### The states of a block

`events.db` has three tables for the engine. `block_seen` has one row for each block that MyCal knows, apart from the stored events. `block_deletes` has the deletes that the guard counts or holds. `block_records` has the tag that an old link is to get, saved before the write.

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

- **Followed** is `managed` or `unmanaged-now` (the tag is gone or not valid, or the event is not a plain event now). **Gone** is `removed` or `detached` (untagged by "Keep them"). A gone row keeps only what is needed to see that the block is back.
- The functions on the `block_seen` arrows are in `record.ts`. The functions on the `block_deletes` arrows are in `engine.ts`. A `confirmed` delete is dropped after one day; the guard counts it until then.
- `later` and `dueAgain` change when a followed block is checked next, not its state. After 3 failures in a row a block counts as failing.
- **Two fingerprints.** `prints` on a followed row is the stored versions of the block and of its original; a change in either makes the block due. `batch` names the blocks that a question to the user was about, so an answer never applies to other blocks.

### A check

```mermaid
sequenceDiagram
  participant E as Engine
  participant S as events.db
  participant B as BlockIO
  E->>E: pass starts with migrateLinks, recover, takeInventory
  E->>S: plan the blocks that are due or whose prints changed
  loop each block, least recently checked first, 40 reads at most
    E->>B: readBlock, then readOriginal
    E->>E: decide
    opt update
      E->>B: write with the version from the read
    end
    opt delete
      E->>E: keep for the guard
    end
  end
  alt the guard holds
    E->>S: mark the deletes as held, emit blocksHeld
  else
    E->>B: read again when the read is older than 30 s, then delete
  end
```

- **When a pass runs:** at the start after the first drain, after each sync, and after each settled write (`blocksDue`). `engine.retry`, at wake and at ⌘R, also makes the failed blocks due.
- **Queued originals wait.** A block whose original has a write in the queue is skipped until the write is sent (`queued`).
- **One at a time.** One lock covers `pass`, `retry`, `originalChanged`, `answerHold` and each function of `actions.ts` but `blocksFrom`. `shown` and `held` do not take it.
- **Writes** send the version from the read. A conflict or an unclear answer is planned again from new reads. A block whose calendar does not answer waits longer each time and goes to the back.

### What the user does

| Action | Where | Rule |
| --- | --- | --- |
| "Block on…" | `engine.create`, or `blocks.create` for an old link | Reads the original, makes the block, and reads it back. A create is never sent again. |
| "Remove block" | `engine.remove`, `engine.removeUntagged`, or `blocks.remove` | Deletes only while the block is still a block of the original that the window showed. |
| A delete of an original | `engine.originalChanged(…, 'deleted')` | When the account confirmed the delete for that UID, the blocks go at once, outside the guard. |
| An edit, or an answer to an invitation | `engine.originalChanged(…, 'changed')` | The blocks are checked first at the next pass. Nothing is deleted at once. |
| A move to another calendar | `engine.move` | Each block follows once, when the event at the new place has the same UID. |
| "Delete them" or "Keep them" | `engine.answerHold` | Applies only when `batch` matches. "Keep them" is recorded for each block on this Mac. |
| Removing an account | `engine.blocksFrom`, `engine.removeAccount` | The queue drains first. With the user's yes and a matching `batch`, the blocks of that account are deleted. |

### What the window gets

- **Marks on events.** `asShown` (`services.ts`) is the one view for the window, the menu bar and the `mycal` command. It adds the pending writes, asks `engine.shown(events)` for the links and the stopped blocks, and marks the events with `annotateBlocks` and `markStopped`.
- **Stopped blocks.** `blockStopped` on an event is `changed` (the block is `unmanaged-now`) or `failing`.
- **Held deletes.** The engine emits `blocksHeld`, and the window gets `onHeldBlocks`. At its start the window asks `heldBlocks`.
- **Failing blocks.** The engine emits `blocksFailing` after each pass. The count goes to the window as `blocks` in the sync status.

## Outside the window

- **The `mycal` command.** `resources/cli/mycal` is a shell script that runs `cli/mycal.mjs` (built from `src/cli/mycal.ts`) with MyCal's own Node. The command sends one line of JSON to `mycal.sock` and reads one line back. `src/shared/commands.ts` has the requests: `events`, `next`, `calendars` and `open`. When MyCal does not run, the command starts it with `--background`.
- **The server.** `command-server.ts` answers from `HeldEvents`, so it asks no account unless the request says `refresh`. The names and colors of the calendars come from the window (`setCalendarList`) and are kept in `calendars.json` for a start without a window.
- **The link on the `PATH`.** `command-line.ts` links the command into `/usr/local/bin` from Settings. Homebrew makes its own link.
- **Things from macOS.** `index.ts` listens to `open-file` (an `.ics` file) and `open-url` (a `mycal://event?…` link, `src/shared/event-links.ts`). Each goes into a `HandOver` (`hand-over.ts`). `ipc.ts` opens the window and sends `onImportFile` or `onShowEvent`, and the window takes it with `takeImportFile` or `takeOpenedLink`.

## What is stored where

All files are in the profile folder, `~/Library/Application Support/MyCal/`.

| File | What it holds | Encrypted |
| --- | --- | --- |
| `accounts.json` (mode 600) | Google and iCloud accounts and their credentials | Refresh tokens and app-specific passwords |
| `google-client.json` (mode 600) | The user's own Google client ID and secret | Yes |
| `events.db` (SQLite, WAL) | Google and iCloud events and the ranges held, calendar lists, sync tokens, the write queue, the text of links, the names and addresses of contacts, the three block tables, and main-process settings (saved people, contact suggestions from Google and from this Mac, Workspace rooms, link refresh) | Only the address of each link |
| `blocks.json` | The old links between a block and its event | No |
| `notifications.json` | Notifications on or off, muted calendars | No |
| `menu-bar.json` | What the menu bar shows: hidden calendars, all-day events, the clock format, how many days | No |
| `calendars.json` | The calendars as the window lists them (ID, name, account, color), for the `mycal` command | No |
| `mycal.sock` (mode 600) | The socket for the `mycal` command. It is there while MyCal runs | No |
| `problems.log` | The last 50 problems, with no mail addresses | No |
| `window-state.json` | The size and place of the window | No |
| `localStorage` of the window | See the keys below | No |

The `localStorage` keys: `settings` (all settings, with the Mac's place for the sky to 0.1°), `view` (the last view), `sidebar-order`, `hidden-accounts` and `collapsed-groups` (the sidebar), `default-calendar` (for a new event), `welcome-seen` (the first-run mark), `mac-notice-shown` (the day of the last notice about calendars on this Mac) and `update-dismissed` (the version of a dismissed update).

The main process never stores Mac events, Contacts results or the Mac's place.

## Security

`README.md` says what the user is told about access and privacy. For a contributor:

- **The window is sandboxed,** with context isolation and a CSP that starts from `default-src 'self'`. Tokens stay in the main process.
- **Encryption** uses Electron `safeStorage`, whose key is in the macOS Keychain. A value from an old key is encrypted again at the next read.
- **Network.** Google (Calendar, People, Admin directory) and iCloud CalDAV over https. Links over https only. The update check reads the Homebrew tap. A place search goes to Apple Maps through the location module.
- **macOS permissions.** The helper has the permissions for calendars and contacts. MyCal itself has the permission for location, and the location module rounds the place to 0.1°.

## Test mode

The end-to-end tests (`e2e/`, Playwright) run the built app against stand-ins. `layers.ts` chooses them, and `src/main/test-mode.ts` checks that they are safe.

```mermaid
flowchart LR
  pw["Playwright test"] -->|"MYCAL_E2E=1 and the paths"| app["MyCal, built in out/"]
  app -->|"http on loopback"| fg["fake-google.ts<br/>OAuth, Calendar, People,<br/>rooms, links, cask"]
  app -->|"http on loopback"| fi["fake-icloud.ts<br/>CalDAV"]
  app -->|"runs as the helper"| fh["fake-helper.ts<br/>reads and writes a JSON file"]
  app --> rec["recordingDesktop<br/>notifications, clipboard, links"]
  pw -->|"reads"| rec
```

Test mode fails closed:

- It is off unless `MYCAL_E2E=1`, and a packaged app refuses it.
- The profile must be a folder in the system's temporary folder. The Google and iCloud stand-ins must be on loopback. Each other network call from the main process throws.
- Nothing touches the Keychain, the Dock, the menu bar, notifications, the clipboard or the browser.
- The window is hidden, and the timers run fast (sync, links and iCloud every second).

A page error fails a test. `e2e/app.packaged.ts` also starts the packaged app once, with an empty profile.

## Build and release

```mermaid
flowchart LR
  push["push to a branch"] --> check["check (Linux)<br/>types, lint, workflow lint, format,<br/>unused code, copied code, unit tests"]
  check -->|"app files changed, and main<br/>or an open pull request"| build["build (macOS)<br/>pnpm build"]
  build --> e2e["end-to-end tests"] --> pack["app and DMG,<br/>then start the packaged app"]
  pack -->|"main"| release["GitHub release<br/>and the Homebrew cask"]
  push -->|"main, and kit, CSS<br/>or design changed"| sb["Storybook to GitHub Pages"]
```

- **`pnpm build`** runs `scripts/build-helper.sh` (the Swift helper with `swiftc`, the location module with `clang`), then `electron-vite` (main process, preload as CommonJS, window), then `vite build -c vite.cli.config.ts` (the `mycal` command).
- **`electron-builder`** (`electron-builder.yml`) makes the app and the DMG. It also packs `bin/mycal` and `cli/mycal.mjs`, and registers `.ics` files and `mycal://` links.
- **Signing, the version and the cask** are in [RELEASING.md](RELEASING.md). The icons are in [BRANDING.md](BRANDING.md).

## Other folders

| Folder | What is in it |
| --- | --- |
| `src/preload`, `src/shared` | The bridge that exposes `window.calendarBridge`. The API, the channels, the errors and the types that both processes use, and the requests of the `mycal` command |
| `src/cli` | The `mycal` command |
| `native/eventkit-helper`, `native/location` | The Swift helper, and the Node-API module for Core Location and MapKit |
| `e2e` | End-to-end tests and the three stand-ins |
| `scripts`, `configs` | Helper build, icon files, release notes, the Homebrew cask, the backlog, `unused-members.ts`, `measure/`, `name-dev-electron.sh`, `dist-notarized.sh`. The project's own oxlint rules |
| `build`, `resources` | The app icon and the entitlements. The files that the app ships (`bin`, `brand`, `cli/mycal`) |
| `docs` | These documents, the design mockup and the brand files |
