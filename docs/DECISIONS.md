# Decisions

Choices that shape MyCal, with the reasons. The entries are grouped by topic, newest first in each group. Each entry is in force. A choice that was replaced is one "Before" line in the entry that replaced it.

## What MyCal is

### 2026-11-19: One build, no switches for unfinished features

**Decision.** There is one MyCal build. A feature is either in it, for everyone, or not in the code at all. There is no build-time or run-time switch for features that are not ready, and no second "Preview" app. Before: a build switch (`MYCAL_FEATURES`) with a separate Preview app, dropped before it was pushed, for the reason below.

**Why.** A switch makes it cheap to add a feature before deciding that it belongs in MyCal. Deciding first, and then shipping it to everyone, keeps the app small and keeps one thing to test and support.

### 2026-11-17: Stay on Electron for now

**Decision.** MyCal stays on Electron. Tauri was considered and not chosen.

**Why.** Tauri means a backend rewritten in Rust, a second language and toolchain, and macOS-only CI for the Rust checks. MyCal must alert correctly at all times, so it runs from login in the background and syncs while the Mac is awake. Its own timers, with a new read of the event just before the alert, are more accurate than a reminder that macOS holds.

**What we accepted.** A larger app that uses more memory and energy in the background than a Tauri app. No notifications after MyCal is quit. No way to an iPhone app.

**Revisit when.** Electron's memory or energy use in the background becomes a problem, reminders must fire after MyCal is quit, or an iPhone app becomes a goal. The sync code uses no Electron API, which keeps a later move cheaper.

### 2026-11-17: Local-first, a sync server only later

**Decision.** MyCal works without a server. Google and iCloud hold the shared data, and each Mac keeps a local copy. Blocks are tagged on the events themselves, so each Mac recognizes them. MyCal runs at login, so sync covers most of the day.

**Why.** A local event database and a queue of waiting writes make navigation, startup and edits fast, and keep the app usable without a connection. There is no server to run or secure: refresh tokens and passwords stay on each Mac.

**What we accepted.** No sync while no Mac runs MyCal: changes made on a phone wait until a Mac opens MyCal. No instant change notifications from Google, which need a public endpoint: MyCal polls with sync tokens.

**Revisit when.** Blocks that are out of date while every Mac is off become a real problem. The block engine uses no desktop API and gets its reads and writes through an interface, so a server can run it.

### 2026-11-17: Desktop app, not a web app

**Decision.** MyCal stays a macOS desktop app (Electron). It does not become a web app or a PWA.

**Why.** Only a native app can read macOS Calendar through EventKit, which a browser cannot do. That reason ends on 1 January 2027, when the calendars on this Mac go away (see "Calendars on this Mac go away on 1 January 2027"). Until then MyCal stays an app, and no work goes into a web client.

**What we accepted.** No install from a URL and no automatic update. MyCal only says that a newer release is out (see "The Homebrew cask is how MyCal knows that a newer release is out").

**Revisit when.** After 1 January 2027: think about a web app then. The renderer only talks to the main process through `CalendarApi` (`src/shared/api.ts`), so a web client could implement the same interface over HTTP.

## Accounts and calendars

### 2026-12-17: Ask for contacts and rooms at sign-in

**Decision.** Google sign-in requests calendar access and read-only access to contacts and Workspace directories together. This replaces the separate switches and sign-ins. MyCal asks macOS for Contacts access during onboarding. System Settings controls it afterward.

**Why.** A user should not have to change the Google project and sign in again to invite guests or find a room. Calendar access still works when Google refuses directory access. The room fallback below stays the same.

### 2026-11-26: Rooms come from Google: the Workspace's list, else the rooms the user added

**Decision.** The Rooms field in the event form offers the Workspace's list of rooms when the user turns on "Rooms from your Workspace's list" and Google gives that list. Otherwise it offers the room calendars the user added in Google Calendar (#246). Rooms of past events are not offered. Each room offered says whether it is free at the event's time.

**Why.** Google gives a Workspace's room list, through the Admin SDK, only to an admin or to a person an admin lets see it. For other people the request is refused, so a field fed only by that list would be empty for most people. The rooms a user added in Google Calendar still come from Google and are kept up to date there. Rooms read from past events can be renamed, moved or gone.

**What we accepted.** The list needs one more permission and the Admin SDK API in the user's project, so MyCal asks for it only when the user turns it on, as for guest suggestions.

### 2026-11-26: Calendars on this Mac go away on 1 January 2027

