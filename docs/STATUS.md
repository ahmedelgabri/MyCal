# Status

Last updated: 2026-11-17

## Where things stand

Phase 1 is built: a macOS app that shows, edits and blocks events across Google and the calendars on this Mac. Reading works with real Google and Mac calendars. Writing and blocks work with real calendars too; recurring events get tested with the repeat field in phase 4. Phase 2, everyday views and settings, is done. After that comes phase 3, a local event database, background running and notifications. Then phase 4, the views and people features that build on local data. The UI should be stable before automatic sync (phase 5) starts.

Product choices and their reasons are in [DECISIONS.md](DECISIONS.md).

## Done

| Area | State |
| --- | --- |
| Dev environment | Nix flake (NoCC shell) with Node 24 and pnpm, loaded by direnv. Xcode builds the Swift helper. Nothing global. |
| Code quality | oxfmt formats everything. oxlint runs every category except style and nursery, type-aware, warnings as errors. `pnpm check` runs types, lint, format and tests. |
| CI | GitHub Actions through the Nix dev shell: types, lint, workflow lint (actionlint, zizmor auditor), format and tests on Linux; the full Apple Silicon build and DMG on macOS. It then starts the packaged app with an empty profile and checks that its window draws the calendar (`pnpm test:packaged`). |
| App shell | Electron 45, electron-vite, TypeScript, sandboxed renderer. The UI is React components with TanStack Store for shared state and TanStack Query for lists loaded from the main process; FullCalendar draws the grid. Window size and position are remembered. |
| Accounts | Google sign-in with OAuth + PKCE. Refresh tokens encrypted with async `safeStorage`. |
| Calendars | Every Google calendar; every macOS Calendar calendar through EventKit. |
| Reading | Events with details, declined and free status, recurrence, and edit rights. |
| Event popover | Title, time, calendar, badges, meeting link, location, description, open in Google Calendar. |
| Editing | Drag, resize, create by drag, edit form, delete. "This event" or "All events" for recurring ones. |
| Colors | Change a calendar's color. Written back to Google and macOS. |
| Blocks | "Block on…" another calendar, Busy or Copy details. Blocks follow edits and deletes made in MyCal. |
| Declined | Hidden by default, with a "Show declined events" toggle. |
| Google display | Event colors, invitation answers (not answered, maybe), working location labels with a toggle, long timed events in the all-day row, a lighter fill for free events. |
| Security | Only http, https and mailto links leave the app; the window never navigates. |
| UI | FullCalendar 7 with Forma, styled after Notion Calendar. Light and dark. |
| Packaging | `pnpm dist` builds an Apple Silicon DMG named MyCal. CI publishes one as a GitHub release for every push to `main`, versioned `0.1.0-g<commit>`, without a Google client: each user enters their own at the first start. Builds are signed with a self-signed certificate when one is set up (`scripts/make-signing-certificate.sh`), otherwise ad hoc. |
| Repository | `git@github.com:ahmedelgabri/MyCal.git`, branch `main`. |
| Tests | 107 unit tests. End-to-end tests with Playwright run the built app against a fake Google server and a fake EventKit helper, in CI on macOS. |

## Known limits

- **macOS asks for the Keychain password after every update.** MyCal has no Apple Developer ID, and the self-signed certificate does not help with this ([DECISIONS.md](DECISIONS.md)). The first open also shows the "unverified developer" warning.
- **Blocks only follow changes made in MyCal.** Changes made in Google Calendar or macOS Calendar reach blocks once automatic sync exists (phase 5).
- **Series edits and blocks.** For "All events", only the edited occurrence's block follows.
- **Moving events** works only within one Google account or within the calendars on this Mac. Recurring events and blocks cannot move yet.
- **Panning depends on a FullCalendar internal.** MyCal supplies its own scroll syncer for FullCalendar's pannable time grid ([DECISIONS.md](DECISIONS.md)). Check panning after each FullCalendar update; the end-to-end tests in `e2e/panning.e2e.ts` cover it.
- **Calendar access in dev.** In `pnpm dev`, macOS grants calendar access to the terminal app, not to MyCal. Any process in that terminal can read your calendars. Revoke it in System Settings, Privacy & Security, Calendars once the packaged app works.

