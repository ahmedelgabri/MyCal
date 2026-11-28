# Decisions

Choices that shape MyCal, with the reasons. Newest first.

## 2026-12-03: A move made in MyCal rebinds its blocks once, with no retry

**Decision.** When the user moves an event to another calendar in MyCal, each block is bound to the new place one time, right after the move. If that write is refused, MyCal does not remember the move and does not try again. The block stays bound to the old place; if the account answers "cancelled" there at a later check, the block is deleted, and the user makes it again with "Block on…".

**Why.** A remembered destination was built and taken out again. It is state on one Mac about a move that every Mac acts on: a review found that it could overwrite a newer binding, lose a second move, and let the picker make a second block, and the other Mac still deleted the block. Closing those needs the block bound before the event moves, which lets a block's calendar refuse an ordinary move. A move between calendars is rare, and the loss is one block that takes one click to make again.

**Revisit when.** Moves between calendars become common, or a block lost this way is reported.

## 2026-11-28: Blocks follow changes made anywhere, through a lean local engine

**Decision.** A block carries a tag on the event itself, and an engine in the main process makes each block follow its original, whatever app or person changed the original. It covers Google and direct iCloud calendars, as originals and as the calendars blocks are on. Blocks that involve a calendar on this Mac, or of an event from an iCal link, keep the old `blocks.json` code: they follow only changes made in MyCal.

| Question | Decision |
| --- | --- |
| Someone edits a block in Google or iCloud | The original wins: the engine puts the block back, with no notice |
| Blocks made before the engine | Each link in `blocks.json` is tagged once, then retired. One whose event cannot be identified stays as it was |
| The user declines the original | The block is deleted. Accepting again later does not bring it back |
| The user removes an account | MyCal asks "Delete the blocks made from this account's events?"; the default is Keep |
| A block is deleted because its original is gone | No notice |
| Many deletes at once | A guard holds them and asks the user |
| Which Mac may write a block | Any Mac that has the original's account, Busy and Details alike |
| The user moves an original to another calendar in MyCal | Its blocks follow, when the event at the new place has the same UID |

**How it decides.** The engine writes only on fresh evidence. After each sync and each change the user makes, it reads the blocks whose stored copies changed, or that are due, and then each one's original, by ID. A block that is not a plain single event without guests, or whose tag is not valid, is left alone. An original that cannot be read, or whose UID or occurrence does not match the tag, is "unknown", and unknown never leads to a write. A delete needs a read that says "cancelled" or "declined" for that exact occurrence. Every write sends the block's version (`If-Match`), and a refused write is planned again from new reads, never sent again with a newer version. A create is never sent again. A pure function, `decide`, maps the two reads to an action and is tested for every case.

**The tag.** Google: private extended properties, which are private to the calendar's copy, not to MyCal. iCloud: `X-MYCAL-*` properties next to `X-MYCAL-BLOCK:1`. It holds a hash of the original's calendar ID and of its UID, the original's event ID, its occurrence and series, the mode and the original's version. Hashes keep addresses off shared calendars, but someone who guesses an address can test the guess.

**Trust.** Any Mac follows any valid tag. Someone who can edit a shared calendar could point a Details block at another of the user's events and have its details copied there. Neither Google nor iCloud can protect one event from the calendar's editors, and the user's shared calendars are edited by the user alone in practice. A rule that let only the Mac that made a Details block write it was tried and dropped: with two laptops, a block made on one did not follow while that one was closed.

**The mass-delete guard.** When one check would delete more than 10 blocks, or 3 or more that are over a quarter of the blocks MyCal follows, or more than 10 in 24 hours (deletes that wait for an answer count), MyCal holds the deletes and asks "Delete them" or "Keep them". The quarter counts only from 3 deletes, so a user with few blocks is not asked about each cancel. The answer applies to the blocks the question named, each read again first. Updates are never held. "Keep them" is kept on this Mac for each block and its original, so that delete is never proposed again; MyCal also takes the tag off, so no other Mac proposes it, and if that fails the other Mac may ask once more. A delete the user makes in MyCal, once the account confirms it for that very event, removes its blocks at once, outside the guard. A "no" does not: its blocks are checked like any other, each from its own occurrence, and count toward the guard.

**Failures.** A block that MyCal could not update three times in a row shows in the sync line, as long as the accounts answer.

**Why lean.** A first version had a saved pass that counted unanswered checks as possible deletes, a journal for moves, a per-Mac right to write details, and links to iCal events. Two reviews found that those parts caused most of the problems, for cases the user rarely meets: one user, two laptops, originals that move or are cancelled, blocks almost never deleted by hand.

**What we accepted.**