**Decision.** MyCal stops reading macOS Calendar through EventKit on 1 January 2027 (#233). Until then the option in "Add an account" is dimmed and only shows a notice, and a user who shows Mac calendars gets the same notice once a day at the start, with Add Google and Add iCloud. Google comes first in the account flow, with no "Advanced" label. Guest suggestions from macOS Contacts stay. No code stops the reads on that day: a release after it takes the code out. Each file and symbol that goes is marked `@deprecated`, so the uses that an editor strikes through are the list of what to remove. For that, `typescript/no-deprecated` is off in the linter.

**Why.** Direct Google and iCloud do what the Mac copies cannot, such as answering invitations, and keeping both doubles every event and alert. Two ways to the same calendars also doubled the code and the tests.

**What we accepted.** Exchange, local, subscribed and other CalDAV calendars go, because they only came in through macOS. The Mac calendars cannot be moved over automatically: their hidden state, order, muted alerts and blocks stay with the Mac copies.

### 2026-11-18: The user orders the sidebar; groups and calendars move, a calendar stays in its group

**Decision.** The sidebar is one list of groups: each Google account, each iCloud account, People, From a link, and each account on this Mac. The user drags a group up or down, and a calendar inside its group. A calendar cannot leave its group. The order is kept on this Mac, next to which calendars are hidden. The drag is the browser's own drag and drop, with no library.

**Why.** A stack of copies puts the calendar listed first on top, so the user needs a way to say which is first. With whole groups that move, a calendar on this Mac can go above a Google one. A calendar that stays in its group keeps the account headers, with their remove and sign-in buttons, true. The lists are short and need no animation, so a library adds nothing.

**What we accepted.** The order cannot be changed with the keyboard.

### 2026-11-18: Calendars from a link are read with ical.js and kept as text

**Decision.** MyCal reads iCalendar feeds with the `ical.js` library (Mozilla, MPL-2.0, no dependencies of its own). It keeps each feed's text as last fetched, and works out the events for the dates on screen from that text when asked. It refuses plain http and keeps the link encrypted; `webcal://` links are read as https.

**Why.** A feed carries series with rules, left-out days, changed occurrences and its own time zone rules. Those are the hard part of a calendar, and `ical.js` is what Thunderbird uses for them. Events from accounts are stored per time range, because MyCal fetches them per range, but a feed comes whole. With the text, MyCal can show any dates, also without a connection, and does not record which ranges it holds. A feed's link is all that a person needs to read the calendar, so the link is a secret.

**What we accepted.** A feed is fetched whole each time; there is no "what changed". An alert that the feed sets at a fixed time, or counts from an event's end, is ignored.

### 2026-11-18: Calendars on this Mac are not copied into the event store

**Decision.** Until the Mac calendars go away, MyCal reads them from EventKit each time. It does not copy them into `events.db` as it does with Google events.

**Why.** Google events are copied because Google is on the network: without a copy, each draw waits for a request and nothing shows without a connection. macOS keeps the Mac calendars in a local database and syncs them itself, so a read is local and current, and the helper's `watch` command tells MyCal when that database changes. A copy would give two versions of each event that can disagree, code to find what changed (EventKit only says that something changed), and iCloud and Exchange events in a file that is not encrypted.

**What we accepted.** A read through the helper is slower than one from the event store. On one Mac with few events, the median of 15 runs for a week was 28 ms against 2 ms, and for three years 51 ms against 32 ms. About 20 ms of each helper read is the start of the helper. A busy calendar is not measured.

**Revisit when.** Mac calendars become slow. The first step is a helper that stays running, which removes the start cost without a copy.

## Sync and stored data

### 2026-12-04: Syncs take turns, and a window that gets the focus syncs at once

**Decision.** One sync runs at a time (`src/main/sync-turns.ts`). A timer tick that comes while a sync runs is skipped. A window that gets the focus waits for the sync that runs and then syncs, unless a sync with the window in front ran in the last 30 seconds. While the window is in front, MyCal asks iCloud each minute, as it asks Google, not each five minutes.

**Why.** Two syncs at once ask a calendar twice for the same changes. A focus must wait and not skip, because a sync that started in the background leaves iCloud out. The 30 seconds stop a sync at each switch between windows. The user who looks at the window expects current events, so iCloud is asked as often as Google then.

**What we accepted.** A focus can wait for a whole background sync. Polling iCloud each minute is a load on Apple that no real-account check has confirmed as accepted; [the real-account checks](REAL-ACCOUNT-CHECKS.md) have the open check.

### 2026-11-25: iCloud is direct CalDAV; only ordinary writes wait in the queue, and MyCal uses only what the server advertises

**Decision.** The main process talks to iCloud with its own CalDAV code, not a general CalDAV client. The write queue holds only creates, edits and deletes of single events without guests; meetings and moves need a connection. After an answer that is not clear, MyCal reads the event back and does not send again. It sends a write again, with its original precondition, in two cases only: the server answered with a throttle (HTTP 429), or an edit or delete reads back at the exact revision (ETag) it was made on. A create is never sent again. Conflicts and uncertain results stay visible until the user dismisses them. MyCal does a meeting action only on an owned calendar with automatic scheduling and the outbox privilege for that action, and uses MOVE only when the server advertises it and the permissions of both calendars allow it. Decline changes the guest's reply, not the event, and an invitation has no Delete. An incomplete or bad answer in a sync never erases stored events: an event that cannot be read keeps its stored copies, read-only, with a warning.

**Why.** A missing answer does not show that Apple refused the write. An applied edit or delete changes or removes its revision, so a write that reads back at that revision did not arrive, and a second arrival cannot pass `If-Match`. A missing event may have been created and then deleted on another device, and a second create would bring it back. A connected calendar can give permission to edit events without permission to invite or reply. With its own code, MyCal controls redirects, host checks, permissions for each operation and conditional requests. `docs/ARCHITECTURE.md` says how the sync works.

**What we accepted.** Meetings and moves cannot be made without a connection. A successful write does not prove that iCloud sent the invitations; [the real-account checks](REAL-ACCOUNT-CHECKS.md) cover that. The event store does not hold full DAV resources, inbox messages or passwords, so MyCal reads a resource again before a write.

### 2026-11-23: The event store runs on Effect's SQL client, with migrations; a row it cannot read is left out

**Decision.** `events.db` is opened with `@effect/sql-sqlite-node`, which runs on the same `node:sqlite` driver. Its tables come from numbered migrations in the code, run by Effect's `Migrator`. Migration 1 makes the tables MyCal had before, each only when it is not there, so an older store opens with what it holds. Each query is a `sql` template with bound values, each stored row is read through a `Schema`, and changes of more than one row run in `withTransaction`. A row that does not decode is left out and logged to `problems.log`. When the row is a copy of what an account or macOS has (events, held ranges, sync tokens, calendar lists, when contacts were read), it is also deleted. When the row is the user's own (a change that waits to be sent, a setting, a calendar from a link), it is kept. Before: rows were cast with `JSON.parse(...) as T`, dropped because a row of another shape reached the app unchecked.

**Why.** A new column or table needs a way to change a user's `events.db` in order, once. The client's transactions also hold back other queries until they end, which the store's own `BEGIN` and `COMMIT` did not. A copy comes back with the next fetch, so a kept copy that cannot be read only logs the same line at each read. The user's own data may be the only copy of what they did, so it stays for a fix.

**What we accepted.** The main bundle grew by about 190 KB. The client is marked unstable in 4.1.5. A read of 3,000 stored events through the schema takes about 10 ms. A write that waits for the database cannot run with `runSync`, so the write queue's `keep` is an effect. A change that waits to be sent and cannot be read is not sent until a fix reads it again. A contact that cannot be read is only left out, because contacts are read grouped by address.

## Blocks

### 2026-11-28: Blocks follow changes made anywhere, through a lean local engine

**Decision.** A block carries a tag on the event itself, and an engine in the main process makes each block follow its original, whatever app or person changed the original. It covers Google and direct iCloud calendars, as originals and as the calendars blocks are on. Blocks that involve a calendar on this Mac, or an event from an iCal link, keep the older `blocks.json` code until the Mac calendars go away: they follow only changes made in MyCal. `docs/ARCHITECTURE.md` says how the engine works; the table has the answers to the product questions, and the list has the rules that have a reason.

| Question | Decision |
| --- | --- |
| Someone edits a block in Google or iCloud | The original wins: the engine puts the block back, with no notice |
| Blocks made before the engine | Each link in `blocks.json` is tagged once, then retired. One whose event cannot be identified stays as it was |
| The user declines the original | The block is deleted. Accepting again later does not bring it back |
| The user removes an account | MyCal asks "Delete the blocks made from this account's events?"; the default is Keep |
| A block is deleted because its original is gone | No notice |
| Which Mac may write a block | Any Mac that has the original's account, Busy and Details alike |

- **Fresh evidence only.** An original that cannot be read, or whose UID or occurrence does not match the tag, is "unknown", and unknown never leads to a write. A delete needs a read that says "cancelled" or "declined" for that exact occurrence. Each write sends the block's version (`If-Match`). A refused write is planned again from new reads, never sent again with a newer version. A create is never sent again. The function `decide` maps the two reads to an action and is tested for each case.
- **The tag holds hashes, not addresses.** It has a hash of the original's calendar ID and of its UID, in Google's private extended properties or in `X-MYCAL-*` properties on iCloud. Hashes keep addresses off shared calendars.
- **Any Mac follows any valid tag.** Before: only the Mac that made a Details block wrote it, dropped because with two laptops a block did not follow while that Mac was closed.
- **The guard.** MyCal holds the deletes and asks "Delete them" or "Keep them" when one check would delete more than 10 blocks, or 3 or more that are over a quarter of the blocks MyCal follows, or more than 10 in 24 hours. The quarter counts only from 3 deletes, so a user with few blocks is not asked about each cancel. Updates are never held. A delete the user makes in MyCal, once the account confirms it for that event, removes its blocks at once, outside the guard.
- **A move made in MyCal binds its blocks to the new place once, with no second try (2026-12-03).** The blocks follow when the event at the new place has the same UID. When that write is refused, the block stays bound to the old place. When the account answers "cancelled" there at a later check, the block is deleted, and the user makes it again with "Block on…". Before: MyCal remembered the destination and tried again, dropped because it is state on one Mac about a move that each Mac acts on. It could overwrite a newer binding, lose a second move, and let the picker make a second block, and the other Mac still deleted the block.
- **A block's fingerprint is the two stored versions.** A block is due for a check when the stored version of the block or of its original changes. After a write, the version that the write returned stands for the block's part. Without this, each write MyCal makes changes the stored copy, the block looks changed, and MyCal reads again what it just wrote. A check keeps the fingerprint it started from, so a change that came in during the check is checked again. A block that is gone is noted with the version its stored copy had before the read: an old copy that shows again with that version is not a return. Only a newer version is, and then MyCal reads the block afresh.

**Why.** A first version had a saved pass that counted unanswered checks as possible deletes, a journal for moves, a right for one Mac to write details, and links to iCal events. Two reviews found that those parts caused most of the problems, for cases the user rarely meets: one user, two laptops, originals that move or are cancelled, blocks almost never deleted by hand. A move between calendars is rare, and the loss is one block that takes one click to make again.

**What we accepted.**

- The engine runs on each Mac, and each Mac must run a MyCal with the engine: an older MyCal runs its own follow and delete code until it is updated. Changes made while no Mac runs MyCal wait until one does.
- The guard is per Mac and counts one check at a time: deletes found across several checks can each stay under the limits.
- Races remain. The original can come back between its last read and the delete; the read is at most 30 s old when the delete is sent. Two Macs can update one block from different reads; the loser gets a refusal and catches up. A wrong delete is not repaired. Moves and series splits made outside MyCal do not bind the block again: when the old place reads as cancelled, the block is deleted.
- Someone who can edit a shared calendar could point a Details block at another of the user's events and have its details copied there. Neither Google nor iCloud can protect one event from the calendar's editors, and in practice only the user edits the user's shared calendars. Someone who guesses an address can test the guess against a hash.
- What a response means (deleted, lost access, cancelled) is decided by [the real-account checks](REAL-ACCOUNT-CHECKS.md), not by the HTTP status alone. Until the iCloud "Lost access" check is done, an iCloud event that is not there reads as unknown: its block stays when the event is deleted outside MyCal. A cancel by the organizer (`STATUS:CANCELLED`), a decline, and a delete made in MyCal still remove the block. A block that cannot be reached at the moment of a delete made in MyCal stays.

**Revisit when.** Moves between calendars become common, or a block lost in a move is reported. A sync server would close the gap while no Mac runs MyCal.

### 2026-11-22: One dialog blocks an event on several calendars; each calendar's change is its own

**Decision.** "Block on…" lists each calendar the user can write to, but not the event's own, with the calendars that hold a block already checked. Saving sends one call per change from the window, all at once: a new block, a removed block, or, for a new mode, a new block and then the removal of the old one. A change that fails does not stop the others; the message names each calendar that failed.

**Why.** Blocking on two calendars took two trips through the dialog, and a block could only be removed from the block itself. The calls the window had (`blockEvent`, `removeBlock`) cover each change. For a new mode, the new block comes first, so the time stays blocked if the change fails.

**What we accepted.** A new mode whose old block then cannot be removed leaves two blocks on that calendar until "Remove block" takes one away.

## Events and guests

### 2026-11-26: A link to an event names its calendar, its ID and its start

**Decision.** A link that opens an event in MyCal is `mycal://event?source=<source ID>&id=<event ID>&start=<start>`, with the same IDs MyCal uses inside (#213). The app has no menu item that copies one: links are for other tools. Each event the `mycal` command prints carries its link, and `mycal open <link>` opens one. MyCal reads the events of the start's day and opens the one with that calendar and ID; when it is gone, MyCal goes to that day and says so.

**Why.** The IDs are what MyCal already has for each event, so no table of short links has to be kept. The start picks the day to look in, and with it the occurrence of a series. Query values need no rules of their own for the `/` in a source ID. The link carries no title, so a link pasted somewhere says nothing about the event.

### 2026-11-21: "Undo" holds a delete back; it does not make the event again

**Decision.** A delete the user confirmed goes to the account 5 seconds later. Until then the event is only hidden, and "Undo" in the message shows it again. Only the last delete can be undone: the one before is sent when the next starts. A delete that waits is also sent when the window closes or loads again, and a quit holds on for up to 5 seconds while the waiting changes go out.

**Why.** To undo a delete that was already sent, MyCal would have to create the event again. The new event has another ID, the guests get a cancellation and then a new invitation, and their answers are lost. A delete that was never sent has none of this.

**What we accepted.** The account gets a delete 5 seconds late, and another device shows the event for that long. The window holds the delete, not the main process: if MyCal is stopped by force in those 5 seconds, the delete is not sent and the event is back at the next start.

### 2026-11-20: An import is a one-time copy without guests

**Decision.** Importing an `.ics` file copies its events into one calendar the user picks. Guests are left out. On a Google calendar the copy keeps the file's UID, through Google's own import call. A time that the file moved inside a series becomes an event of its own, and the series leaves that time out.

**Why.** Google's own import leaves guests out too: with guests on a copy, Google can treat the user as the organizer of other people's meetings, and a provider may send invitations. With the UID kept, a calendar cannot get the same event twice by accident, and MyCal already stacks copies of one event by UID. A changed occurrence must point at its series by the provider's own ID, and each provider does that differently; an event of its own next to a series with one day left out looks the same and works on each provider.

**What we accepted.** Google refuses the same UID twice on one calendar, so "import again" makes a plain new event. What Google does with a UID that the calendar has outside the dates MyCal holds is not tested with a real account. Until the Mac calendars go away: macOS gives no way to set an event's UID, so on a Mac calendar "already there" also goes by the same title at the same time, and a Mac calendar gets a series only when MyCal's form can show its rule.

### 2026-11-18: A guest does not change someone else's event from MyCal

**Decision.** An event another person organizes is read-only in MyCal, also when the organizer turned on "Guests can modify event". The popover then says that guests can change it in Google Calendar and links there. A try to drag it shows the same in a message.

**Why.** A probe with two real accounts: the organizer made an event with `guestsCanModify`, and the guest moved and renamed it through the Calendar API. Google answered 200 both times, but only the guest's own copy changed; the organizer's event kept its time and name. The answer was the same with the setting off. So a move in MyCal would show the guest a time nobody else has, with no error. Google Calendar's own app can make the change for everyone; the public API gives no way to. Notion Calendar does the same and sends the user to Google Calendar.

**What we accepted.** The probe has limits. It read the organizer's event 2 seconds after the change, so a slower propagation would look the same. The organizer's calendar was a secondary one.

**Revisit when.** A tester shows that a guest's change does arrive at the organizer.

## Notifications and the menu bar

### 2026-11-27: The `mycal` command asks the running app

**Decision.** `mycal` is a thin client (#146). It sends one line of JSON to a socket in the profile folder, which only the user can open, and prints the answer. MyCal answers from the events it holds, through the same reader as the menu bar; it starts in the menu bar, with no window, when `mycal` finds it not running. The window sends the main process its list of calendars, with the names and colors the sidebar shows, and the main process keeps it for a start with no window. The command is one bundled file, run by MyCal's own Node (`ELECTRON_RUN_AS_NODE`) through a small script in `Contents/Resources/bin`, which Homebrew links.

**Why.** The tokens, the sync and the merge of all calendars stay in one place, and `mycal` needs nothing else installed. Only the window knows the colors MyCal gives calendars that have none, and the sidebar's names and colors are what the user recognizes.

**What we accepted.** Each run starts MyCal's Node, about a tenth of a second. Without a login session MyCal cannot run, so `mycal` cannot run. The command only reads; writes come later, behind a setting.

### 2026-11-26: The next event shows in the menu bar

**Decision.** The main process shows the next event of today by the menu bar icon, as "Title in 12 min", and in the icon's menu the events that have not ended, for today or for the number of days Settings asks for. It leaves out declined events, working locations and blocks; all-day events are in the menu only when Settings says so. A calendar hidden in the sidebar is left out, and so is one with "Hide from menu bar" in its sidebar menu, as "Turn notifications off" does for alerts. The choices are kept in the profile, so they hold at a start at login without a window.

**Why.** MyCal runs in the menu bar after ⌘Q, so the next event is in view without the window. The calendars are chosen where they are already managed, so no new screen is necessary.

**What we accepted.** The text is updated each minute and when the held events change, so it can be up to a minute behind. Tests read it from the recording stand-in; the real menu bar is a check by hand.

### 2026-11-26: ⌘Q sends MyCal to the menu bar

**Decision.** `⌘Q` closes the window and takes MyCal out of the Dock; it keeps running in the menu bar. The app menu calls it "Close to Menu Bar". "Quit MyCal Completely" ends MyCal: in the app menu, the menu bar icon's menu and the Dock icon's menu. macOS still quits it at logout, and so does its own Quit in the Dock icon's menu.

**Why.** MyCal sends waiting changes, keeps the stored events fresh and shows alerts while it runs. A calendar that stops at the usual quit key misses them.

**What we accepted.** `⌘Q` does not do what it does in other apps. Opening MyCal again, from the menu bar icon, a notification or a link, brings the Dock icon back.

### 2026-11-18: Notifications for every calendar, each on its own timer

**Decision.** MyCal shows notifications for events on every calendar: Google, direct iCloud and the calendars on this Mac. Each alert due in the next 10 minutes has its own timer, set for its exact time. The timers are set again when the events MyCal holds change, and at least once a minute. About 20 seconds before an alert, MyCal reads that event again from its calendar. MyCal does not opt out of App Nap.

**Why.** A calendar in macOS Calendar does not always alert: that depends on the Calendar settings and on the account. An alert must not be late; before, MyCal looked each 30 seconds and could be that late. The stored event can be a minute old, and an alert for a meeting that was moved or cancelled a moment ago is worse than none. The read starts before the alert so the alert does not wait for it: when the time comes without an answer, MyCal alerts from what it holds. App Nap was measured with a windowless Electron app that set a timer each 20 seconds: over 30 minutes in the background, the worst of 90 timers was 2 ms late.

**What we accepted.** Where macOS also alerts, an event shows twice; "Turn notifications off" on that calendar in MyCal's sidebar stops MyCal's. An event created or moved elsewhere less than about a minute before its alert time can be missed or shown late: MyCal asks the accounts what changed once a minute and when the window gets the focus, and sooner needs change notifications from Google, which need a server. An alert that came due while the Mac slept shows at wake only if its event started less than 5 minutes ago. Alerts set to email are ignored. Not measured: a Mac on battery for hours with the lid closed and open again.

### 2026-11-18: All-day events alert at the times Google gives

**Decision.** MyCal alerts for an all-day event at the alert times Google returns for it, counted back from midnight at the start of the day. For an all-day event that says "use the calendar's default", it uses the calendar's default alert times, as for a timed event.

**Why.** Google keeps separate default alerts for all-day events, and its API has no field for them. A count over two real accounts showed how they arrive: of 298 all-day events, none said "use the default". Each carried its own alert times, such as 10 minutes or 2 and 8 hours before midnight, or none. So MyCal alerts when Google itself does.

**What we accepted.** An all-day event that does say "use the default" would alert at the timed default before midnight, for example at 23:50 the evening before. An alert set after midnight, such as "on the day at 9:00", may not come through the API at all; the count did not show one.

## The window

### 2026-11-27: Every setting in the command menu, from one list

**Decision.** The command menu finds each setting of Settings once something is typed (#253). A switch turns over when picked; a choice lists its values in a second step; a time, a key or text opens Settings at that field; an action, such as installing the `mycal` command, runs, and opens Settings at its row only to say how it went. The label, hint, choices and place of each setting are in one list, `setting-list.ts`, which the Settings form and the command menu both read.

**Why.** A setting has the same name in both places and is added in one. Settings stays the one place that shows a note or a refusal from macOS, with its links, so the command menu does not have a second way to say it.

**What we accepted.** Settings come after the commands, unlike the first drawing: with settings first, typing a command's name, such as "day view", found a setting first and Enter changed it. A field typed in Settings is not typed in the command menu.

### 2026-11-23: The view is picked from one list, at every width

**Decision.** The top bar has one view switch: a list that shows the view in use and opens to the others. Today stays a button at every width. Before: a row of five buttons, and a second switch for a narrow window, dropped because the row did not fit half the screen of a 14-inch MacBook Pro.

**Why.** One switch is simpler, and it fits any width.

**What we accepted.** One more click to change the view with the pointer. The keys (D, W, M, Y and 2 to 6) are as before, and the list does not show them on hover.

### 2026-11-18: In the renderer, DOM code is React

**Decision.** Code in the renderer that touches the DOM is a React component or a hook: listeners, observers, measuring, scroll positions and style elements start in an effect, use refs, and end with the component. Plain modules hold logic with no DOM: dates, panning math, the event diff, placement. There are two exceptions. `scroll-sync.ts` is a class, because FullCalendar's plugin interface asks for one. Each event's element gets its right-click and drag-hint listeners in FullCalendar's `eventDidMount`, because FullCalendar owns those elements. `docs/ARCHITECTURE.md` lists the components and hooks.

**Why.** Before, a plain controller with its own React root drew the calendar, next to plain helper modules that put listeners on its element and style elements in the document head. The rest of the window was React. With two ways to own the DOM, each piece needed the knowledge of which side set it up and whether anything took it down.

### 2026-11-17: React 19, with MyCal's own components on Base UI

**Decision.** The renderer is React 19, with `@fullcalendar/react`. Dialogs, menus, pickers and Settings are MyCal's own components in `src/renderer/kit/`, on Base UI, styled with Tailwind 4. The calendar grid keeps MyCal's own look and colors on FullCalendar's plain Forma theme. FullCalendar draws the grid and MyCal steers it through its API. Before: Preact, chosen because the plain `fullcalendar` package depends on it, dropped because `@fullcalendar/react` is written in React itself. Before: components copied from shadcn, dropped for the kit (see "One set of design tokens, and a theme is only values").

**Why.** With React, the calendar and the rest of the UI share one set of components and color variables. Base UI was stable since December 2025. UI SDK (Vercel Labs) was not chosen: it was first released in November 2026 and still in beta, and it could replace Base UI later with no change to the app.

### 2026-11-17: Our own scroll syncer for canvas panning

**Decision.** The day and week views pan like a canvas with FullCalendar's pannable time grid, which the free package contains. That layout needs a "scroller syncer" to keep the day header, the all-day row and the hour labels moving with the grid. FullCalendar ships one only in its paid scrollgrid plugin, so MyCal supplies its own (`src/renderer/scroll-sync.ts`) through the plugin slot the free package has for it.

**Why.** The layout already does what MyCal needs: a day header that moves only sideways, hour labels that move only up and down, and a grid that moves both ways. The other paths cost more. FullCalendar Premium: as of v7 its licenses are a paid commercial one, a non-commercial one for registered non-profits only, and AGPLv3 for projects that are fully open source; none fits a personal app without payment or AGPLv3. Another library: none of the ones checked offers endless sideways panning; EventCalendar (MIT) came closest, Schedule-X charges for drag features, and TOAST UI Calendar is archived, and a switch would mean a rewrite of the calendar layer and most end-to-end tests. Our own grid, as Notion Calendar has: full control, but a rebuild of event layout, drag, resize and selection.

**What we accepted.** MyCal writes its own version of a feature FullCalendar sells; the MIT license of the free package allows it, and MyCal uses none of the paid code. The syncer is written against `ScrollerSyncerInterface` and reads each scroller's element, both internal to FullCalendar. An update can break panning, so `e2e/panning.e2e.ts` must pass after each FullCalendar update. MyCal moves the drawn range only when a pan comes to rest, not in the middle of a pan: the trackpad's momentum still sets the scroll position then.

**Revisit when.** FullCalendar changes the syncer interface, or the workarounds grow. The next step would be our own time grid.

## Design

### 2026-11-23: MyCal asks Core Location from its own process, and keeps a coarse place

**Decision.** With "Real sunrise and sunset" on, MyCal asks Core Location for the Mac's place once at each start, and works out sunrise and sunset itself. The question comes from a Node-API module (`native/location/location.m`) that the main process loads. The module rounds the place to one decimal of a degree, about 11 km, before MyCal gets it. The window keeps that place with its settings and forgets it when the switch goes off. No request carries the place. A start turns the switch off when macOS says no or was never asked. Before: the EventKit helper asked, dropped because the helper is a bare program with its own ID, so its switch in System Settings went back off at once and MyCal could not be allowed (#227).

**Why.** Location Services keeps its switch per app, and only for an app that Launch Services knows. Asked from MyCal's own process, the question names MyCal and the switch stays. Electron's `navigator.geolocation` shows no macOS question in a signed app ([electron/electron#45290](https://github.com/electron/electron/issues/45290)). The sky needs the region, not the street, so MyCal does not hold more than that. A place from the time zone alone needs no permission, but it is wrong by hundreds of kilometers in a wide zone, which moves sunrise by more than half an hour.

**What we accepted.** One more native file to build and sign, next to the helper. The question cannot be tried in a development build: it only shows for a signed app with the usage text, so [the real-account checks](REAL-ACCOUNT-CHECKS.md) have the check by hand, and the end-to-end tests use the fake helper in the module's place. Macs that used an older MyCal keep its location entries, which nothing can change. One of them can take over MyCal's row in System Settings so its switch does not stay on; deleting MyCal and installing it again clears them.

### 2026-12-17: Both the design mockup and the drafts use the app's kit in Storybook

**Decision.** The mockup that is the spec for the UI is the Storybook page "Design/Mockup". Each of its pictures is a story of the kit, drawn with `composeStories`, so a picture is the component the app uses with the app's own CSS. Try new designs in "Design/Drafts" with the same kit components and Storybook toolbar. Once built, a design moves into the mockup as a kit story and leaves the drafts. Before: the drafts used a separate HTML page with its own styles and theme controls.

**Why.** Before, the mockup was HTML and CSS written by hand, and the kit copied it by hand: two drawings of each part that drifted apart. A picture made from the component cannot drift from the app.

**What we accepted.** Overlays take the stage they are in from `kit/Stage.tsx`, so that a dialog or menu can draw in the mockup page's flow. This is the one thing the kit knows about the mockup.

### 2026-11-21: One set of design tokens, and a theme is only values

**Decision.** Each color, corner, font and timing has one name in `src/renderer/tokens.css`. A theme gives these names other values and has no CSS of its own. The themes are Classic, Daylight, Pebble and Dial. Classic is the look MyCal had before the themes and is the default: a user gets a new look only by choosing it. Components are MyCal's own, in `src/renderer/kit/`, on Base UI. Each is a plain view with a story: it gets what it shows and says what the user did. The app keeps thin wrappers that open them and talk to the main process. Before: components copied from shadcn, dropped because they brought a second set of color names.

**Why.** The app had two sets of color names with the same values written twice, one for the older styles and one for the shadcn components. A theme on top of that would be a third copy. If a theme may change only what a token exposes, a new theme costs one file, and a component cannot look right in one theme and wrong in another.

**What we accepted.** Light and dark come from `light-dark()`, not from a media query, so that a page such as Storybook can show one side by setting `color-scheme`; components do not use Tailwind's `dark:` variant. What differs between themes beyond color, such as a raised calendar card or ticks at the half hours, must become a token too.

## Code style and tools

### 2026-12-04: MyCal's own lint rules are an oxlint JS plugin

**Decision.** The rules that oxlint does not have, such as no `else if` and no `try`, are rules of one JS plugin, `configs/oxlint/rules.mjs`, which `.oxlintrc.json` loads. A check that needs more than one file is a script, as `scripts/unused-members.ts`.

**Why.** One tool and one run give all rules, with the same messages in the editor and in `pnpm check`. A script for each rule is a second tool to run and to keep.

**What we accepted.** oxlint's configuration schema says "JS plugins are in alpha and not subject to semver", so an oxlint update can change the plugin interface. A rule sees one file at a time and cannot count uses across files. `scripts/unused-members.ts` reads the code with TypeScript's API, which is unstable in TypeScript 7.

### 2026-11-26: The window asks the main process with Effects, and a failure arrives as its typed error

**Decision.** An IPC handler answers `{ ok: true, value }` or `{ ok: false, error }`, where the error is its tag and fields as plain data. The preload passes the answers on as `window.calendarBridge`. In the window, `calendar` (`src/renderer/calendar-api.ts`) makes each request an Effect that fails with `RequestFailed`: the text the user reads, made from the typed error the main process failed with. The error classes are in `src/shared/errors.ts`. Each dialog (`openPopup`) is an Effect that answers its value or null. Code that asks, opens a dialog or waits is an Effect; only the edges run one, with `run` (`src/renderer/user-action.ts`): a React handler, a listener on the bridge, and the start of the window. Before: a Promise API on `window.calendar`, dropped because each request needed a wrapper to enter an Effect, and code next to it mixed `await`, `.then` and `void` with Effects.

**Why.** Electron's `contextBridge` copies a thrown error with its message only, so the window could not tell `Offline` from `ApiError` except by reading words. A class rebuilt in the preload does not help: the copy across `contextBridge` drops it again. With Effects from the bridge and the dialogs there is one style, failures are typed, and an action the user leaves is interrupted.

**What we accepted.** A test page cannot run an Effect, so the end-to-end tests ask through `window.e2eCalendar`, a Promise handle that only the tests install.

### 2026-11-22: Effect in the main process, and @effect/atom-react for the window's state

**Decision.** MyCal is written with [Effect](https://effect.website) 4. In the main process each service is an Effect service with typed errors, built as a `Layer` under one `ManagedRuntime`; timers are fibers on a schedule; resources such as the sign-in server and the Calendar watcher live in a scope. In the window, shared state and the lists from the main process are atoms from `@effect/atom-react`. React components stay React and the kit stays plain views. The problem log stays synchronous. `docs/EFFECT.md` has the plan, the measures against the code before, and the findings. Before: TanStack Store and TanStack Query in the window, dropped for one way to hold state and to ask the main process. Signals were not chosen: in React they need a build transform or a hook call in each component.

**Why.** A failure's type says what can go wrong, and the code handles it by type instead of by message. Order, sharing and time limits are library tools (a `Semaphore`, a `Deferred`, `timeoutOrElse`) instead of promise chains made by hand, and a time limit ends the work it limits. A failure in a timer or a background task is written to `problems.log` instead of only to the console. Tests of time run on Effect's `TestClock`.

**What we accepted.** About 17% more main-process code; bundles 350 KB (main) and 408 KB (window) larger; the first events of a cold start about 60 ms later; a style that takes time to learn; Effect 4's atoms marked unstable in 4.1.5; Promise wrappers where the code meets Electron's own APIs.

## Builds and releases

### 2026-11-19: The Homebrew cask is how MyCal knows that a newer release is out

**Decision.** CI writes a Homebrew cask for each release into the owner's public tap. MyCal reads that file once a day and at each start, compares its version with its own, and shows a line with a link to the release when the cask is newer. An install made with Homebrew also gets the upgrade command. A switch in Settings turns the check off. A release version is `0.2.0-<commit count>.g<commit>`, so versions have an order; a build from source has no count and is not told to update.

**Why.** The repository is private, so the app cannot ask GitHub for its releases without a token, and it has none. The tap is public. One file there serves both Homebrew and the check, and the app needs no credential. A token was not chosen: `HOMEBREW_GITHUB_API_TOKEN` is set in a shell profile, so an app opened from Finder does not see it, and it usually has wide access to the user's GitHub account. Before: versions were `0.2.0-g<commit>`, dropped because that says different but not newer.

**What we accepted.** One request a day to `raw.githubusercontent.com`, which the README names. The app's name, the repository's name and the current version are public in the tap. Installing through the cask still needs a token while the repository is private.

### 2026-11-19: CI publishes each release, signed with a Developer ID and notarized, with no Google client

**Decision.** CI publishes a DMG for each push to `main` that changes the app; a push that changes only docs, stories, unit tests or lint settings makes no release. The release is signed with a Developer ID Application certificate, with the hardened runtime, and notarized through an App Store Connect API key. Each other build is signed ad hoc. The release carries no Google client: MyCal asks each user for a client ID and secret from their own Google Cloud project and stores them encrypted. A build made with `.env.local` still carries that client, for the builder's own use. Before: one self-signed certificate, dropped because it did not stop the "unverified developer" warning or the Keychain password prompt after each update.

**Why.** Testers should not need Nix and Xcode to try MyCal, and the builder's Google project should not be shared with them. macOS groups Keychain access by Apple Team ID, which only a Developer ID gives; without one it remembers the exact build and asks again after each update. Notarization is what Gatekeeper accepts for a download. An API key, not an Apple ID: the key is made for automation, can be revoked alone, and keeps the Apple ID and its password out of the repository's secrets. Reading the Keychain key through Apple's `security` tool was not chosen: each program that runs as the user could then read the key with no prompt.

**What we accepted.** The Apple Developer account has a yearly fee. Each user must create a Google project before the first sign-in. The hardened runtime needs one entitlements file for the app and everything inside it: JIT for Electron, and calendars and contacts, without which macOS does not show its permission question to a hardened program such as the EventKit helper. The bundle ID changed from `local.mycal` to one on a domain the owner has. To macOS that is a new app: it asked for the calendar, contacts and notification permissions once more. Accounts and settings stayed, because the profile folder goes by the app's name. Apple's notary refuses an "Apple Development" certificate; only "Developer ID Application" works. `docs/RELEASING.md` says how a release is made.