## Known issues

- `.envrc` still has `dotenv_if_exists .env.local`. Vite reads `.env.local` itself, and the line exports the Google client secret into the shell. Remove it by hand if you agree.
- In `pnpm dev`, some page loads log "ResizeObserver loop completed with undelivered notifications". FullCalendar 7.1.5's time grid causes it: it applies new sizes inside its own ResizeObserver callback. It is harmless, and a bare time grid with no MyCal code shows it too. The end-to-end tests list it as the only allowed page error.

## Phases

### Phase 1: desktop app, accounts, editing

- [x] Electron app with Notion-style week, day and month views
- [x] Google sign-in, encrypted token storage
- [x] Every Google calendar, Mac calendars through EventKit
- [x] Event popover, declined toggle, calendar colors
- [x] Create, drag, resize, edit, delete, with "This event" or "All events"
- [x] Linked blocks, Busy or Copy details
- [x] Apple Silicon DMG
- [x] Node 24, strict oxlint, oxfmt
- [x] Test Google writes on a throwaway calendar: create, edit, drag, delete, color
- [x] Test Mac writes in the packaged MyCal, so the calendar permission belongs to MyCal
- [x] Test blocks in both directions: create, move and delete the original
- [x] Install the DMG on a second Mac and sign in to Google
- [x] Move an event to another calendar in the same account (tested against the fake Google server)
- [ ] Test moving events with real Google and Mac calendars

### Phase 2: everyday views and settings

UI work that does not need local data.

- [x] Settings window (`⌘,`) that holds every setting below
- [x] Week start (default Monday) and 12 or 24 hour time (default 24)
- [x] Sidebar on the right or left (default right); hide it and show it on hover
- [x] Hide weekends toggle (weekends shown by default)
- [x] Week numbers (default on)
- [x] Working hours shading (default on), 09:00 to 18:00, Monday to Friday, hours adjustable
- [x] Up to 4 time zone columns, the current one included (default: only the current one)
- [x] Zoom the time grid with `⌘+` and `⌘−`
- [x] Mini month highlights the visible range
- [x] Pan the day and week views like a canvas: any direction with the trackpad, resting on a day boundary. The day header moves only sideways, the hour labels only up and down. The month view does not pan
- [x] Move the UI from Preact to React
- [x] Tailwind 4 and shadcn components on Base UI, in shadcn's Mira style: Settings, the event form, the small dialogs, the menus, the pickers and the event popover
- [x] Month view scrolls up and down through the weeks without end, resting on a week; the title names the month most of the rows belong to
- [x] Create events with a double-click or a drag; a single click on an empty slot does nothing
- [x] Right-click an event: Edit, Duplicate, Delete, Block on…, Change calendar, Copy link, Join meeting
- [x] Right-click a calendar: Show only this calendar, Change color, Hide, Make default for new events
- [x] Meeting links show the app's name and color: Google Meet, Zoom, Microsoft Teams and others, also from links in the location or description

### Phase 3: local data, background running, notifications