- The engine runs on each Mac. Changes made while no Mac runs MyCal wait until one does; the server (#94) would close that gap.
- The guard is per Mac, and counts one check at a time: deletes found across several checks can each stay under the limits.
- Every Mac must run a MyCal with the engine. An older MyCal still runs its own follow and delete code.
- Races remain. The original can come back between its last read and the delete (the read is at most 30 s old when the delete is sent, in normal operation). Two Macs can update one block from different reads; the loser gets a refusal and catches up. A wrong delete is not repaired.
- Moves and series splits made outside MyCal do not relink: when the old place reads as cancelled, the block is deleted.
- What a response means (deleted, lost access, cancelled) is decided by [the real-account checks](REAL-ACCOUNT-CHECKS.md#blocks-that-follow-their-event), not by the HTTP status alone. Until the iCloud "Lost access" check is done, an iCloud event that is not there reads as unknown: its block stays when the event is deleted outside MyCal. A cancel by the organizer (`STATUS:CANCELLED`), a decline, and a delete made in MyCal still remove the block; a block that cannot be reached at the moment of a delete made in MyCal stays.

## 2026-11-27: Every setting in the command menu, from one list

**Decision.** The command menu finds every setting of Settings once something is typed (#253). A switch turns over when picked; a choice lists its values in a second step; a time, a key or text opens Settings at that field; an action, such as installing the `mycal` command, runs, and opens Settings at its row only to say how it went. The label, hint, choices and place of each setting are in one list, `setting-list.ts`, which the Settings form and the command menu both read.

**Why.** A setting is named the same in both places and is added in one. Settings stays the one place that shows a note or a refusal from macOS, with its links, so the command menu does not have a second way to say it.

**What we accepted.** Settings come after the commands, unlike the first drawing: with settings first, typing a command's name, such as "day view", found a setting first and Enter changed it. A field typed in Settings is not typed in the command menu.

## 2026-11-27: The `mycal` command asks the running app

**Decision.** `mycal` is a thin client (#146). It sends one line of JSON to a socket in the profile folder, which only the user can open, and prints the answer. MyCal answers from the events it holds, through the same reader as the menu bar; it starts in the menu bar, with no window, when `mycal` finds it not running. The window sends the main process its list of calendars, with the names and colors the sidebar shows, and the main process keeps it for a start with no window. The command is one bundled file, run by MyCal's own Node (`ELECTRON_RUN_AS_NODE`) through a small script in `Contents/Resources/bin`, which Homebrew links.

**Why.** The tokens, the sync and the merge of all calendars stay in one place, and `mycal` needs nothing else installed. Only the window knows the colors MyCal gives calendars that have none; the sidebar's names and colors are what the user recognizes.

**What we accepted.** Each run starts MyCal's Node, about a tenth of a second. Without a login session MyCal cannot run, so neither can `mycal`. The command reads only, for now; writes come later, behind a setting.

## 2026-11-26: The next event shows in the menu bar

**Decision.** The main process shows the next event of today by the menu bar icon, as "Title in 12 min", and today's events that have not ended in the icon's menu. It leaves out declined events, working locations and blocks; all-day events are in the menu only when Settings says so. A calendar hidden in the sidebar is left out, and so is one with "Hide from menu bar" in its sidebar menu, as "Turn notifications off" does for alerts. The choices are kept in the profile, so they hold at a start at login without a window.

**Why.** MyCal runs in the menu bar after ⌘Q, so the next event is in view without the window. Choosing the calendars where they are already managed needs no new screen.

**What we accepted.** The text is updated each minute and when the held events change, so it can be up to a minute behind. Tests read it from the recording stand-in; the real menu bar is a check by hand.

## 2026-11-26: ⌘Q sends MyCal to the menu bar

**Decision.** `⌘Q` closes the window and takes MyCal out of the Dock; it keeps running in the menu bar. The app menu calls it "Close to Menu Bar". "Quit MyCal Completely" ends MyCal: in the app menu, the menu bar icon's menu and the Dock icon's menu. macOS still quits it at logout, and so does its own Quit in the Dock icon's menu.

**Why.** MyCal sends waiting changes, keeps the stored events fresh and shows alerts while it runs. A calendar that stops at the usual quit key misses them.

**What we accepted.** `⌘Q` does not do what it does in other apps. Opening MyCal again, from the menu bar icon, a notification or a link, brings the Dock icon back.

## 2026-11-26: The window asks the main process with Effects

**Decision.** In the window, `calendar` (`src/renderer/calendar-api.ts`) makes each request an Effect that fails with `RequestFailed`, and each dialog (`openPopup`) is an Effect that answers its value or null. Code that asks, opens a dialog or waits is an Effect; only the edges run one: a React handler, a listener on the bridge, and the start of the window, with `run` (`src/renderer/user-action.ts`). The end-to-end tests ask through `window.e2eCalendar`, a Promise handle that only the tests install.

**Why.** With a Promise API every request needed a wrapper to enter an Effect, and code next to it copied the Promise style, which mixed `await`, `.then` and `void` with Effects. With Effects from the bridge and the dialogs there is one style, failures are typed, and an action the user leaves is interrupted.

**What we accepted.** A test page cannot run an Effect, so the tests have their own handle. The window no longer sets `window.calendar`.

## 2026-11-26: Rooms come from Google: the Workspace's list, else the rooms the user added

**Decision.** The Rooms field in the event form offers the Workspace's list of rooms when the user turns on "Rooms from your Workspace's list" and Google gives that list. Otherwise it offers the room calendars the user added in Google Calendar (#246). Rooms of past events are not offered. Each room offered says whether it is free at the event's time.

**Why.** Google gives a Workspace's room list, through the Admin SDK, only to an admin or to whom an admin lets see it; for anyone else the request is refused, so a field fed only by that list would be empty for most people. The rooms a user added in Google Calendar still come from Google and are kept up to date there. Rooms read from past events can be renamed, moved or gone, so they are left out. The list needs another permission and the Admin SDK API in the user's project, so it is asked for only when the user turns it on, as guest suggestions are.

## 2026-11-26: A link to an event names its calendar, its ID and its start

**Decision.** A link that opens an event in MyCal is `mycal://event?source=<source ID>&id=<event ID>&start=<start>`, with the same IDs MyCal uses inside (#213)." The app has no menu item that copies one: links are for other tools, such as the coming command-line tool (#146). MyCal reads the events of the start's day and opens the one with that calendar and ID; when it is gone, MyCal goes to that day and says so.

**Why.** The IDs are what MyCal already has for every event, so no table of short links has to be kept. The start picks the day to look in, and with it the occurrence of a series. Query values need no rules of their own for the `/` in a source ID. The link carries no title, so a link pasted somewhere says nothing about the event.

## 2026-11-26: Calendars on this Mac go away on 1 January 2027

**Decision.** MyCal stops reading macOS Calendar through EventKit on 1 January 2027 (#233). Until then the option in "Add an account" is dimmed and only shows a notice, and a user who shows Mac calendars gets the same notice once a day at the start, with Add Google and Add iCloud. Google comes first in the account flow, with no "Advanced" label. Guest suggestions from macOS Contacts stay.

**Why.** Direct Google and iCloud do what the Mac copies cannot, such as answering invitations, and keeping both doubles every event and alert. Two ways to the same calendars also doubled the code and the tests.

**What we gave up.** Exchange, local, subscribed and other CalDAV calendars, which only came in through macOS. The Mac calendars cannot be moved over automatically: their hidden state, order, muted alerts and blocks stay with the Mac copies.

## 2026-11-25: Queue only ordinary iCloud writes and use advertised CalDAV capabilities

**Decision.** Queue creates, edits, and deletes of single guest-free events. Store the original UID and ETag, plus a fingerprint of the request at the point it may be sent. After an ambiguous response, read back rather than sending again. The queue sends a write again, with its original precondition, in two cases only: the request got an explicit throttle response (HTTP 429), or an edit or delete reads back at the exact revision (ETag) it was made on. An applied edit or delete changes or removes that revision, so the request did not land, and a second arrival cannot pass `If-Match`. A create is never sent again: a missing event may have been created and then deleted on another device, and a second create would bring it back. Conflicts and uncertain results stay visible until dismissed. Meetings and moves need a connection and stay out of the queue.

**Why.** A missing response does not show that Apple refused the write. A connected calendar can also grant permission to edit events without granting permission to invite or reply. Use owned calendars, automatic scheduling, and the relevant outbox privilege for each meeting action. Use MOVE only when the server advertises it and the source and destination permissions allow it.

**Sync.** Where iCloud advertises collection sync, read a token before the ranged snapshot and commit each token with the cache it describes. Replace every cached occurrence of a changed or deleted resource. Take periodic snapshots even with a valid token. A bad delta triggers a range read, but an incomplete range report cannot erase cached events. If only a resource body is unreadable, keep its cached copies read-only, update the other events, and warn that some events may be missing or out of date.

**Connection and dependencies.** The main process controls redirects, host validation, per-operation permissions, and conditional requests directly rather than using a general CalDAV client. `@xmldom/xmldom` parses namespace-aware DAV XML. `timezones-ical-library` supplies `VTIMEZONE` rules when MyCal creates a named-zone series. The app-specific password uses the same Keychain-backed encryption as a Google refresh token. The event store does not hold full DAV resources, scheduling inbox messages, or passwords. Calendar color overrides are local.

**Invitations.** Decline changes the attendee's reply, not the event's existence. Do not offer Delete on an invitation. A Mac calendar copy cannot reply through EventKit, so it points to Apple Calendar. If the direct copy can reply, show it on top without switching which account a reply is sent from. A successful write does not prove scheduling delivery. See [the real-account checklist](REAL-ACCOUNT-CHECKS.md#direct-icloud-calendar).

## 2026-11-23: The view is picked from one list, at every width

**Decision.** The top bar has one view switch: a list that shows the view in use and opens to the others. Today stays a button at every width.

**Why.** The row of five buttons did not fit half the screen of a 14-inch MacBook Pro ("4 days" broke onto two lines), and a narrow window had a second switch of its own, a list that also held Today. One switch is simpler, and it fits any width.

**What we accepted.** One more click to change the view with the pointer. The keys (D, W, M, Y and 2 to 6) are as before, and the list no longer shows them on hover.

## 2026-11-23: MyCal asks Core Location from its own process, through a small native module

**Decision.** The sky's place comes from a Node-API module (`native/location/location.m`) that MyCal's main process loads, not from the EventKit helper. It asks Core Location the same way and rounds the place to one decimal of a degree, about 11 km, before MyCal gets it. It reads the status only once Core Location reports it, and a start turns "Real sunrise and sunset" off when macOS says no or was never asked. The end-to-end tests use the fake helper in its place. This replaces "through the native helper" in the entry of 2026-11-21; the rest of that entry stands.

**Why.** Location Services keeps its switch per app, and only for an app that Launch Services knows. The helper is a bare program with its own ID, so its switch in System Settings went back off at once, and MyCal could never be allowed (#227). Asked from MyCal's own process, the question names MyCal and the switch stays. Electron's `navigator.geolocation` still shows no question in a signed app.

**What we accepted.**

- One more native file to build and sign, next to the helper.
- Macs that used an older MyCal keep its location entries, which nothing can change. One of them can take over MyCal's row in System Settings so its switch does not stick; deleting MyCal and installing it again clears them.

## 2026-11-23: A stored copy MyCal cannot read is deleted; the user's own data is kept

**Decision.** When a row in `events.db` does not decode, it is left out of what the store gives and logged to `problems.log`. A row that is a copy of what an account or macOS has (events, held ranges, sync tokens, calendar lists, when contacts were read) is also deleted. A row that is the user's own (a change waiting to be sent, a setting, a calendar from a link) is kept.

**Why.** A copy comes back with the next fetch, so keeping one that cannot be read only logs the same line at every read. The user's own data may be the only copy of what they did, so it stays for a fix.

**What we accepted.** A change waiting to be sent that cannot be read is never sent until a fix reads it again. A contact that cannot be read is only left out, since contacts are read grouped by address.

## 2026-11-23: The event store runs on Effect's SQL client, with migrations

**Decision.** `events.db` is opened with `@effect/sql-sqlite-node`, which runs on the same `node:sqlite` driver. Its tables come from numbered migrations in the code, run by Effect's `Migrator`; the table `effect_sql_migrations` records which ran. Migration 1 makes the tables MyCal had before, each only when it is not there, so a store from before opens with what it holds. Every query is a `sql` template with bound values, every stored row is read through a `Schema`, and changes of more than one row run in `withTransaction`. The store's methods still fail with `StoreFailed`. A row that does not read is left out, and `problems.log` gets a line; a read of the rest goes on.

**Why.** A new column or table needs a way to change a user's `events.db` in order, once. Rows were cast to their types with `JSON.parse(...) as T`, so a row of another shape reached the app unchecked. The client's transactions also hold back other queries until they end, which the store's own `BEGIN` and `COMMIT` did not.

**What we accepted.** The main bundle grew by about 190 KB. The client is marked unstable in 4.1.5. Reading 3,000 stored events through the schema takes about 10 ms. A write that waits for the database can no longer be run with `runSync`, so the write queue's `keep` became an effect. A row that does not read stays in the table; it is skipped each time it is read.

## 2026-11-23: The design mockup is drawn in Storybook from the kit; designs not built yet are drafts in HTML

**Decision.** The mockup that is the spec for the UI is the Storybook page "Design/Mockup". Each of its pictures is a story of the kit, drawn with `composeStories`, so a picture is the component the app uses with the app's own CSS. The page has no controls: the toolbar sets the theme, light or dark, the motion and its feel, the sky, the time of day and the side of the sidebar. A design that has no component yet is drawn in plain HTML in `docs/design/drafts.html` ("Design/Drafts"); once built, it moves into the mockup as a story and leaves the drafts. This replaces `docs/design/directions.html`.

**Why.** The old mockup was HTML and CSS written by hand, and the kit copied it by hand: two drawings of each part that drifted apart. A picture made from the component cannot drift from the app.

**What follows from it.**

- Overlays take the stage they are in from `kit/Stage.tsx`. In the app there is none; on the mockup a `Still` gives each picture one, and there a dialog, popover, menu, list or message draws in the page's flow, is not modal, and leaves the focus and the scroll alone. This is the one thing the kit knows about the mockup.
- The stories that draw the calendar stop the clock on Friday 20 November 2026 at 11:18, so a picture shows the same past events, the same today and the same line for now at every visit.
- The narrow window is a story in a page of its own, in a frame of its width: the app asks the page, not the element, whether the window is narrow.
- Where the component differs from the old drawing, the component wins, and the mockup shows the app as it is.

## 2026-11-22: A request's failure reaches the window as its typed error

**Decision.** An IPC handler answers `{ ok: true, value }` or `{ ok: false, error }`, where the error is its tag and fields as plain data. The preload passes the answers on as `window.calendarBridge`, and the window's `window.calendar` unwraps them and rejects with the same error class the main process failed with. The error classes live in `src/shared/errors.ts`. A defect still rejects as before.

**Why.** Electron's `contextBridge` copies a thrown error with its message only, so the window could not tell `Offline` from `ApiError` except by reading words. Rebuilding the class in the preload does not help: the copy across `contextBridge` drops it again.

**What we accepted.** Every request goes through one more wrapper in the window, and `window.calendar` is set in `main.tsx` before anything asks the main process.

## 2026-11-22: One dialog blocks an event on several calendars; each calendar's change is its own

**Decision.** "Block on…" lists every calendar the user can write to, but the event's own, with the calendars that hold a block already checked. Saving sends one call per change from the window, all at once: a new block, a removed block, or, for a new mode, a new block and then the removal of the old one. A change that fails does not stop the others; the message names each calendar that failed.

**Why.** Blocking on two calendars took two trips through the dialog, and a block could only be removed from the block itself. The calls the window had (`blockEvent`, `removeBlock`) cover every change, and the window knows the calendars' names for the message. For a new mode, the new block comes first, so the time stays blocked if it fails.

**What we accepted.** A new mode whose old block then cannot be removed leaves two blocks on that calendar until "Remove block" takes one away.

## 2026-11-22: Effect in the main process, and @effect/atom-react for the window's state

**Decision.** MyCal is written with [Effect](https://effect.website) 4. In the main process every service is an Effect service with typed errors, built as a `Layer` under one `ManagedRuntime`; timers are fibers on a schedule; resources such as the sign-in server and the Calendar watcher live in a scope. In the window, shared state and the lists from the main process are atoms from `@effect/atom-react`, in place of TanStack Store and TanStack Query. React components stay React and the kit stays plain views. The SQLite store and the problem log stay synchronous. `docs/EFFECT.md` has the plan, the measures against the code before, and the findings.

**Why.** A failure's type says what can go wrong, and the code handles it by type instead of by message. Order, sharing and time limits are library tools (a `Semaphore`, a `Deferred`, `timeoutOrElse`) instead of hand-made promise chains, and a time limit ends the work it limits. A failure in a timer or a background task is written to `problems.log` instead of reaching only the console. Tests of time run on Effect's `TestClock`.

**What we accepted.** About 17% more main-process code; bundles 350 KB (main) and 408 KB (window) larger; the first events of a cold start about 60 ms later; a style with a learning curve; Effect 4's atoms marked unstable in 4.1.5; Promise wrappers wherever the code meets Electron's own APIs. This replaces "TanStack Store, not signals" in the React entry of 2026-11-17.

## 2026-11-21: The sky asks macOS where the Mac is, through the native helper, and keeps a coarse place

**Decision.** With "Real sunrise and sunset" on, the Swift helper asks Core Location for the Mac's place once at each start, and MyCal works out sunrise and sunset itself. The helper rounds the place to one decimal of a degree, about 11 km, before it gives it to MyCal. The window keeps that place with its settings and forgets it when the switch goes off. The place goes nowhere else: no request carries it.

**Why.** Electron's own `navigator.geolocation` does not show the macOS question in a signed app, with or without a Google API key ([electron/electron#45290](https://github.com/electron/electron/issues/45290)); a native program that asks Core Location does. The helper already asks for calendars and contacts the same way. The sky needs the region, not the street, so MyCal never holds more than that.

**What we gave up.**

- A place from the time zone alone, with no permission. It is wrong by hundreds of kilometers in a wide zone, which moves sunrise by more than half an hour.
- It cannot be tried in a development build: the question only shows for a signed app with the usage text. `docs/REAL-ACCOUNT-CHECKS.md` has the check by hand.

## 2026-11-21: "Undo" holds a delete back; it does not make the event again

**Decision.** A delete the user confirmed goes to the account 5 seconds later. Until then the event is only hidden, and "Undo" in the message shows it again. Only the last delete can be undone: the one before is sent when the next starts. A delete that waits is also sent when the window closes or loads again.

**Why.** To undo a delete that was already sent, MyCal would have to create the event again. The new event has another ID, the guests get a cancellation and then a new invitation, and their answers are lost. A delete that was never sent has none of this.

**What we gave up.**

- The account hears of a delete 5 seconds late. Another device shows the event for that long.
- The window that holds the delete does the waiting, not the main process. A quit asks the window for the delete and holds on for up to 5 seconds while the changes in the queue go out (since 2026-11-22). If MyCal is stopped by force in those 5 seconds, the delete is not sent and the event is back at the next start.

## 2026-11-21: One set of design tokens, and a theme is only values

**Decision.** Every color, corner, font and timing has one name in `src/renderer/tokens.css`. A theme gives these names other values and has no CSS of its own. Components are built in Storybook from the tokens, replace the current ones with today's look, and only then get the new themes: Daylight, Pebble and Dial. Dial was in Storybook only at first; since 2026-11-21 it is a theme of the app like the others. Today's look stays as the theme Classic and is the default: a user gets a new look only by choosing it. (At first it was called "legacy" and was to be removed; that was dropped on 2026-11-21.)

**Why.** The app had two sets of color names with the same values written twice, one for the older styles and one for the shadcn components. A theme on top of that would be a third copy. If a theme may change only what a token exposes, a new theme costs one file, and a component cannot look right in one theme and wrong in another.

**What follows from it.**

- Light and dark come from `light-dark()`, not from a media query, so a page such as Storybook can show one side by setting `color-scheme`. New components do not use Tailwind's `dark:` variant.
- What differs between themes beyond color, such as a raised calendar card or ticks at the half hours, must become a token too.
- The components copied from shadcn are replaced by MyCal's own, in `src/renderer/kit/`, still on Base UI. Each is a plain view with a story: it gets what it shows and says what the user did. The app keeps thin wrappers that open them and talk to the main process. This replaces the shadcn part of the entry of 2026-11-17 below.

## 2026-11-20: An import is a one-time copy without guests

**Decision.** Importing an `.ics` file copies its events into one calendar the user picks. Guests are left out. On a Google calendar the copy keeps the file's UID, through Google's own import call. A time that the file moved inside a series becomes an event of its own, and the series leaves that time out.

**Why no guests.** Google's own import leaves them out too. With guests on a copy, Google can treat the user as the organizer of other people's meetings, and a provider may send invitations.

**Why the UID is kept.** A calendar then cannot get the same event twice by accident, and MyCal already stacks copies of one event by UID. Google refuses the same UID twice on one calendar, so "import again" makes a plain new event.

**Why moved times stand alone.** A changed occurrence must point at its series by the provider's own ID, and each provider does that differently. An event of its own next to a series with one day left out looks the same on the calendar and works on every provider.

**What it costs.** macOS gives no way to set an event's UID, so on a Mac calendar "already there" also goes by the same title at the same time. EventKit takes a rule and not the file's own lines, so a Mac calendar gets a series only when MyCal's form can show its rule; the dialog names the others. What Google does with a UID that the calendar has outside the dates MyCal holds is not tested with a real account.

## 2026-11-19: The Homebrew cask is how MyCal knows that a newer release is out

**Decision.** CI writes a Homebrew cask for each release into the owner's public tap. MyCal reads that file once a day and at each start, compares its version with its own, and shows a line with a link to the release when the cask is newer. An install made with Homebrew also gets the upgrade command. A switch in Settings turns the check off.

**Why the cask.** The repository is private, so the app cannot ask GitHub for its releases without a token, and it has none. The tap is public. One file there serves both Homebrew and the check, and the app needs no credential.

**Why not a token.** `HOMEBREW_GITHUB_API_TOKEN` is set in a shell profile, so an app opened from Finder does not see it, and it usually has wide access to the user's GitHub account. An app should not take it unasked.

**Versions get an order.** A release was `0.2.0-g<commit>`, which says different but not newer. It is now `0.2.0-<commit count>.g<commit>`. A build from source has no count and is never told to update.

**What it costs.** One request a day to `raw.githubusercontent.com`, which the README names. The app's name, the repository's name and the current version are public in the tap. Installing through the cask still needs a token while the repository is private.

**Not verified yet.** The CI step that writes the cask, and a real `brew install` from it, run for the first time when the tap's token is set.

## 2026-11-19: Releases are signed with a Developer ID and notarized

**Decision.** With an Apple Developer account, the release is signed with a Developer ID Application certificate, with the hardened runtime, and notarized through an App Store Connect API key. CI does it for pushes to `main`. Every other build is signed ad hoc. The self-signed certificate and its script are gone.

**Why.** The self-signed certificate did not stop the "unverified developer" warning or the Keychain password prompt after every update; an entry further down has the details. A Developer ID gives the app an Apple Team ID, which is what macOS groups Keychain access by, and notarization is what Gatekeeper accepts for a download.

**Why an API key, not an Apple ID.** The key is made for automation, can be revoked alone, and keeps the Apple ID and its password out of the repository's secrets. electron-builder's own docs recommend it.

**What the hardened runtime needs.** One entitlements file for the app and everything inside it: JIT for Electron, and calendars and contacts. Without those two, macOS does not show its permission question to a hardened program, and the EventKit helper is such a program. A build with the hardened runtime showed that the helper is signed with the file.

**The bundle ID** changed with it, from `local.mycal` to `com.ahmedelgabri.mycal`, on a domain the owner has. To macOS that is a new app: it asks for the calendar, contacts and notification permissions once more. Accounts and settings stay, because the profile folder goes by the app's name.

**Verified.** The release `v0.1.0-gfa26b8e` was signed with the Developer ID certificate and notarized in CI: `stapler` found the ticket, Gatekeeper answered "Notarized Developer ID", and the end-to-end tests and the packaged start passed on that build. The first try failed because the secret held an "Apple Development" certificate, which Apple's notary refuses; only "Developer ID Application" works.

**Seen on the owner's Mac.** The first signed install asked for the Keychain password and the permissions once. A second signed build, made with `pnpm dist:notarized` and installed over it, asked for nothing.

## 2026-11-19: One build, no switches for unfinished features

**Decision.** There is one MyCal build. A feature is either in it, for everyone, or not in the code at all. There is no build-time or run-time switch for features that are not ready, and no second "Preview" app.

**Why.** A switch makes it cheap to add a feature before deciding that it belongs in MyCal. Deciding first, and then shipping it to everyone, keeps the app small and keeps one thing to test and support.

**What was tried.** A build switch (`MYCAL_FEATURES`) with a separate Preview app was built and worked, and was removed before it was pushed.

## 2026-11-18: In the renderer, DOM code is React

**Decision.** Code in the renderer that touches the DOM is a React component or a hook: listeners, observers, measuring, scroll positions and style elements start in an effect, use refs, and end with the component. Plain modules hold logic with no DOM: dates, panning math, the event diff, placement.

**Why.** The calendar was drawn by a plain controller with its own React root, next to plain helper modules that put listeners on its element and style elements in the document head. The rest of the window was React. Two ways to own the DOM meant knowing, for each piece, which side set it up and whether anything ever took it down.

**What it looks like.** `App` renders `CalendarView`, which draws FullCalendar as its child and gives the app a handle. The month scroll, the year scroll and the all-day row fit are hooks of `CalendarView`. Shortcuts, the connection listeners and the peeking sidebar are hooks of `App`, which also draws the popups and the event popover.

**What it looks like, continued.** Panning, the layout of overlapping events and the grid sizes are hooks of `CalendarView` too. What is left in `calendar-view.tsx` is the steering: FullCalendar's options and the moves between dates and views, made once when the component first draws. It sets up no listener or observer of its own.

**Exceptions.** `scroll-sync.ts` is a class, because FullCalendar's plugin interface asks for one. Each event's element gets its right-click and drag-hint listeners in FullCalendar's `eventDidMount`, since FullCalendar owns those elements.

## 2026-11-18: A guest does not change someone else's event from MyCal

**Decision.** An event another person organizes is read-only in MyCal, also when the organizer turned on "Guests can modify event". The popover then says that guests can change it in Google Calendar and links there. A try to drag it shows the same in a message.

**Why.** A probe with two real accounts: the organizer made an event with `guestsCanModify`, the guest moved and renamed it through the Calendar API. Google answered 200 both times, but only the guest's own copy changed; the organizer's event kept its time and name. The answer was the same with the setting off. So a move in MyCal would show the guest a time nobody else has, with no error. Google Calendar's own app can make the change for everyone; the public API gives no way to. Notion Calendar does the same and sends the user to Google Calendar.

**Limits of the probe.** It read the organizer's event 2 seconds after the change, and the organizer was a secondary calendar: the first one the account owns, which turned out to be Google's Birthdays calendar, a special one. A slower propagation would look the same. If a tester shows that the change does arrive, this can be opened again.

**Also fixed.** MyCal took an event as the user's own when the `organizer.self` field was missing. The field is optional and false by default, so that rule could mark an invitation as the user's own. Not checked against a real answer from Google.

## 2026-11-18: The user orders the sidebar; groups and calendars move, a calendar stays in its group

**Decision.** The sidebar is one list of groups: each Google account, People, From a link, and each account on this Mac. The user drags a group up or down, and a calendar inside its group. A calendar cannot leave its group. The order is kept on this Mac, next to which calendars are hidden.

**Why.** A stack of copies puts the calendar listed first on top, so the user needs a way to say which is first. Moving whole groups lets a calendar on this Mac go above a Google one. Keeping a calendar in its group keeps the account headers, with their remove and sign-in buttons, true.

**How.** The browser's own drag and drop, no library: the lists are short and need no animation. The stored order is a list of the keys the user moved; anything new goes after them.

**Mouse only.** There is no way to order with the keyboard, on purpose.

## 2026-11-18: Calendars from a link are read with ical.js and kept as text

**Decision.** MyCal reads iCalendar feeds with the `ical.js` library (Mozilla, MPL-2.0, no dependencies of its own). It keeps each feed's text as last fetched, and works out the events for the dates on screen from that text when asked.

**Why a library.** A feed carries series with rules, left-out days, changed occurrences and its own time zone rules. Getting those right is the hard part of a calendar, and `ical.js` is what Thunderbird uses for it.

**Why keep the text, not the events.** Events from accounts are stored per time range, because MyCal fetches them per range. A feed comes whole. Keeping the text means any dates can be shown, also without a connection, with no "which ranges do I hold" bookkeeping.

**Only https.** A feed's link is all one needs to read the calendar, so MyCal refuses plain http and keeps the link encrypted. `webcal://` links are read as https.

**What we gave up.** A feed is fetched whole every time; there is no "what changed". An alert that the feed sets at a fixed time, or counted from an event's end, is ignored.

## 2026-11-18: All-day events alert at the times Google gives

**Decision.** MyCal alerts for an all-day event at the alert times Google returns for it, counted back from midnight at the start of the day. For an all-day event that says "use the calendar's default", it uses the calendar's default alert times, as for a timed event.

**Why.** Google keeps separate default alerts for all-day events, and its API has no field for them. A count over two real accounts showed how they arrive instead: of 298 all-day events, none said "use the default". Each carried its own alert times, such as 10 minutes or 2 and 8 hours before midnight, or none. So MyCal alerts when Google itself does, and the "use the default" case did not occur.

**What stays possible.** An all-day event that does say "use the default" would alert at the timed default before midnight, for example at 23:50 the evening before. An alert set after midnight, such as "on the day at 9:00", may not come through the API at all; that was not seen in the count either.

## 2026-11-18: Calendars on this Mac are not copied into the event store

**Decision.** MyCal keeps reading the calendars on this Mac from EventKit each time. It does not copy them into `events.db` as it does with Google events.

**Why.** Google events are copied because Google is on the network: without a copy every draw waits for a request and nothing shows offline. macOS already keeps the Mac calendars in a local database and syncs them itself, so a read is local, works offline and is current. The helper's `watch` command tells MyCal when that database changes.

**Measured.** On one Mac, medians of 15 runs: a week 28 ms, six weeks 30 ms, three years 51 ms through the helper, against 2, 3 and 32 ms from the event store. About 20 ms of each helper read is starting the helper. That Mac's calendars held few events (78 in three years), so a busy calendar is not measured.

**What a copy would cost.** Two versions of each event that can disagree, code to find what changed (EventKit only says that something changed), and iCloud and Exchange events in a file that is not encrypted.

**If Mac calendars become slow.** First keep the helper running, which removes the start cost without a copy. The copy stays possible.

## 2026-11-18: Notifications for every calendar, each on its own timer

**Decision.** MyCal shows notifications for events on every calendar: Google calendars and the calendars on this Mac. Every alert due in the next 10 minutes has its own timer, set for its exact time. The timers are set again whenever the events MyCal holds change, and at least once a minute. About 20 seconds before an alert, MyCal reads that event again from its calendar.

**Why every calendar.** A calendar in macOS Calendar does not always alert: that depends on the Calendar settings and on the account. Where macOS does alert, an event shows twice; "Turn notifications off" on that calendar in MyCal's sidebar stops MyCal's.

**Why exact timers.** An alert must not be late. An earlier version looked every 30 seconds and could be that late.

**Why read again, and why early.** The stored event can be a minute old, and an alert for a meeting that was moved or cancelled a moment ago is worse than none. The read starts before the alert so the alert does not wait for it: when the time comes without an answer, MyCal alerts from what it holds.

**What stays possible.**

- An event created or moved elsewhere less than about a minute before its alert time can be missed or shown late. MyCal asks Google what changed once a minute; sooner needs change notifications from Google, which need a server.
- An alert that came due while the Mac slept shows at wake, if its event started less than 5 minutes ago.
- macOS can slow the timers of an app that has no window (App Nap). Measured on 2026-11-18 with a windowless Electron app that set a timer every 20 seconds, as MyCal does: over 30 minutes in the background, started the way Finder starts apps, the worst of 90 timers was 2 ms late. Two 12-minute runs, with and without Electron's suspension blocker, gave at most 5 ms. So MyCal does not opt out of App Nap. Not measured: a Mac on battery for hours with the lid closed and open again.
- Alerts set to email are ignored.

## 2026-11-18: Published builds, each user's own Google project, no Apple Developer ID yet

**Decision.** CI publishes a DMG for every push to `main`. It carries no Google client: MyCal asks each user for a client ID and secret from their own Google Cloud project and stores them encrypted. Builds are signed with one self-signed certificate, not by Apple.

**Why.** Testers should not need Nix and Xcode to try MyCal, and the builder's Google project should not be shared with them. A build made with `.env.local` still carries that client, for the builder's own use.

**The self-signed certificate did not do its job.** It was added so macOS would stop asking for the Keychain password after every update. An ad hoc signature is different for every build; with one certificate, every build is "identifier `local.mycal` and this certificate". That part works. But the prompt stayed: macOS also groups Keychain access by Apple Team ID, and without one it remembers the exact build. So every update still asks once. Only an Apple Developer ID fixes this; with notarization it also removes the "unverified developer" warning. For now MyCal keeps the prompt (decided 2026-11-18) until a Developer ID is judged worth its yearly fee. The certificate stays, since it is harmless and may help macOS remember the calendar permission, which is not tested.

**Not chosen: reading the key through Apple's `security` tool.** That would end the prompt, but any program running as the user could then read the key without one.

**What we accepted.** A Keychain password prompt after every update. The certificate's key is a repository secret; anyone with it could sign an app with MyCal's signature. Each user must create a Google project before the first sign-in.

## 2026-11-17: React, with shadcn on Base UI (shadcn replaced by the kit, see above)

**Decision.** The renderer moves from Preact to React 19, with `@fullcalendar/react`, `@tanstack/react-query` for data loaded from the main process and `@tanstack/react-store` for shared state. Dialogs, menus, pickers and Settings are built on shadcn components with Base UI underneath, in shadcn's Mira style, styled with Tailwind 4. The calendar grid keeps MyCal's own look and colors on FullCalendar's plain Forma theme.

**Why.** Preact was chosen because the plain `fullcalendar` package depends on it. That missed `@fullcalendar/react`, which is written in React itself, and FullCalendar's ready themes for shadcn, which only exist for React. With React, the calendar and the rest of the UI share one set of components and color variables.

**Why these parts.**

- **TanStack Store, not signals** (replaced by atoms, see 2026-11-22). Signals work in React only with a build transform or a hook call in every component. A store read with `useSelector` is plain React.
- **shadcn.** It copies component source into the repo, so MyCal owns it. It replaces the hand-built menus, pickers and dialogs, and brings a command palette for the planned ⌘K.
- **Base UI under shadcn, not Radix.** It is shadcn's default since July 2026 and stable since December 2025. FullCalendar's shadcn files use only MyCal's own `Button` and `Tabs`, so they work with either.
- **Not UI SDK (Vercel Labs).** First released in November 2026 and still in beta. It has behaviors but no styled components or themes, and FullCalendar has no theme for it. It could replace Base UI later without touching the app.

**What was tried and dropped.** For a short time Settings could switch between shadcn's Mira, Lyra and Rhea styles, FullCalendar's five shadcn flavors for the grid, and shadcn's seven base colors. Mira was chosen. The flavors and base colors were dropped in favor of MyCal's own grid look and colors, and the settings were removed.

**What stays as it is.** FullCalendar draws the grid and MyCal steers it through its API. The scroll syncer for panning works unchanged, since the React package has the same plugin slot.

## 2026-11-17: Our own scroll syncer for canvas panning

**Decision.** The day and week views pan like a canvas with FullCalendar's pannable time grid, which the free package contains. That layout needs a "scroller syncer" to keep the day header, the all-day row and the hour labels moving with the grid. FullCalendar ships one only in its paid scrollgrid plugin, so MyCal supplies its own (`src/renderer/scroll-sync.ts`) through the plugin slot the free package has for it.

**Why.** The layout already does what MyCal needs: a day header that moves only sideways, hour labels that move only up and down, and a grid that moves both ways. The other paths cost more:

- **FullCalendar Premium.** As of v7 its licenses are a paid commercial one, a non-commercial one for registered non-profits only, and AGPLv3 for projects that are fully open source. None fits a personal app without paying or adopting AGPLv3.
- **Another library.** None of the ones checked offers endless sideways panning. EventCalendar (MIT) came closest; Schedule-X charges for drag features; TOAST UI Calendar is archived. A switch would mean rewriting the calendar layer and most end-to-end tests.
- **Our own grid.** Notion Calendar does this. It gives full control, but means rebuilding event layout, drag, resize and selection.

**What we accepted.**

- MyCal writes its own version of a feature FullCalendar sells. The MIT license of the free package allows it; MyCal uses none of the paid code.
- The syncer is written against `ScrollerSyncerInterface` and reads each scroller's element, both internal to FullCalendar. An update can break panning, so `e2e/panning.e2e.ts` must pass after every FullCalendar update.

**How panning works.** A view draws its window of days plus a buffer on each side (six weeks in the week view, two in the day view). When a pan comes to rest near either end, MyCal moves the drawn range and shifts the scroll position by the same amount, so the pan has no end. It does not do this in the middle of a pan: the trackpad's momentum is still setting the scroll position then, and the two would fight. CSS scroll snap brings it to rest on a day boundary.

**Revisit when.** FullCalendar changes the syncer interface, or the workarounds grow. The next step would be our own time grid.

## 2026-11-17: Preact for the UI (replaced by React, see above)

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
