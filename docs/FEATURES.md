# Features

What MyCal does today, and what is planned. The [MyCal project](https://github.com/users/ahmedelgabri/projects/2) tracks the work; this file tracks what the app does.

Legend: ✅ works · 🧪 built, not tested with real calendars yet · ⬜ not built

## Accounts and calendars

| Feature | State | Notes |
| --- | --- | --- |
| Told when a newer MyCal is out | 🧪 | Once a day MyCal reads the version of its Homebrew cask in the public tap. When that is newer, a line above the calendar says so, with a link to the release and, for an install made with Homebrew, the upgrade command. "Later" hides it until the next release. Settings turns the check off. A build from source is never told. |
| Account flow | 🧪 | One dialog that adds calendars step by step. A new user gets it at the first start, as the first run; later "Add an account" in the sidebar opens it. It asks where the calendars are and takes the user through that source. A step that is not needed is left out: the Google project when MyCal has one. The ways are Google, iCloud and a link; "Calendars on this Mac" is dimmed and only shows the notice that it goes away. Google: the project, its client ID and secret, the sign-in in the browser, what to do when Google refuses, which calendars to show. A link: what the link gives before it is added, and what to look for when it is no calendar. Only the first run ends with the choice of a look, three settings (notifications, open at login, the first day of the week) and four things worth knowing; it is shown once. Closing the dialog at any step keeps what was done. |
| Sign in with Google | ✅ | OAuth with PKCE in the browser. Tokens are encrypted with macOS `safeStorage`. |
| Several Google accounts | ✅ | Each account is listed in the sidebar with its calendars. |
| Remove an account | ✅ | Asks for confirmation. Removes it from this computer only. When MyCal knows blocks made from the account's events, it also asks whether to delete them; Keep is the default. |
| Every Google calendar | ✅ | Owned, shared and subscribed calendars. |
| Direct iCloud calendars | 🧪 | Add an Apple Account with an app-specific password. MyCal checks it before saving it and reconnects only to the same account. Each calendar's permissions control what MyCal can do. |
| Calendars on this Mac | ✅ | Every macOS Calendar calendar through EventKit (iCloud, Exchange, local and others). Going away on 1 January 2027 (#233): it can no longer be added, and a user who shows them gets a notice once a day at the start, with Add Google and Add iCloud. Nothing moves over automatically. |
| Import an `.ics` file | 🧪 | Copies the events of a file into one of your calendars, once; it does not stay in sync with the file. Start it from the `+` on an account in the sidebar, File → Import…, the command menu, a file dropped on the window, or a double-click on the file in Finder (choose MyCal under "Open With"). A dialog shows what is in the file and asks for the calendar. One event, or one series, shows in full, with how often it repeats and until when. Guests are not copied and nothing is sent to anyone. Events the calendar has already are named and skipped unless you ask for a second copy. A calendar on this Mac takes a series only when it repeats in a way MyCal's own form can show. |
| Refresh by hand | 🧪 | MyCal checks Google about once a minute and iCloud about every five minutes when reachable. While its window has the focus it checks iCloud once a minute too, and it checks both when the window gets the focus. `⌘R`, View → Refresh, "Refresh" in the command menu or a click on the status line at the bottom of the sidebar asks all of them now: Google, iCloud, the links and the calendars on this Mac. |
| Show or hide a calendar | ✅ | Click the calendar in the sidebar. Remembered between launches. |
| Fold an account in the sidebar | 🧪 | A button on the heading of a Google account or an account on this Mac hides its list of calendars, and shows it again. Remembered per account. It only hides the list: the calendars stay shown or hidden, and their events stay in the calendar. |
| Order the sidebar | ✅ | Drag a group (a Google account, People, From a link, an account on this Mac) up or down, or a calendar inside its group. Remembered between launches. Lists of calendars elsewhere, and stacks of copies, follow this order. |
| Right-click a calendar | ✅ | Show only this calendar, Change color, Hide, Make default for new events. |
| Other people's calendars | ⬜ | Look up a person's Google calendar and overlay it on yours; optionally save it to the sidebar. Without sharing, Google only gives busy and free times. |
| Change a calendar's color | ✅ | Written back to Google or macOS. Direct iCloud color changes stay in MyCal. |
| Outlook | ⬜ | Removed for now. An earlier version is in the git history. |
| Calendars from a link (ICS) | 🧪 | Read-only, for accounts that do not let apps sign in: paste the calendar's private iCal link (https or webcal). MyCal reads events, series with their changed and left-out days, time zones from the feed, guests and alerts. It fetches the link again every 15 minutes (Settings: 1, 5, 10, 15 or 30), keeps the last text for use without a connection, and marks the calendar in the sidebar when the link fails. Not yet tried with a real feed from Google or Outlook. The calendar takes the name its link gives; you can give it your own when you add it, or later with "Rename…" in its right-click menu. |
| Other people's calendars | 🧪 | Type a person's mail address in the field under the mini calendar, or in the command menu, to see their Google calendar next to yours. If it is shared with one of your accounts you see their events, read-only; if not, only when they are busy. A person added in the sidebar stays; one from the command menu stays until MyCal quits unless you click Keep. With guest suggestions on, both places also find people by name, from the accounts' contacts: only those whose calendar one of your Google accounts may see, at least when they are busy, as Google answers. Contacts on this Mac are not offered there, so their addresses never go to Google. Without a Google account none of this shows: no field, no people in the command menu, and no Google-only settings (guests from Google contacts, rooms from the Workspace). Each has a color and a checkbox like a calendar. A meeting you both are in is drawn once, as a stack. Not yet tried with real accounts. |
| Primary account and devices | ⬜ | Planned. The primary account manages the others. |

## Views and navigation

| Feature | State | Notes |
| --- | --- | --- |
| Day, week and month views | ✅ | One list in the top bar picks the view, at every width of the window. The last view is remembered. In the month view a timed event is a line with a dot, its time and its title; only events of whole days are bars. |
| Mini month in the sidebar | ✅ | Click a day to go to it. |
| Today, previous, next | ✅ | Buttons in the top bar. |
| Current time line | ✅ |  |
| Light and dark mode | ✅ | System (default), Light or Dark in Settings. |
| Settings | 🧪 | One section at a time, with the sections in a list at the left: General, Calendar, Events, Appearance, Notifications, Accounts, Shortcuts, About. Accounts lists what MyCal reads; About has the version. |
| Sky behind the logo | 🧪 | On by default; a switch in Settings, Appearance. In Pebble it reaches across the window, behind the calendar's card. Dawn, a sun that crosses, dusk, and a moon with stars, by the time of day. The hours are fixed: sunrise at 6:00 and sunset at 19:30 all year. Real sunrise and sunset need the Mac's place and are planned as a choice. "Real sunrise and sunset" in Settings, Appearance, makes it follow the sun where the Mac is; off by default, because it needs the macOS location permission. MyCal keeps the place to about 11 km, on this Mac only, and forgets it when the switch goes off. |
| Themes | 🧪 | Classic (default), Daylight, Pebble or Dial in Settings: colors, corners, the typeface and how things move. Settings and the first run show the four as small pictures to pick from, each drawn in its own theme, and the window behind changes at once. Classic is MyCal's first look. Each theme has a light and a dark side. |
| An icon per theme | 🧪 | Each theme has its own icon, for a light and a dark Mac. The Dock shows it while MyCal runs, and follows the theme and the appearance. Settings, Appearance, can pin one theme's icon. Closed, macOS shows the icon inside the app, which is Classic's: a Mac app cannot have another. The logo in the window is the same drawing in the theme's colors. |
| Animations | 🧪 | Overlays, switches and messages move, each theme in its own way. Settings: as macOS says with "Reduce motion" (default), on, or off; and a feel, natural or snappy. With less motion, nothing travels or grows and a thing appears with a short fade. The calendar does not animate from week to week yet. |
| Window size and position | ✅ | Opens maximized; the last normal size and position are remembered for when it is un-maximized. |
| N-day view | ✅ | Press `2` to `6` to show that many days, or use the button in the top bar; `7` shows the week. The count is also in Settings. Pans like the day and week views. |
| Year view | ✅ | Press `Y`. Twelve small months without lines; this month's name has the color of today. Under each day's number there is one dot per calendar color that has something on the day, three at most. Working locations get no dot. Click a day's number to open that day. The months scroll on into the years before and after; their dots show when the scroll comes to rest there, because only the year in view is loaded. |
| Hide weekends | ✅ | Toggle. Weekends shown by default. |
| Week numbers | ✅ | On by default: next to the month in the title ("November 2026 W47"), in the mini month, and in a column at the left of the month view. |
| Working hours shading | ✅ | On by default. |
| Time zones | ✅ | Up to 4 time zone columns, including this Mac's, managed in the grid's corner: + opens a search by city, region or GMT offset with each zone's current time; drag a name to reorder; click it to rename ("SF") or remove. |
| Zoom the time grid | ✅ | Taller or shorter hours. |
| Overlapping events | ✅ | As in Notion Calendar: an event that starts below the title and time of another is drawn over it, a step in from the left, at nearly the full width, so its title has room and wraps onto more lines. Events that start closer together share the width, each partly over the one before, so every title and time stays readable. Past events are paler but solid. |
| Canvas panning | ✅ | In the day and week views, pan the grid freely with the trackpad, diagonally too: day headers move only sideways, hour labels only up and down. A pan has no end and comes to rest on a day boundary, so a week can start on any day; the title and the mini month follow. Today and the arrows jump. No scrollbars in the calendar area. The month view scrolls up and down through the weeks, also without end, and rests on a week. |
| Narrow window | 🧪 | Under 720 points wide the sidebar hides by itself, and the title shows the month in short with no week. Only this Mac's hours show, so the extra time zone columns give their room to the days; they come back when the window is wider. With the sidebar hidden, the mark and the sky sit in the corner of the top bar; in Pebble the sky stays across the window. |
| Mini month highlights | ✅ | Highlight the visible range. The mini month stays fixed; the calendar list below it scrolls. |
| Week start and time format | ✅ | Settings. Default: Monday and 24 hour time. |
| Command menu | ⬜ | `⌘K`: views, go to date, people's calendars, new event. Once something is typed, every setting too, with its value: a switch turns over, a choice lists its values, a time, key or text opens Settings at its field, and Settings' actions run, such as installing the `mycal` command. |

## Keyboard shortcuts

| Key                     | Action                      |
| ----------------------- | --------------------------- |
| `T`                     | Today                       |
| `J` or `→`              | Next                        |
| `K` or `←`              | Previous                    |
| `D`                     | Day view                    |
| `W`                     | Week view                   |
| `M`                     | Month view                  |
| `Delete` or `Backspace` | Delete the open event       |
| `Esc`                   | Close the popover or dialog |
| `⌘,`                    | Settings                    |
| `⌘\`                    | Hide or show the sidebar    |
| `⌘+`, `⌘−`, `⌘0`        | Zoom the time grid          |

Every shortcut can be changed in Settings > Keyboard shortcuts. The number keys `2` to `6` show that many days and `7` shows the week; they are fixed.

**Command menu (`⌘K`, or View > Command Menu…).** Type to find a command: the views, today, a new event, Settings and the sidebar. Calendars are shown and hidden in the sidebar, not here. Type a mail address, or a name when guest suggestions are on, to show that person's calendar. Type a date to go there: `tomorrow`, `friday`, `next friday`, `18 nov`, `nov 18 2027`, `18/11`, `2026-12-01`, `december`, `2027` or `week 47`. A date without a year means the next time it comes.

## Events

| Feature | State | Notes |
| --- | --- | --- |
| Location suggestions | 🧪 | While you type a location: places of your past events, most used first, then places and addresses from Apple Maps. Settings can turn Apple Maps off. |
| Rooms in the form | 🧪 | On a Google calendar, a Rooms field apart from Guests: type a room's name, see whether it is free at the event's time, and book it. The rooms offered are the Workspace's list when Settings asks Google for it and Google gives it, which needs a Workspace admin's right; otherwise the room calendars added in Google Calendar. Rooms of past events are not offered: they can be stale. A room taken off is no longer booked. |
| Rooms in the details | 🧪 | The rooms of a Google event show apart from the guests, each Booked, Declined or Waiting. A change to the guests leaves the rooms as they are. |
| Open in Maps | 🧪 | In an event's details, a location that is no link is itself a link to Google Maps, which needs no key. A location that only names the event's rooms, as Google writes it when rooms are booked, stays plain text. |
| Event details popover | ✅ | Title, time, calendar, location, description, badges (Declined, Free, Read-only). Web and mail links in the location and the description can be clicked; they open in the browser or the mail app. |
| Join meeting button | ✅ | For events with a video link. |
| Meeting app icon and name | ✅ | The join button shows the app's icon and name: Google Meet, Zoom, Microsoft Teams and others. |
| Open in Google Calendar | ✅ | From the popover. |
| Create an event | ✅ | Drag on the grid, then fill in the form. Remembers the last calendar used. Double-click or drag; a single click on an empty slot does nothing. |
| Right-click an event | ✅ | Edit, Duplicate, Delete, Block on…, Change calendar, Join meeting. |
| Command line | 🧪 | `mycal` lists events as a table for people and as JSON for scripts (`events`), names the next one (`next`), lists the calendars and opens an event from its link. It asks the running MyCal over a socket only the user can open, and starts it in the menu bar when it does not run. Each event comes with its calendar's name and color and a `mycal://` link. Homebrew links it; without Homebrew, Settings, General installs it in /usr/local/bin after the password. Read-only. |
| Links to an event | 🧪 | A `mycal://event?source=…&id=…&start=…` link opens MyCal on that event and its details: with the window open, with no window, and when MyCal was not running. An event that is gone: MyCal goes to its day and says so. |
| Right-click empty time | ✅ | New event… at that time, or that day in the all-day row and the month view. |
| Collapse the all-day row | ✅ | The chevron in its corner: one line per day, or every all-day event. |
| Stack copies of the same event | ⬜ | MyCal blocks, and the same invite on several calendars (matched by iCalendar UID), show as overlapping cards instead of side by side. Each card keeps its calendar's border color. |
| Event types | 🧪 | New events on a Google account's main calendar can be an event, out of office, focus time or a working location. Out of office and focus time can decline meetings, with a message; focus time can set chat to do not disturb. In the calendar, out of office and focus time have an icon before the title. |
| Edit an event | ✅ | Title, time, all day, busy or free, location, description. |
| Drag and resize | ✅ | Changes the time directly. |
| Delete an event | ✅ | Asks for confirmation. The event leaves the screen at once, and the message at the bottom has "Undo" for 5 seconds; the account gets the delete after that, when another delete starts, when the window closes, or when MyCal quits. |
| Recurring events | 🧪 | Edit, move or delete "This event" or "All events". |
| Create a recurring event | 🧪 | Repeat field in the event form: every day, week, month or year, or custom: every N days, weeks, months or years, on chosen weekdays, monthly on a day or on a weekday of the month ("the third Wednesday", "the last Friday"), ending never, on a date or after a number of times. The form shows the rule of an existing series; a changed rule, or "Does not repeat", applies to the whole series without the "This event or all events" question. A rule the form cannot show, such as one set by position in the month, shows as "Custom, set elsewhere" and is left as it is. Not yet tested with real calendars. |
| Move an event to another calendar | 🧪 | Pick another calendar in the edit form or event menu. Direct iCloud offers an event menu when the server and calendar permissions allow the move. Moves stay within one account or within the calendars on this Mac. Series, blocks, and iCloud meetings stay where they are. |
| Edit direct iCloud events offline | 🧪 | Create, edit or delete a guest-free single event. Changes survive restart. If the event changed elsewhere, MyCal keeps the newer event and shows a notice. Repeating events and meeting changes need a connection. |
| Direct iCloud invitations | 🧪 | On eligible owned calendars, invite guests to single meetings, change them, or cancel them online. Answer Yes, Maybe or No for one occurrence or the series; existing separate answers stay as they are. iCloud handles delivery. There is no silent change or reply with a note. Duplicating a meeting leaves its guests out. |
| Invite guests | ⬜ | Add and remove guests in the event form; see who accepted. Asks whether to email the guests. Google calendars only: EventKit cannot add guests. |
| Reply to invites | 🧪 | In the event popover: Yes, No or Maybe, with the current answer marked, and "No, with a note…" for a note to the organizer. Google tells the organizer. Google calendars only: macOS does not let apps answer invitations. A repeating event asks first: this event or all events. |
| Guest autocomplete | ⬜ | Suggests people from the contacts of every connected Google account, including the Workspace directory, and from macOS Contacts. |
| Event colors | ✅ | An event's own Google color overrides its calendar's color. |
| Invitation answers | ✅ | Not answered is an outline, maybe is striped, declined is struck through. The popover shows the answer. |
| Events someone else organizes | 🧪 | Read-only in MyCal, also when the organizer lets guests change the event. The popover then says that guests can change it in Google Calendar and has the link; a try to drag it says the same. Reason in DECISIONS.md. |
| Guest list | 🧪 | The event popover lists the people invited, the organizer first, with name, address and answer (Yes, No, Maybe, No answer). Rooms are left out. When the only other guest said no, the event shows a red ✕ before its title. Google and Mac calendars. |
| Add and remove guests | 🧪 | In the event form, for Google calendars: type a mail address and press Enter; Remove takes a guest off. Other guests keep their answers. When an event has guests, MyCal asks before each change whether Google should email them: on save, after a drag or resize, and on delete. A duplicate keeps the guests and asks the same question. Not yet tested with a real account. |
| Guest suggestions from Google contacts | 🧪 | Off by default. Turned on in Settings, MyCal asks each Google account for permission to read contacts, the people written to and the organization's directory, keeps names and addresses on this Mac, reads them again once a day, and suggests them while you type a guest. Needs the People API and three scopes in the user's Google project. Turning it off deletes the stored contacts. Not yet tried with a real account. |
| Guest suggestions from Contacts on this Mac | 🧪 | Off by default. Turned on in Settings, macOS asks once whether MyCal may read Contacts. MyCal then searches names and mail addresses while you type a guest, through the helper, and stores none of them. If macOS refuses, the switch stays off and links to the privacy settings. Not yet tried with the real permission prompt. |
| Free events | ✅ | Lighter fill than busy events. |
| Long timed events | ✅ | Events of a day or longer show in the all-day row with their start time. Dragging moves them by whole days. |
| Change a working location | ✅ | Click the label: Home, Office…, Other location…, or Remove for this day. Written to Google for that day. |
| Working location | ✅ | A small label with an icon at the top of each day. "Show working location" in Settings, on by default. |
| Hide declined events | ✅ | Hidden by default. "Show declined events" in Settings. |

## Blocks

| Feature | State | Notes |
| --- | --- | --- |
| Block an event on other calendars | ✅ | "Block on…" in the popover or the right-click menu opens one list of the calendars you can write to, by account. Check one or more, each as Busy or Details. A calendar that holds a block already is checked with its mode: untick it to remove the block, or pick the other mode to replace it. The button says what saving does. If one calendar fails, the others still change, and a message names the one that failed. Works across Google and Mac calendars. |
| Copies of one event are stacked | 🧪 | The same invitation on several calendars, or an event and the block MyCal made for it, is drawn once. In the day and week views the copies are cards on each other, each a step in so its calendar's color shows; in the all-day row and the month view it is one bar with a stripe per calendar. On top: an original over its blocks, then the copy you can edit, then the calendar listed first in the sidebar, which you order by dragging. A hidden calendar's copy does not count. Copies are matched by iCalendar UID and time. Not yet tried with real calendars. |
| Busy or Details | ✅ | Busy shows only the time. Details copies the title, place and notes. |
| Blocks follow changes made in MyCal | ✅ | Edits, moves and deletes update or remove the blocks. Moving the original to another calendar of the same account keeps its blocks. |
| Remove a block | ✅ | "Remove block" in the block's popover, or untick its calendar in "Block on…". |
| See where an event is blocked | ✅ | The popover lists the calendars. |
| Blocks follow changes made in other apps | 🧪 | A block carries a tag on the event itself, and MyCal checks it after each sync, on every Mac: when the original moves or changes, in any app, the block follows; when it is cancelled or the user declines it, the block is deleted. Someone who edits a block sees it put back. MyCal writes only what a fresh read shows, and never on a guess: a calendar it cannot read, or an event that is not the one the block was made from, leaves the block alone. Google and iCloud calendars only: blocks of calendars on this Mac, or of events from iCal links, follow only changes made in MyCal. See [DECISIONS.md](DECISIONS.md). |
| Many deletes at once ask first | 🧪 | When a check would delete more than 10 blocks, 3 or more that are over a quarter of them, or more than 10 in a day, MyCal asks: "Delete them" or "Keep them". Kept blocks become plain events. Deletes you make in MyCal never ask. |
| Blocks that keep failing | 🧪 | The sync line says how many blocks MyCal could not update for a while, with an amber dot. A click on it, or a refresh, tries them again at once. |
| A block that is not updated | 🧪 | A block MyCal does not update now carries an amber dot, and so does the event it is of. This happens when the block was changed so that MyCal leaves it alone, such as by a guest added to it, or when MyCal tried several times and could not update it. The details of the block and of the event say which. A block that was changed that way is deleted as any event, with "Delete"; "Remove block" is not offered for it. |
| Blocks made before the tags | 🧪 | Each block in `blocks.json` gets its tag once and follows from then on. One whose event could not be identified stays as it was: a block that does not follow. |
| Automatic sync rules | ⬜ | Mirror one calendar into another, in one or both directions. |
| Sync server | ⬜ | Only if needed: keeps blocks in sync while every Mac is off. See [DECISIONS.md](DECISIONS.md). |

## Notifications

| Feature | State | Notes |
| --- | --- | --- |
| Event reminders | 🧪 | For Google calendars, from each event's own alert times or the calendar's defaults. Also for calendars on this Mac, from their alarms. Each alert has a timer for its exact time. The event is read again shortly before; one that moved, was deleted or was declined stays quiet. Can be turned off in Settings. |
| Join from the notification | 🧪 | Join button for meeting links. Clicking the notification opens MyCal on the event's day and hour, with its details next to it. |
| Notification before a call | 🧪 | An event with a meeting link notifies one minute before its start, with the Join button, also when it has no alert of its own. Not twice when the event already alerts at that minute. Always on while notifications are on. |
| Check that notifications show | ✅ | Settings > Notifications > "Send a test" shows one now; "macOS settings" opens where macOS allows or blocks them. MyCal cannot tell whether macOS showed a notification. |
| Notifications per calendar | 🧪 | Right-click a calendar in the sidebar and choose "Turn notifications off". Use it where macOS Calendar already alerts for the same calendar. |
| No alerts for blocks and mirrors | 🧪 | Blocks, working locations, declined events and events not sent yet never alert. Mirrors are not built yet. |

## Speed and background

| Feature | State | Notes |
| --- | --- | --- |
| Local event database | 🧪 | Google events from 3 months back to 12 months ahead are kept on this Mac, with the calendar lists, and filled again every 6 hours. Moving through the calendar draws from them at once, also without a connection and after a restart; a change made elsewhere shows up within about a minute for the days in view. Not yet for calendars on this Mac. |
| Connection status | 🧪 | A line at the bottom of the sidebar: Connected and when MyCal last updated, or Offline or Cannot sync and from when the events on screen are. A click tries again; MyCal also tries when the Mac is back online. |
| Changes without waiting | 🧪 | Creating, moving, editing and deleting an event on a Google calendar shows at once, a little washed out until Google has it. Without a connection the change waits, also across a restart, and is sent when the connection is back. If Google refuses it, MyCal undoes it and says why. |
| Changes in macOS Calendar show at once | 🧪 | An event or a calendar added, changed or removed in Calendar, or by a sync of one of its accounts, shows without a reload. |
| Background sync | 🧪 | Every minute and at wake, MyCal asks each Google calendar what changed (sync tokens) and stores it, also while it has no window. |
| Only what changed is drawn again | ✅ | When events change, MyCal changes those on screen and leaves the others as they are, so nothing flickers and an event does not vanish from under the pointer. |
| Instant edits | ⬜ | Changes show at once and are written in the background; retried offline. |
| Runs in the menu bar | 🧪 | MyCal has a menu bar icon with Open and "Quit MyCal Completely", which the app menu and the Dock icon's menu have too; it ends MyCal. Closing the window keeps it running there, and `⌘Q` ("Close to Menu Bar") also takes it out of the Dock, so waiting changes are sent and the stored events stay fresh. Settings has "Open at login, in the menu bar", off by default. |
| Next event in the menu bar | 🧪 | By the menu bar icon: the next event of today and when it starts, such as "Standup in 12 min"; nothing when no event is left today. The icon's menu lists today's events that have not ended, and with "Days in the menu" in Settings, General the next days' too, up to 7 days, each day under a heading; a day with no events is left out. Picking one opens it. Declined events and working locations are left out. All-day events are in the menu when Settings, General says so (off by default). A calendar hidden in the sidebar, or with "Hide from menu bar" in its menu there, is left out. |

## Sidebar

| Feature | State | Notes |
| --- | --- | --- |
| Sidebar position | ✅ | Right or left. Default: right. |
| Hide the sidebar | ✅ | A button in the top bar, `⌘\` or View > Toggle Sidebar. While hidden, it slides in when the pointer reaches the window's edge (can be turned off). |

## Settings

| Feature | State | Notes |
| --- | --- | --- |
| Settings window | ✅ | `⌘,`. Controls every setting in this file: views, time zones, week start, time format, sidebar and so on. |

## App and platform

| Feature | State | Notes |
| --- | --- | --- |
| macOS app for Apple Silicon | ✅ | `pnpm dist` builds a DMG. Ad hoc signed, so the first open needs right-click, Open. |
| Safe links | ✅ | Only http, https and mailto links open, in the default browser. |
| Debug info for problem reports | 🧪 | Help > Copy Debug Info: version, counts of accounts and calendars, sync state and the last 50 problems, with no events, calendar names or addresses. The problems are kept in `problems.log`, so they survive a restart. Help > Report a Problem… opens a new GitHub issue. |
| App icon and logo | 🧪 | The sunrise mark: the packaged app's icon, which follows the macOS icon style (light, dark, clear, tinted) on macOS 26 and later, a Dock icon that follows light and dark while MyCal runs, and the mark with the name at the top of the sidebar. The accent color (today, the current time line) is the mark's red. |
| Signed-out accounts | 🧪 | When Google no longer accepts MyCal's sign-in for an account (access removed, password changed), a line above the calendar says so and has a "Sign in again" button. Until then MyCal shows the events it holds and keeps your changes. Not yet seen with a real account. |
| Web version | ⬜ | Not planned. See [DECISIONS.md](DECISIONS.md). |
