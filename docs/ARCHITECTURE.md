# Architecture

MyCal is an Electron app with two processes. The **main process** owns every account, token, file and network call. The **window** (the renderer) draws the calendar and asks the main process for everything through one typed API, `calendar` in `src/renderer/calendar-api.ts`. A small **Swift helper** talks to macOS Calendar and Contacts for the main process, and a small native module asks macOS where the Mac is.

- [The parts](#the-parts)
- [Main process](#main-process)
- [Window](#window)
- [How the main flows work](#how-the-main-flows-work)
- [Blocks that follow their event](#blocks-that-follow-their-event)
- [What is stored where](#what-is-stored-where)
- [Security](#security)
- [Test mode](#test-mode)
- [Build and release](#build-and-release)
- [Folders](#folders)

## The parts

```mermaid
flowchart LR
  subgraph window["Window: renderer, sandboxed"]
    ui["React UI<br>kit components on Base UI"]
    grid["FullCalendar grid<br>panning, endless scroll"]
    feed["Event feed<br>one range cached, diffed"]
  end

  preload["Preload<br>window.calendarBridge"]

  subgraph main["Main process"]
    ipc["ipc.ts<br>wires every service"]
    accounts["Accounts<br>tokens, sync, people, contacts"]
    queue["Write queue"]
    feeds["Calendars from links"]
    engine["Block engine<br>tags, checks, guard"]
    blocks["Old block links<br>Mac calendars, iCal links"]
    alerts["Notifications"]
    store[("events.db<br>SQLite")]
    files[("JSON files<br>accounts, blocks, prefs")]
  end

  helper["EventKit helper<br>Swift, child process"]
  locator["Location module<br>Node-API, in the main process"]
  keychain[("macOS Keychain<br>safeStorage key")]
  google(["Google Calendar<br>and People API"])
  links(["iCal links"])
  mac(["macOS Calendar,<br>Contacts, Location"])
  tap(["Homebrew tap<br>on GitHub"])

  ui --> preload
  grid --> feed --> preload
  preload <--> ipc
  ipc --> accounts & queue & feeds & engine & blocks & alerts
  queue --> accounts & engine
  engine --> accounts
  engine <--> store
  accounts <--> store
  feeds <--> store
  queue <--> store
  accounts --> google
  feeds --> links
  ipc --> helper --> mac
  ipc --> locator --> mac
  accounts -. "encrypts refresh tokens" .-> keychain
  feeds -. "encrypts links" .-> keychain
  ipc -. "update check" .-> tap
  blocks --> files
```

- **One window.** MyCal keeps running in the menu bar when the window closes. Opened at login, it starts with no window.
- **The window holds no secrets.** It sees only `window.calendarBridge` (`src/shared/api.ts`). The preload script (`src/preload/index.ts`) turns each call into `ipcRenderer.invoke` on a channel from `channels`, and each `on…` into a listener.
- **Every request's arguments are checked.** `REQUEST_ARGS` in `src/shared/api.ts` has a `Schema` for each request's arguments, typed against `CalendarApi`, and the main process decodes them before the handler runs. The types the window sends, such as `EventFields`, are derived from those schemas in `src/shared/types.ts`. Arguments that do not fit are a bug in the window: a defect, written to `problems.log`.
- **Typed failures reach the window.** A handler that fails answers `{ ok: false, error }` with the error's tag and fields as plain data (`sendable` in `src/shared/errors.ts`), because Electron's `contextBridge` keeps only an error's message. The preload exposes these answers as `window.calendarBridge`. The window asks through `calendar` (`src/renderer/calendar-api.ts`): each request is an Effect that fails with `RequestFailed`, whose message is the one the main process's error gave, such as `ApiError` or `Offline`. A defect fails it the same way and goes to `problems.log`.
- **The main process joins events** from Google, direct iCloud, the calendars on this Mac, and iCal links.

## Main process

`src/main/index.ts` starts the app. It reads test mode, keeps one window (`newWindow`, `openWindow`), restores the window's size and place (`window-state.ts`), and lets only `https:`, `http:` and `mailto:` links leave the app. `src/main/layers.ts` builds every service below as an Effect layer, each under its key from `services.ts`, and chooses test mode's stand-ins. `src/main/ipc.ts` (`registerIpc`) runs them in one runtime, starts the timers as fibers of it, and connects each channel to a service. The runtime ends when MyCal quits, after the waiting writes went out.

```mermaid
flowchart TB
  ipc["ipc.ts"]
  subgraph acc["accounts/"]
    service["service.ts<br>tokens, events, writes,<br>sync, people, contacts"]
    accstore["store.ts<br>accounts.json"]
  end
  subgraph auth["oauth/"]
    oauth["oauth.ts<br>sign-in with PKCE"]
    loop["loopback.ts<br>one-shot 127.0.0.1 server"]
  end
  google["providers/google.ts<br>Calendar v3, People v1"]
  eventstore["store/event-store.ts<br>events.db"]
  queue["pending-writes.ts<br>write queue"]
  feeds["feeds/<br>service.ts, ics.ts, import.ts"]
  eventkit["macos/eventkit.ts<br>runs the helper"]
  engine["engine/<br>tags, reads, decide,<br>guard, migration"]
  blocks["blocks.ts, block-service.ts"]
  alerts["alerts.ts, notifier.ts,<br>reminders.ts"]
  other["menu.ts, brand.ts, updates.ts,<br>import-files.ts, debug-info.ts,<br>desktop.ts, google-client.ts"]

  ipc --> service & queue & feeds & eventkit & engine & blocks & alerts & other
  engine --> service & eventstore & blocks
  service --> accstore & oauth & google & eventstore
  oauth --> loop
  queue --> service & eventstore & engine
  feeds --> eventstore
  blocks --> service & eventkit
  alerts --> service & eventkit & feeds
```

| Part | What it does |
| --- | --- |
| `accounts/service.ts` | Google and direct iCloud accounts. Keeps Google access tokens in memory and renews them 60 s before expiry or after a 401. Reads events from `events.db` first, fills the store, syncs changes, and routes writes and replies. Person lookup and Google contact suggestions use Google only. Each account has its own sync state; the window sees the worst one. |
| `providers/icloud/` | Discovers and reads iCloud calendars over CalDAV. Applies ranged snapshots or collection deltas to `events.db`. Checks the original event version against a fresh read before a conditional write. |
| `accounts/store.ts` | `accounts.json`: each account with its refresh token, encrypted. |
| `oauth/` | Sign-in with PKCE. The browser comes back to a one-shot server on `127.0.0.1` that checks `state` and closes after one request or 5 minutes. |
| `google-client.ts` | The Google client ID and secret: the user's own (encrypted in `google-client.json`), or one built into the app from `.env.local`. |
| `providers/google.ts` | Google Calendar v3 and People v1: list, create (with a fixed ID, so a retry makes no copy), update, import, delete, move, answer, colors, free/busy for a calendar that is not shared. |
| `store/event-store.ts` | `events.db`, see [What is stored where](#what-is-stored-where). A range counts as held only when it was fetched in full. Its tables come from numbered migrations in the code, and `effect_sql_migrations` records which ran. |
| `pending-writes.ts` | The write queue: changes to Google calendars wait here and are sent in order, each account on its own. See [An edit](#an-edit-on-a-google-calendar). |
| `feeds/` | Calendars from iCal links: fetch (https only, 30 s, 25 MB), parse with ical.js, keep the text, refresh on a timer. `import.ts` reads `.ics` files for File > Import. |
| `macos/eventkit.ts` | Runs the Swift helper (`native/eventkit-helper`) for each command: JSON in on stdin or argv, JSON out on stdout. A long-lived `watch` child reports changes in macOS Calendar. Mac events are never stored. |
| `macos/location.ts` | Loads the location module (`native/location`) and asks it for the status and the place. Test mode asks the fake helper instead. |
| `engine/` | Makes each block follow its original, whatever app changed it. A block is a copy of an event on another calendar that holds the time, as "Busy" or with the details, and carries a tag that names its original. See [Blocks that follow their event](#blocks-that-follow-their-event). |
| `blocks.ts`, `block-service.ts` | The old way: links between event and block in `blocks.json`, followed only when MyCal changes the event. Still used for blocks that involve a calendar on this Mac, until those go (#233), and for blocks of events from iCal links. `annotateBlocks` marks blocks for the window, from the tags and from these links. |
| `alerts.ts`, `notifier.ts`, `reminders.ts` | Notifications: plans a timer for each alert in the next minutes, reads the event again just before it, and shows a macOS notification with a Join button for a meeting link. |
| `menu.ts`, `brand.ts` | The app menu with keys the user can change; the Dock icon and the menu bar icon. |
| `updates.ts` | Compares the version with the cask in the Homebrew tap. Installs nothing. |
| `import-files.ts` | An `.ics` file opened from Finder: kept until the window takes it. |
| `debug-info.ts` | `problems.log` (last 50 problems, no mail addresses) and Help > Copy Debug Info. |
| `desktop.ts` | Notifications, clipboard and opening links: real, or recorded in test mode. |

## Window

`src/renderer/main.tsx` builds the window's parts and starts them in this order:

1. The settings (`settings.ts`, kept in `localStorage`), the lists (`sources.ts`), the popover, the actions and the menus. Their state is in atoms of `@effect/atom-react`, all in one registry (`registry.ts`): components read them with its hooks, and `main.tsx` reads and writes them through the registry.
2. `applyToMainProcess()`: light or dark, open at login, contact suggestions, feed refresh, notifications and menu keys. It runs again on every change in Settings.
3. The first render, with `flushSync`, so the calendar can be steered from the next line on. FullCalendar asks for its first events at once.
4. The listeners for what the main process reports (`onEventsChanged`, `onAccountsChanged`, `onSyncStatus` and more).
5. The view the user had last, then `loadCalendars()`: the lists of Mac calendars, accounts and links.
6. A file opened from Finder, the known sync state, an event from a clicked notification, the Mac's place for the sky, and Contacts access.
7. The first-run flow, when there is nothing to show yet.

| Part | What it does |
| --- | --- |
| `App.tsx` | The layout: sidebar (logo and sky, mini month, people, accounts and calendars, sync line), top bar, banners, calendar, popover, dialogs and toast. Sets the theme and motion marks on `<html>` and draws the Dock icon. |
| `calendar-view.tsx` | The calendar. `createSteering()` holds FullCalendar's options and the `CalendarHandle` the app steers it with (`today`, `gotoDate`, `changeView`, `reload`, `applySettings`, `showEvent`). The component is memoized: it draws again only through that handle. |
| `calendar-events.ts` | The event feed: FullCalendar's event source. Keeps one fetched range, filters and stacks events, and on a reload changes only the events that differ (`eventChanges` in `event-copies.ts`), so nothing flickers. While a pointer is down it holds changes back until the pointer is up, because a drag holds on to its event. |
| `use-panning.ts`, `month-scroll.ts`, `year-scroll.ts` | Time without an end. FullCalendar shows fixed ranges; MyCal draws weeks, months or years on each side and moves the drawn range when a pan or scroll comes to rest. |
| `scroll-sync.ts` | Keeps the day headers, the all-day row and the hour labels with the grid. FullCalendar's free package leaves this to a paid plugin; `docs/DECISIONS.md` has the reasons. |
| `overlap-layout.ts`, `event-copies.ts` | MyCal's own layout for events at the same time, and the stacks of copies of one event on several calendars. |
| `sources.ts`, `asked-list.ts` | The lists from the main process (accounts, Mac calendars, links) as atoms, asked for again only on purpose. A new request interrupts one that still runs, as that one may be from before the change. Hidden, collapsed and ordered calendars, and each calendar's color. |
| `event-actions.ts`, `pending-delete.ts` | What the user does to events. A delete waits 5 s for Undo, and is sent at once when the window closes or MyCal quits. |
| `AccountFlow.tsx` | The first run and "Add an account", step by step: this Mac, Google, a link. |
| `kit/` | MyCal's components on Base UI, each with a Storybook story. They read the design tokens only. |
| `tokens.css`, `themes.css`, `motion.css` | The tokens (Classic, with `light-dark()`), the other themes as token values (Daylight, Pebble, Dial), and the motion settings. `calendar-theme.css` restyles FullCalendar's Forma theme. |

## How the main flows work

### From the start to the first events

```mermaid
sequenceDiagram
  participant M as Main process
  participant W as Window
  participant F as FullCalendar
  M->>M: registerIpc: open events.db, refresh links,<br>watch macOS Calendar, send waiting writes, plan alerts
  M->>W: create the window
  W->>W: settings, lists, first render (flushSync)
  F->>W: source(range)
  W->>M: events(start, end)
  M-->>W: stored Google events, Mac events, link events
  W->>F: events, in fallback colors
  W->>M: macCalendars, listAccounts, listFeeds
  M->>M: listAccounts also fills the store
  M-->>W: the lists
  W->>F: reload: fetch again, change only what differs (colors)
```

### Loading events for a range

```mermaid
sequenceDiagram
  participant F as FullCalendar
  participant E as Event feed
  participant I as ipc.ts
  participant A as Accounts
  participant S as events.db
  participant G as Google
  participant H as Swift helper
  F->>E: source(range)
  alt the same range is cached
    E-->>F: cached events
  else
    E->>I: events(start, end)
    par Google accounts
      I->>A: events(range)
      A->>S: read(range)
      alt held in full
        S-->>A: events
        opt fetched 20 s ago or more
          A-)G: fetch again in the background, then events changed
        end
      else not held
        A->>G: fetch now
        A->>S: write(range)
      end
    and calendars on this Mac
      I->>H: events start end
    and calendars from links
      I->>I: parse the kept text
    end
    I->>I: add pending writes and block marks
    I-->>E: events
    E-->>F: filtered, stacked, colored
  end
```

The window caches one range, plus the lists. The main process keeps access tokens, calendar lists and parsed links in memory, and Google events in `events.db`. Mac events are read from the helper each time.

### An edit on a Google calendar

```mermaid
sequenceDiagram
  participant U as User
  participant W as Window
  participant Q as Write queue
  participant A as Accounts
  participant G as Google
  U->>W: drag an event
  W->>W: ask "This event or all?" and "Email guests?" when needed
  W->>Q: updateEvent(change)
  Q->>Q: add to pending_writes in events.db
  Q-->>W: done at once
  W->>W: reload: the event shows its new place,<br>pale ("is-saving"), with no actions
  Q->>A: send, in order
  A->>G: PATCH
  alt saved
    Q->>Q: remove the write
    Q->>W: events changed: the event looks normal again
  else offline, signed out, busy or 5xx
    Q->>Q: keep it and try again later
  else refused
    Q->>Q: remove it
    Q->>W: notice: "The change to … was not saved", and the event goes back
  end
```

- **When the queue tries again:** every 30 s, when an account answers again, after sign-in, when the Mac wakes, at ⌘R, before MyCal quits (at most 5 s), and at the next start.
- **Calendars on this Mac** do not use the queue: the helper writes the change at once.
- **Blocks follow.** Once the queue has removed a sent write, the engine checks that event's blocks at once. A delete the user made is not counted by the mass-delete guard.

### Staying in sync

| Timer (main process) | Every | What it does |
| --- | --- | --- |
| Fill the store | 30 min | Google events from 3 months back to 12 months ahead, when the last fill is 6 h old or more |
| Sync changes | 60 s, and when the window gets the focus (unless a sync ran with the window in front in the last 30 s) | Only what changed, with each calendar's sync token; then a pass of the block engine. An iCloud calendar is asked every 5 min, and every 60 s while the window has the focus; after a failed poll it waits longer in both cases |
| Send waiting writes | 30 s | The write queue |
| Calendars from links | 15 min, or as set | Fetch each link again |
| Plan alerts | 60 s | The notification timers |
| Contacts | 1 h | Each account's contacts, once a day |

The main process tells the window what changed, and the window reacts:

```mermaid
flowchart LR
  sync["sync, fill, saved write,<br>link text, macOS change"] --> ec["onEventsChanged"] --> reload["view.reload():<br>fetch again, change what differs"]
  signout["account signed out<br>or back"] --> ac["onAccountsChanged"] --> accounts["load accounts again"]
  state["sync state changed"] --> ss["onSyncStatus"] --> line["sync line"]
  linkerr["a link's errors changed"] --> fc["onFeedsChanged"] --> feeds["load links again"]
  macwatch["helper watch: changed"] --> mc["onMacCalendarsChanged"] --> maccals["load Mac calendars again"]
```

The window also reloads every minute while it can be seen, and when the Mac comes back online.

### Notifications

1. `notifier.ts` reads the events MyCal holds for the next 28 days, with no network for Google, and finds each alert. Muted calendars and declined events, blocks, working locations and unsaved events are left out.
2. Each alert due in the next 10 minutes gets a timer. 20 s before it, the event is read again; at the time, MyCal checks that it is still due and shows the notification.
3. A click opens the window on the event. The plan is made again every minute, after every change to events, and when Settings change.

## Blocks that follow their event

A block follows its original whatever app or person changed the original: Google Calendar, iCloud, another Mac, the organizer. `docs/DECISIONS.md` (2026-11-28) has the rules and what was accepted; `src/main/engine/` has the code. It covers Google and direct iCloud calendars; blocks that involve a calendar on this Mac, or of an event from an iCal link, keep the links of `blocks.json`.

### The tag

Each block carries a tag on the event itself: Google keeps it in the event's private extended properties (`mycal-v`, `mycal-cal`, …), iCloud as `X-MYCAL-*` properties next to `X-MYCAL-BLOCK:1`. `engine/tag.ts` reads and writes it. Any Mac that sees the tag knows and follows the block.

| Field            | What it holds                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------ |
| `cal`            | A hash of the original's calendar (its source ID), so a shared calendar shows no address   |
| `id`             | The original's event ID                                                                    |
| `uidh`           | A hash of the original's iCalendar UID: a reused ID with another event is not the original |
| `slot`, `series` | Which occurrence of which series; empty for a single event                                 |
| `mode`           | `busy` or `details`                                                                        |
| `src`            | The original's version the block was written from                                          |

### What `events.db` keeps

| Table | What it holds |
| --- | --- |
| `block_seen` | The blocks MyCal knows, apart from the stored events, so a block or original out of the kept range is still checked. A row is in one of two states. Followed: its tag, what MyCal last saw, and when to check it next. Gone (removed, or untagged by "Keep them"): only what is needed to notice that it is back |
| `block_deletes` | Deletes that wait for the user, that may have gone (read back at the next check), and those sent in the last day, for the guard |
| `block_records` | The tag a link of `blocks.json` is getting, so a restart knows its own tag |

### A check

```mermaid
sequenceDiagram
  participant T as Timer or queue
  participant E as Engine
  participant S as events.db
  participant B as Block's calendar
  participant O as Original's calendar
  T->>E: pass (after a sync, or a change the user made)
  E->>S: new tagged events; blocks due or whose stored copies changed
  loop each, least recently checked first, within a budget of reads
    E->>B: read the block
    E->>O: read the original by its ID
    E->>E: decide (pure)
    alt update
      E->>B: write with If-Match
    else delete
      E->>E: keep for the guard
    end
  end
  E->>E: guard: hold many deletes, or send them
  E->>B: delete with If-Match
```

- **Reads.** `engine/reads.ts` judges what a provider answered. A block that is not a plain single event without guests, or whose tag is not valid, is unmanaged. An original that cannot be read, or whose UID or occurrence does not match the tag, is unknown, and unknown never leads to a write. Each provider decides which answers mean "deleted" (`googleBlockFacts` and `googleOriginalFacts` in `providers/google.ts`, `blockFacts` and `originalFacts` in `providers/icloud/client.ts`).
- **`decide`** (`engine/decide.ts`) maps the two reads to an action: nothing, wait, update, delete, or only note what was seen. It is pure and tested for every case.
- **The record** (`engine/record.ts`) is what MyCal knows of each block, and how a read or a write's answer changes it. A block is followed or gone, and each function there is one way from one state to the next.
- **The check** (`engine/engine.ts`) picks the blocks that are due, reads both ends, calls `decide`, and carries the action out; deletes go through the guard.
- **The user's actions** (`engine/actions.ts`): "Block on…", "Remove block", a move to another calendar, and removing an account.
- **Writes.** Every write sends the block's version from the read (`If-Match`). A refusal or an unclear answer is planned again from new reads, never sent again with a newer version.
- **The user's own deletes.** The window sends the UID of the event it showed, and the delete is held to it: on Google MyCal reads the event first, refuses when it has another UID, and deletes only that version; iCloud deletes only that UID at the revision shown. A delete without that UID is refused, also one queued by a version that did not keep it. When the account itself confirms such a delete (a result only read back, as after a restart or a lost answer, does not count, nor does a Google answer other than 204), MyCal deletes that event's blocks at once, as part of the user's act and outside the guard: each is read afresh and deleted only while its tag names that event, by UID (for a whole series, any of its occurrences), and the user did not choose to keep it. Nothing is remembered for later; a block that cannot be reached then stays. An answer to an invitation removes nothing by itself: the blocks are checked first at the next pass, each from its own occurrence, as one of a series can have its own answer.
- **The guard** (`engine/guard.ts`). Too many deletes in one check, or in a day, are held, and the window asks "Delete them" or "Keep them". The answer carries a fingerprint of the blocks it was asked about, so it never applies to others. "Keep them" is recorded on this Mac for each block and its original: MyCal never proposes that delete again, whether or not it could take the tag off. "Delete them" reads each block again; one it cannot read stays held, the window says so, and the question comes back at the next start, not at once.
- **Fair.** A block whose calendar does not answer is asked again later and goes to the back, so it holds back no other.
- **One at a time.** One lock covers checks, "Block on…", "Remove block", moves, the answers to a hold and removing an account.

### Operations outside a check

- **"Remove block"** names the original the window showed; nothing is deleted when the block is bound to another one now.
- **"Block on…"** reads the original, makes the block under a chosen ID without overwriting, and reads it back: only the exact tag there makes it a block. A create is never sent again; when MyCal cannot confirm it, it says so. The list of an event's blocks comes from the engine's own record, so a block outside the dates on screen is in it and is not made twice.
- **A move made in MyCal** to another calendar of the account runs under the lock: once the account confirms it, each block follows when the event at the new place has the same UID. This is tried once. A block whose write is refused then stays bound to the old place, and is deleted at a later check if the old place answers "cancelled"; the user makes it again with "Block on…".
- **The migration** (`engine/migrate.ts`) tags each block of `blocks.json` once, at the start of a check, and retires its link. A link whose event cannot be identified stays as it was: shown as a block, removable, not followed.
- **Removing an account** asks about the blocks made from its events. When the user chooses to delete them, the fingerprint must match, and each is read again and deleted only while it is still bound to that account.

## What is stored where

All files are in `~/Library/Application Support/MyCal/`.

| File | What it holds | Encrypted |
| --- | --- | --- |
| `accounts.json` (mode 600) | Google and iCloud accounts and their credentials | Refresh tokens and app-specific passwords |
| `google-client.json` (mode 600) | The user's own Google client ID and secret | Yes |
| `events.db` (SQLite, WAL) | Google and iCloud events and the ranges held, calendar lists, sync tokens, the write queue, links' text, contacts' names and addresses, what the block engine knows (below), and a few main-process settings (people, contact suggestions, link refresh) | Only the links' address (`feeds.secret_url`) |
| `blocks.json` | Old links between a block and its event: those that involve a calendar on this Mac or an event from an iCal link, and those whose block has no tag yet | No |
| `notifications.json` | Notifications on or off, muted calendars | No |
| `problems.log` | The last 50 problems, with no mail addresses | No |
| `window-state.json` | The window's size and place | No |

The window keeps its settings in `localStorage`: `settings` (including the Mac's place for the sky, to about 11 km), the view, the sidebar's order, hidden and collapsed calendars, the default calendar, the first-run mark and a dismissed update. Mac events, Contacts results and the Mac's place are never stored by the main process.

## Security

- **Tokens stay in the main process.** The window is sandboxed, with context isolation and a CSP of `default-src 'self'`.
- **Encryption** uses Electron `safeStorage`, whose key is in the macOS Keychain: refresh tokens, the Google client, and the address of each calendar from a link. A key that changed is re-encrypted on the next read.
- **Network.** Google over https; links over https only; the update check reads the Homebrew tap. Sign-in uses PKCE and a loopback server that accepts one request.
- **The helper** has the macOS permissions for calendars and contacts. **MyCal itself** has the one for location, through its location module, which rounds the Mac's place to 0.1° before MyCal sees it.

## Test mode

The end-to-end tests (`e2e/`, Playwright) run the built app for real, against stand-ins for Google and for the helper. `AGENTS.md` says why this one exception to "no mocks in end-to-end tests" is allowed.

```mermaid
flowchart LR
  pw["Playwright test"] -->|"MYCAL_E2E=1 and the paths"| app["MyCal, built (out/)"]
  app -->|"http on 127.0.0.1"| fg["fake-google.ts<br>OAuth, Calendar, People, links, cask"]
  app -->|"runs as the helper"| fh["fake-helper.ts<br>reads and writes a JSON file"]
  app --> rec["recordingDesktop<br>notifications, clipboard, links"]
  pw -->|"reads"| rec
```

Test mode fails closed (`src/main/test-mode.ts`):

- It is off unless `MYCAL_E2E=1`, and a packaged app refuses it.
- The profile must be a folder in the system's temporary folder; the Google stand-in must be on loopback; every other network call from the main process throws.
- Nothing touches the Keychain, the Dock, the menu bar, notifications, the clipboard or the browser.
- The window is hidden, and timers run fast (sync and links every second).

A page error fails a test. `e2e/app.packaged.ts` also starts the packaged app once, with an empty profile.

## Build and release

```mermaid
flowchart LR
  push["push to a branch"] --> check["check (Linux)<br>types, lint, workflow lint,<br>format, unit tests"]
  check -->|"app files changed"| build["build (macOS)<br>helper, app, DMG"]
  build --> e2e["end-to-end tests,<br>then the packaged app"]
  e2e -->|"main"| release["GitHub release<br>and the Homebrew cask"]
  push -->|"main, kit or design changed"| sb["Storybook to GitHub Pages"]
```

- **Build.** `electron-vite` builds the main process, the preload (as CommonJS, which a sandboxed preload needs) and the window. `scripts/build-helper.sh` compiles the Swift helper with `swiftc`. `electron-builder` makes the app and the DMG, with the hardened runtime and the entitlements in `build/entitlements.mac.plist`.
- **Signing.** On `main`, with the secrets set, CI signs with the Developer ID certificate and notarizes with Apple; otherwise the app is signed ad hoc. `docs/RELEASING.md` has the steps.
- **Version.** `<package.json version>-<commit count>.g<short hash>`.
- **Homebrew.** The release writes `Casks/mycal.rb` in `ahmedelgabri/homebrew-tap`; the app reads that cask to know a newer release is out.
- **Icons.** `scripts/draw-icon-files.sh` draws the icon files from `src/renderer/app-icon.ts`; `docs/BRANDING.md` lists them.

## Folders

| Folder | What is in it |
| --- | --- |
| `src/main` | Main process: accounts and sign-in, Google, the event store, the write queue, links, the helper, blocks, notifications, the menu and icons |
| `src/preload` | The bridge that exposes `window.calendarBridge` |
| `src/renderer` | The window: the calendar, its panning and layout, dialogs, settings |
| `src/renderer/kit` | MyCal's components, each with a Storybook story |
| `src/shared` | The API, the channels and the types both sides use |
| `native/eventkit-helper` | The Swift helper for macOS Calendar and Contacts |
| `native/location` | The Node-API module that asks Core Location from MyCal's own process |
| `e2e` | End-to-end tests, the fake Google server and the fake helper |
| `scripts` | Helper build, icon drawing, release notes, the Homebrew cask, the backlog |
| `build`, `resources` | The app icon, entitlements, and the files the app ships |
| `docs` | These documents, the design mockup and the brand files |
