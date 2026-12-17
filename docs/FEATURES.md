# Features

What MyCal does today, and what is planned. See the [user guide](USAGE.md), [keyboard shortcuts](USAGE.md#keyboard-shortcuts), [CLI reference](CLI.md) and [open issues](https://github.com/ahmedelgabri/MyCal/issues).

State: ✅ works · 🧪 works, but not yet tried with real accounts · ⬜ planned. [REAL-ACCOUNT-CHECKS.md](REAL-ACCOUNT-CHECKS.md) lists what to try for each 🧪 row. [DECISIONS.md](DECISIONS.md) has the reasons for the choices.

## Accounts and calendars

| Feature | State | Notes |
| --- | --- | --- |
| Account flow | 🧪 | One dialog adds calendars step by step: at the first start, and later from "Add an account" in the sidebar. The ways are Google, iCloud and a link. Closing it at any step keeps what was done. |
| Google accounts | ✅ | Sign in through the browser, with one account or several. Each account is in the sidebar with every calendar it has: owned, shared and subscribed. |
| Direct iCloud calendars | 🧪 | Add an Apple Account with an app-specific password, which MyCal checks before it saves it. Each calendar's permissions control what MyCal can do. |
| [Calendars from a link](USAGE.md#calendar-link-setup) | 🧪 | Experimental and read-only. Paste an iCal subscription link (https or webcal). MyCal fetches it every 15 minutes (Settings: 1, 5, 10, 15 or 30), keeps the last copy for use without a connection, and marks the calendar when the link fails. |
| Calendars on this Mac | ✅ | Every calendar in macOS Calendar. Going away on 1 January 2027: "Add an account" no longer offers them, and a user who shows them gets a notice once a day. "Connect calendars on this Mac" in the sidebar still asks macOS for access when MyCal has none. |
| Other people's calendars | 🧪 | Type a person's mail address under the mini calendar or in the command menu to see their Google calendar next to yours: their events when it is shared with you, otherwise only when they are busy. With guest suggestions on, a name works too. Needs a Google account. |
| Import an `.ics` file | 🧪 | Copies the events of a file into one calendar, once. Start it from the `+` on an account, File > Import…, the command menu, a file dropped on the window, or "Open With" in Finder. Guests are not copied, nothing is sent, and events the calendar has already are skipped. |
| Show, hide and fold | ✅ | Click a calendar in the sidebar to show or hide it. A button on an account's heading folds its list. Both are remembered. |
| Order the sidebar | ✅ | Drag an account or a group, or a calendar inside it. Lists of calendars elsewhere, and stacks of copies, follow this order. |
| Right-click a calendar | ✅ | Show only this calendar, Hide, Rename… (a calendar from a link), Change color…, Turn notifications off, Hide from menu bar, Make default for new events. A color is written back to Google or macOS; for direct iCloud it stays in MyCal. |
| Remove an account | ✅ | Asks first, and removes the account from this Mac only. When blocks were made from its events, MyCal also asks whether to delete them; "Keep them" is the default. |
| Signed-out accounts | 🧪 | When Google no longer accepts MyCal's sign-in for an account, a line above the calendar says so, with "Sign in again". Until then MyCal shows the events it holds and keeps your changes. |

## Views and navigation

| Feature | State | Notes |
| --- | --- | --- |
| Day, week and month views | ✅ | One list in the top bar picks the view; the last view is remembered. In the month view a timed event is a line with a dot, its time and its title; only all-day events are bars. |
| Days view | ✅ | `2` to `6` show that many days and `7` shows the week; the top bar and Settings have the count too. |
| Year view | ✅ | Twelve small months. Under each day's number there is one dot per calendar color that has something on the day, three at most. Click a day's number to open that day. |
| Today, previous, next | ✅ | Buttons in the top bar, with a line at the current time. |
| Panning | ✅ | Pan the day and week views with the trackpad, in any direction and without end; a pan stops where it stops, with no snap to a day; the arrows, Today and a jump to a date put a day at the left edge. Month view scrolls without end. Year view shows January through December. Use the arrows to change years. |
| Mini month | ✅ | Click a day to go to it. It highlights the days in view. |
| Command menu | 🧪 | `⌘K` or View > Command Menu…: the views, a new event, Refresh, people's calendars, and every setting with its value. Type a date to go there, such as `tomorrow`, `next friday`, `18 nov`, `2026-12-01` or `week 47`. |
| Time zones | ✅ | Up to 4 time zone columns, with this Mac's, managed in the grid's corner: add by city, region or GMT offset, drag to reorder, click to rename or remove. |
| Time grid settings | ✅ | Taller or shorter hours (zoom), hide weekends, week numbers (on), shading outside working hours (on), the first day of the week (Monday) and the time format (24 hour). |
| Overlapping events | ✅ | An event that starts below the title of another is drawn over it, a step in from the left. Events that start closer together share the width. |
| Sidebar | ✅ | Left or right; right by default. A button in the top bar, `⌘\` or View > Toggle Sidebar hides it; while hidden, it shows when the pointer reaches the window's edge (Settings can turn that off). |
| Window | ✅ | Opens maximized; the last normal size and position are remembered. Under 720 points wide the sidebar hides by itself, the title is shorter, and only this Mac's time zone shows. |

## Events

| Feature | State | Notes |
| --- | --- | --- |
| Create an event | ✅ | Drag across empty time, double-click it, or right-click it and choose "New event…"; then fill in the form. MyCal remembers the last calendar used. |
| Edit an event | ✅ | Title, time, all day, busy or free, location and description in the form. Drag to move; drag the lower edge to resize. |
| Delete an event | ✅ | Asks first. The event leaves the screen at once, and "Undo" shows for 5 seconds. |
| Right-click an event | ✅ | Join, Edit…, Duplicate, Change calendar, Block on… or Remove block, the answers under "Going?", and Delete. |
| Event details | ✅ | Title, time, calendar, location, description, guests and badges (Declined, Free, Read-only), with "Open in Google Calendar". Only http, https and mailto links open, in the browser or the mail app. A location that is no link opens in Google Maps. |
| Join a meeting | ✅ | A button for events with a video link, with the app's icon and name: Google Meet, Zoom, Microsoft Teams and others. Under it, the meeting's code or ID and its passcode, for typing into a meeting room; a click copies each. |
| Recurring events | 🧪 | Repeat in the form: every day, week, month or year, or a custom rule. Edit, move or delete "This event" or "All events". A rule the form cannot show is left as it is. |
| Move to another calendar | 🧪 | In the form or the event's menu, within one account or within the calendars on this Mac. Series, blocks and iCloud meetings stay where they are. |
| Event types | ✅ | On a Google account's main calendar: an event, out of office, focus time or a working location. Out of office and focus time can decline meetings, with a message. |
| Working location | ✅ | A label at the top of each day. Click it to change it: Home, Office…, Other location…, or Remove for this day. "Show working location" in Settings hides the labels. |
| How events look | ✅ | An event's own Google color wins over its calendar's color. Free events have a lighter fill and past events are paler. Not answered is an outline, maybe is striped, declined is struck through. Declined events are hidden unless "Show declined events" in Settings is on. |
| All-day row | ✅ | Events of a day or longer show here, with their start time when they have one. The chevron in the corner folds the row to one line. |
| Copies of one event are stacked | 🧪 | The same invitation on several calendars, or an event and its block, is drawn once: as cards on each other in the day and week views, and as one bar with a stripe per calendar elsewhere. The calendar listed first in the sidebar is on top. |
| Location suggestions | 🧪 | While you type a location: places of your past events, then places from Apple Maps. Settings can turn Apple Maps off. |

## Guests, invitations and rooms

| Feature | State | Notes |
| --- | --- | --- |
| Google Meet | 🧪 | New events on Google calendars that support Meet request a link on save. Adding a guest turns it on by default. Change the default in Settings → Events or override it for one event, with or without guests. |
| Guest list | ✅ | The details list the people invited, the organizer first, with name, address and answer. When the only other guest said no, the event shows a red ✕ before its title. |
| Add and remove guests | 🧪 | In the form, on Google calendars and for single meetings on direct iCloud calendars that permit it. MyCal asks before each change: Google can email the guests or not; iCloud decides itself. Calendars on this Mac cannot invite. |
| Answer an invitation | 🧪 | Yes, No or Maybe in the details or the right-click menu, on Google and direct iCloud calendars. "No, with a note…" is for Google only. A repeating event asks first: this event or all events. |
| Events someone else organizes | 🧪 | Read-only in MyCal, also when the organizer lets guests change the event; the details then link to Google Calendar. |
| Guest suggestions from Google contacts | 🧪 | Off by default. MyCal asks each Google account for permission to read contacts and the directory, keeps names and addresses on this Mac, and suggests them while you type a guest. Turning it off deletes them. See [Google setup](GOOGLE.md#optional-guest-suggestions). |
| Guest suggestions from Contacts on this Mac | 🧪 | macOS asks during onboarding. With access, MyCal searches Contacts while you type a guest and stores nothing. |
| Rooms | 🧪 | On a Google calendar, type a room's name in Location, see whether it is free, and choose Book to request it. The details show each room as Booked, Declined or Waiting. The rooms offered are the ones you added in Google Calendar, or the Workspace's list when Settings asks for it and Google gives it. |

## Blocks

| Feature | State | Notes |
| --- | --- | --- |
| Block an event on other calendars | ✅ | "Block on…" in the details or the right-click menu lists the calendars you can write to. Check one or more, each as Busy (only the time) or Details (title, place and notes). A calendar that has a block already is checked: untick it to remove the block, or pick the other mode. |
| Remove a block | ✅ | "Remove block" on the block, or untick its calendar in "Block on…". The event's details say where it is blocked. |
| Blocks follow changes made in MyCal | ✅ | Edits, moves and deletes change or remove the blocks. Moving the event to another calendar of the same account keeps its blocks when the account accepts the change. |
| Blocks follow changes made in other apps | 🧪 | On Google and iCloud calendars MyCal checks each block after each sync, on every Mac: when the event moves or changes, the block follows; when it is cancelled or you decline it, the block is deleted. An edit to a block is put back. Blocks that involve a calendar on this Mac or an event from a link follow only changes made in MyCal. |
| Many deletes at once ask first | 🧪 | When a check would delete more than 10 blocks, 3 or more that are over a quarter of them, or more than 10 in a day, MyCal asks: "Delete them" or "Keep them". Kept blocks become plain events. If you close the question, MyCal asks again at the next start. |
| A block that is not updated | 🧪 | An amber dot marks the block and its event, and the details say why: the block was changed so that MyCal leaves it alone, such as by a guest added to it, or MyCal tried several times and could not update it. The sync line counts the blocks it could not update; a click tries again. |
| Blocks made by older versions | 🧪 | Each one is set up once to follow its event. One whose event MyCal cannot identify stays a block that does not follow. |

## Notifications

| Feature | State | Notes |
| --- | --- | --- |
| Event reminders | 🧪 | At each event's own alert times, or the calendar's defaults. MyCal reads the event again shortly before; one that moved, was deleted or was declined stays quiet. Settings turns them off. |
| Before a call | 🧪 | An event with a meeting link notifies one minute before its start, also when it has no alert. |
| Join and open | 🧪 | A notification has a Join button for a meeting link. A click on it opens MyCal on the event. |
| Per calendar | 🧪 | "Turn notifications off" in a calendar's right-click menu. Use it where macOS Calendar alerts for the same calendar. |
| Quiet events | ✅ | Blocks, working locations, declined events and events not sent yet never alert. |
| Check that notifications show | ✅ | Settings, Notifications: "Send a test" shows one now, and "Open macOS settings" opens where macOS allows or blocks them. |

## Sync and working offline

| Feature | State | Notes |
| --- | --- | --- |
| Events kept on this Mac | 🧪 | MyCal keeps the events of Google and direct iCloud calendars, so the calendar draws at once, also without a connection and after a restart. |
| Background sync | 🧪 | MyCal asks Google about once a minute and iCloud about every five minutes, also with no window. It asks iCloud once a minute while the window has the focus, and all accounts when the window gets the focus. |
| Refresh | ✅ | `⌘R`, View > Refresh, the command menu or a click on the sync line asks every account, link and calendar on this Mac now. |
| Sync line | ✅ | At the bottom of the sidebar: when MyCal last updated, or that it is offline or cannot sync and from when the events are. |
| Changes without waiting | 🧪 | A change to an event shows at once, a little washed out until the account has it. Without a connection it waits, also across a restart. If the account refuses it, MyCal undoes it and says why. |
| Direct iCloud, offline | 🧪 | Only single events without guests can change offline. If the event changed elsewhere in that time, MyCal keeps the newer one and says so. |
| Changes in macOS Calendar | 🧪 | An event or a calendar added, changed or removed in Calendar shows at once. |

## The menu bar

| Feature | State | Notes |
| --- | --- | --- |
| Runs in the menu bar | 🧪 | Closing the window keeps MyCal running, and `⌘Q` ("Close to Menu Bar") also takes it out of the Dock. "Quit MyCal Completely", in the app menu, the menu bar icon and the Dock icon, ends it. |
| Events in the menu bar | 🧪 | By the icon: the next event of today and when it starts, such as "Standup in 12 min". In the icon's menu: today's events that have not ended; picking one opens it. Settings, General adds the next days, up to 7 in all, and all-day events. A calendar that is hidden, or has "Hide from menu bar", is left out. |
| Open at login | 🧪 | Off by default. MyCal starts in the menu bar, without a window. |

## Command line and links

| Feature | State | Notes |
| --- | --- | --- |
| `mycal` command | 🧪 | Prints events, the next event and the calendars, as tables or as JSON, and opens an event from its link. It only reads. It starts MyCal in the menu bar when MyCal does not run. Homebrew installs it; so does Settings, General. |
| A guide for an AI agent | ✅ | `mycal skill show` prints a skill in Markdown: how to use the command, how to set up the Google project, and how to sign in to iCloud. It needs no running MyCal. The first step of "Add an account" copies the same guide as a prompt, for an agent that then guides the setup. |
| Links to an event | 🧪 | A `mycal://event?…` link opens MyCal on that event, also when MyCal was not running. For an event that is gone, MyCal goes to its day and says so. |

## Appearance

| Feature | State | Notes |
| --- | --- | --- |
| Themes | ✅ | Classic (default), Daylight, Pebble or Dial: colors, corners, the typeface and how things move. Each has a light and a dark side: System (default), Light or Dark. |
| An icon per theme | ✅ | The Dock shows the theme's icon while MyCal runs; Settings can pin one theme's icon. When MyCal is closed, macOS shows the Classic icon. The logo in the window is the same drawing in the theme's colors. |
| Sky behind the logo | ✅ | On by default: dawn, a sun that crosses, dusk, and a moon with stars, by the time of day. Sunrise is at 6:00 and sunset at 19:30. |
| Real sunrise and sunset | 🧪 | Off by default. The sky follows the sun where the Mac is; macOS asks for the location once. MyCal keeps the place to about 11 km, on this Mac only, and forgets it when the switch goes off. |
| Animations | ✅ | On by default. Choose Natural or Snappy, or turn animations off in Settings → Appearance. |

## App and platform

| Feature | State | Notes |
| --- | --- | --- |
| macOS app for Apple Silicon | ✅ | macOS 14 or later. Releases are signed and notarized. |
| Settings | ✅ | `⌘,`. One section at a time: General, Calendar, Events, Appearance, Layout, Notifications, Accounts, Shortcuts, About. |
| Shortcuts | ✅ | Each shortcut can be changed in Settings, Shortcuts; the number keys are fixed. See [keyboard shortcuts](USAGE.md#keyboard-shortcuts). |
| Told about new versions | 🧪 | Once a day MyCal looks for a newer release. A line above the calendar then links to it, with the upgrade command for an install made with Homebrew. "Later" hides it until the next release; Settings turns the check off. MyCal installs nothing itself. |
| Debug info for problem reports | 🧪 | Help > Copy Debug Info: version, counts of accounts and calendars, sync state and the last 50 problems, with no events, calendar names or addresses. Help > Report a Problem… opens a new GitHub issue. |

## Planned

| Feature     | State | Notes                                                        |
| ----------- | ----- | ------------------------------------------------------------ |
| Sync server | ⬜    | Only if needed: keeps blocks in sync while every Mac is off. |

A web version, a primary account that manages the others, and automatic sync rules are not planned: blocks are made by hand for each event, and each Mac signs in to its own accounts.