- [x] Check that `node:sqlite` works inside Electron 45: it does (Node 24, SQLite 3.53), with no flag and no warning
- [x] Local event store (`events.db` in the app's data folder) for Google calendars: a range it holds is drawn from it at once, and fetched again in the background when older than 20 seconds; the window follows if it changed. A change made in MyCal makes the calendar's stored ranges out of date
- [x] A start without a connection: calendar lists are stored too, and a range that is only partly held shows the part that is
- [x] Connection line at the bottom of the sidebar: Connected with the time of the last update, Offline or Cannot sync with the time the events on screen are from; a click tries again. MyCal also tries again when the Mac is back online, and looks for changes once a minute while in view
- [x] Fill the store ahead of use: 3 months back to 12 months ahead for every Google calendar, at the start and again when the stored copy is older than 6 hours. One request per calendar; the days in view are still fetched again when older than 20 seconds
- [x] Google sync tokens: the fill keeps the token of each calendar, and every minute MyCal asks each calendar only for what changed since. Checked against two real accounts: a list limited to a time span returns a token when it has no `orderBy`; a request with the token accepts `singleEvents` but refuses a time span. A token that is too old, or a removed ID that matches nothing stored (a deleted series), makes MyCal fetch that calendar in full again. Not yet seen with a real change
- Dropped: calendars on this Mac in the store. A read through the helper takes about 30 ms; see DECISIONS, 2026-11-18. To be looked at again if Mac calendars become slow
- [x] Changes in macOS Calendar show at once: the helper's `watch` command reports EventKit's change notifications, and the window reads the Mac calendars again. Tested with the fake helper; not yet seen with a real change in Calendar
- [x] At wake from sleep MyCal sends waiting changes, fills the store if it is due and has the window look for changes. A return of the connection already did the same
- [x] Background sync into the database with Google sync tokens, every minute and at wake
- [ ] The main process pushes changes to the window; no full reloads
- [x] Prefetch the ranges next to the visible one: covered by the fill above
- [x] Changes show at once: creating, moving, editing and deleting an event on a Google calendar is drawn immediately, marked as not saved, and sent from a queue kept on disk. Without a connection the queue waits and sends in order when the account answers again; a change the account refuses is undone with a message. Blocks follow once the account has the change. Replies, working locations, moves between calendars and blocks are still sent directly, after the queue
- [x] Keep the sync code free of Electron APIs: the account service, providers, event store, write queue and notifier import none; only `index.ts`, `ipc.ts`, `alerts.ts`, `brand.ts`, `menu.ts` and `window-state.ts` do. Tokens come through the account store's `Codec`. A separate `TokenSource` interface waits until a server needs it
- [x] Menu bar icon with Open and Quit. Closing the window keeps MyCal running there: it sends waiting changes and keeps the stored events fresh, and the window's process is gone until it is opened again
- [x] "Open at login, in the menu bar" in Settings, off by default. Not tested in an installed build; Electron's docs say login items only work reliably for a notarized app
- [x] Reminders from Google (event reminders and calendar defaults) and from EventKit alarms
- [x] Notifications from the main process: a timer per alert for its exact time, set again whenever the held events change; the event is read again 20 seconds before, and one that moved, was deleted or was declined stays quiet. Changes made elsewhere arrive with the sync every minute. Not yet seen with a real account. Open: whether macOS App Nap slows the timers while MyCal has no window
- [x] Notifications with a Join button for meeting links; clicking opens the event in MyCal
- [x] Turn MyCal notifications on or off, in Settings for all and per calendar from the sidebar
- [x] Blocks never notify (mirrors come with phase 5)

### Phase 4: more views and people

UI work that builds on local data.

- [x] N-day view: the keys `2` to `6` show that many days, and the top bar has a button for it with the current count. It pans like the day and week views. One day is the day view; `7` is the week view
- [x] Year view with FullCalendar's multi-month plugin (`Y`): up to four months across, a dot on each day that has events (a click lists them), a click on a day's number opens that day. It scrolls on into the years before and after, and the arrows move a year at a time. It draws three years, so it reads three years of events; not yet measured with a large real calendar
- [ ] Repeat field in the event form: none, daily, weekly, monthly, yearly, custom. Written as an RRULE to Google and as a recurrence rule to EventKit
- [ ] Test recurring events on Google and Mac: "This event" and "All events" for drag, edit and delete
- [ ] Stack copies of one event as overlapping cards, each with its calendar's border color. Copies are MyCal blocks and the same invite on several calendars, matched by iCalendar UID
- [ ] Look up a person's Google calendar and overlay it on yours; optionally save it to the sidebar. Without sharing, Google only gives busy and free times
- [ ] Guests: show them in the popover with their response; add and remove them in the event form (Google calendars). On save, ask whether to email the guests
- [x] Reply to invites from the event popover: Yes, No or Maybe, or No with a note (Google calendars). The organizer is told, as in Google Calendar. A repeating event asks whether the reply is for this event or all events. Not yet tested with a real account
- [x] Guest list in the event popover, with each guest's answer; a ✕ before the title when the only other guest declined. Not yet tested with real calendars
- [ ] Guest autocomplete from the contacts of every connected Google account (People API: contacts, other contacts, and the Workspace directory), cached locally. Needs new scopes, so existing accounts sign in again
- [ ] Guest autocomplete also from macOS Contacts, through the Swift helper (needs the Contacts permission)
- [ ] Command menu (`⌘K`): views, go to date, calendars, new event

### Phase 5: automatic mirror sync, one direction

- [ ] Tag blocks on the event itself (Google private extended property, a marker for EventKit) so links survive without `blocks.json`
- [ ] Deterministic mirror IDs on Google targets, so two Macs cannot create the same mirror
- [ ] Mirror rules: source calendar, target calendar, Busy mode; a settings screen to add and remove them. Each rule says whether it can run anywhere or only on a Mac (iCloud)
- [ ] Sync engine: create, update and delete mirrors from changes in the local database; skip tagged, free and declined events
- [ ] Every write is safe to run twice
- [ ] Expand recurring events into occurrences within a window (7 days back, 90 ahead)
- [ ] Show sync status and errors in the sidebar
- [ ] Move manual blocks into the same model
- [ ] Unit tests for the engine with recorded provider responses

### Phase 6: both directions and display modes

- [ ] Two-way rules with loop protection
- [ ] Busy, Title or Details per rule
- [ ] Private flag on mirrors (Google visibility)
- [ ] No reminders on mirrors
- [ ] When someone edits a mirror directly, restore it from the original and warn
- [ ] Configurable recurrence window

### Phase 7: primary account and several Macs

A first idea, not settled. Revisit once the app can be tested on a second laptop with another account.

- [ ] The first account signed in becomes the primary account; others link under it
- [ ] Rules and the account list live in the primary Google account's Drive app data folder (check the `drive.appdata` scope category first)
- [ ] Each Mac signs in to each account itself; tokens never sync
- [ ] Only the primary account links or removes accounts and sets rules for its own calendars
- [ ] Removing a linked account deletes its mirrors in both directions and marks it removed in the shared config; each Mac signs it out on its next sync
- [ ] Reset everything, primary account only, with a typed confirmation

### Phase 8: polish

- [x] App icon and logo: the sunrise mark. `build/icon.icon` for the packaged app, which macOS 26 and later draw in every icon style (`build/icon.icns` for older macOS and the DMG), a Dock icon that follows light and dark, and the mark with the name at the top of the sidebar. The menu bar icon comes with background running in phase 3
- [ ] Banner and one-click reconnect for disconnected accounts
- [ ] Read-only ICS feeds for accounts without API access
- [ ] More end-to-end tests: edit, delete, move, "This event" and "All events", blocks, colors, Mac calendars
- [ ] Outlook through Microsoft Graph, if needed. An earlier version is in the git history, removed in `feat: remove the Microsoft Outlook integration`

### Later, only if needed: sync server

Only if stale blocks while every Mac is off become a real problem. See [DECISIONS.md](DECISIONS.md).

- [ ] Cloudflare Worker with D1 (tokens, sync cursors, device keys) and a cron job
- [ ] Web OAuth client for Google; a Mac hands the server its sign-in for each account; tokens encrypted in D1
- [ ] The server runs the same sync engine for rules that can run anywhere; iCloud rules stay on the Macs
- [ ] Google change notifications through a webhook
- [ ] A key per Mac, so only your Macs can talk to the server
- [ ] Per-account backoff when a provider fails
