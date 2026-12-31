# Using MyCal

## Before you start

Choose one calendar source when you first open MyCal. You can add more later with **Add an account** in the sidebar.

| Calendar source | What you need | Setup |
| --- | --- | --- |
| Google | A Google Cloud project with the Calendar, People and Admin SDK APIs enabled, a desktop client ID and its secret | [Google setup](GOOGLE.md) |
| iCloud | An Apple Account with two-factor authentication and an app-specific password for MyCal | [iCloud setup](ICLOUD.md) |
| Calendar link **(experimental)** | An iCal subscription link (`https://` or `webcal://`) for read-only access | [Calendar link setup](#calendar-link-setup) |

For guided setup, choose **Copy a prompt for it** on the account selection screen or give your AI agent the output of [`mycal skill show`](CLI.md). The agent asks which calendars to connect. Enter credentials only in MyCal.

## Upgrading to MyCal 2

If you used **Calendars on this Mac**, those calendars no longer appear in MyCal. The update does not move or delete events. You can still open them in Apple Calendar.

1. Check the sidebar. If you already connected an account directly, keep using it. Otherwise choose **Add an account** and connect [Google](GOOGLE.md) or [iCloud](ICLOUD.md).
2. For a calendar from another service, use a [read-only subscription link](#calendar-link-setup) if the owner provides one. MyCal cannot connect to Exchange or calendars stored only on your Mac. To copy events once, [import an `.ics` file](#events) into a writable account.
3. Review [blocks](#blocks) that involved a Mac calendar. They stay on the destination calendar as ordinary events and no longer follow the original. Check for an existing copy before you create a new block.

If you use the [CLI](CLI.md), run `mycal calendars` again. A directly connected calendar has a different ID.

## What MyCal adds to your calendars

- **[Block time across calendars](#blocks).** Open a personal iCloud appointment and choose **Block on…** to reserve that time on your Google work calendar. Choose **Busy** to keep the appointment details private. If the appointment moves, MyCal updates the block.
- **See one meeting instead of several copies.** MyCal stacks the same invitation from multiple calendars, or an event and its block. [Reorder calendars in the sidebar](#calendars-and-getting-around) to choose which copy appears on top.
- **[Use the command line](CLI.md).** Run `mycal next` to see what’s next today, or `mycal events --from tomorrow --json` to use tomorrow’s events in a script. The CLI cannot change your calendars.
- **[Open an event from another app](CLI.md#scripts).** Save the `mycal://` link from an event’s JSON in a note or task. Click it to return to the event, even if MyCal is closed.

[Events](#events) · [Navigation](#calendars-and-getting-around) · [Menu bar](#the-menu-bar) · [Keyboard shortcuts](#keyboard-shortcuts)

## Events

| To | Do this |
| --- | --- |
| Create | Drag across empty time or double-click it. **Repeat** in the form makes a series. |
| Change | Drag to move, drag the lower edge to resize, or click the event and choose Edit. A recurring event asks "This event" or "All events". |
| Delete | Click the event and choose Delete, or press Delete while its details are open. "Undo" shows for 5 seconds. |
| Answer an invitation | Click the event and choose Yes, No or Maybe (Google and iCloud calendars). |
| Make an event all day | Turn on **All day** and pick a date. For several days, set the start and end dates first. Changing the single date then moves the whole event. |
| Add Google Meet | On a new Google event, turn **Google Meet** on or off before saving. It turns on automatically with the first guest unless you switch it off under **Settings → Events**. You can also turn it on without guests. Google creates the link when the event is saved. |
| Invite people | For Google events and single iCloud meetings, type an address in **Add a guest** or search by name if you gave MyCal access to Google or Mac contacts. Press Tab or Enter to add the selected guest. Space or comma adds a typed address. You can paste addresses separated by commas or spaces. When the input is empty, Backspace removes the last guest and Tab moves to the next field. MyCal asks first because Google or iCloud can email guests. |
| Book a room | On a Google calendar, type a room name in **Location**. Choose **Book** next to the room to request it. Selecting a place only sets the location. |
| Import an `.ics` file | File > Import…, drop the file on the window, or open it with MyCal from Finder. MyCal shows what is in the file and asks for the calendar. It copies the events once and sends nothing to guests. |
| Open an event from another app | A `mycal://event?source=<calendar>&id=<event>&start=<start>` link opens MyCal on that event, from another app or with `open '<link>'` in Terminal. |

## Blocks

A block reserves the same time on another calendar. Click an event, choose **Block on…** and select the calendars. Check the preview for each one before you save.

- **Busy** copies the time and uses “Busy” as the title.
- **Details** also shares the event title, location and notes.

MyCal updates blocks while it is running. If you quit the app completely, changes wait until the next sync.

- **A block follows its Google or iCloud event.** When the event moves or changes, in any app, the block changes too. When the event is cancelled, or you decline it, MyCal deletes the block.
- **Edit the original event, not the block.** MyCal replaces direct edits to a block the next time it syncs.
- **MyCal asks before deleting many blocks at once.** Choose **Keep them** to turn the blocks into ordinary events.
- **An amber dot** marks a block that MyCal does not update, and its event. The details say why: for example, someone added a guest to the block, or MyCal could not write it. The line at the bottom of the sidebar says how many blocks MyCal could not update; click it to try again.
- **When you remove an account,** MyCal asks whether to delete the blocks made from its events. "Keep them" is the default.
- **Calendar links:** blocks from [subscribed calendars](#calendar-link-setup) do not follow changes to the original event.

## Calendars and getting around

| To | Do this |
| --- | --- |
| Show or hide one | Click it in the sidebar. A right-click has more: show only this one, color, notifications, the menu bar. |
| Order them | Drag an account, or a calendar inside its account. Of the copies of one event, the calendar listed first is on top. |
| See another person's calendar | Type their mail address in the field under the mini calendar (needs a Google account). Without sharing you see only when they are busy. |
| Move through time | Pan the day and week views with the trackpad; scroll the month and year views. |
| Go to a date or find a command | `⌘K`, then type, for example "next friday". |
| Get the newest changes | MyCal asks the accounts by itself, also each time its window gets the focus. `⌘R` asks all of them now. Without a connection, MyCal shows the events it holds and sends your changes when the connection is back. |
| Mute one calendar | Hover over it in the sidebar and click the bell beside the color circle. Click the crossed-out bell to turn notifications back on. |
| Get notified | At each event's alert times, and one minute before an event with a meeting link, with a Join button. "Send a test" in Settings, Notifications checks that macOS shows them. |
| See declined invitations | They are hidden. "Show declined events" in Settings, Events shows them. |
| Change the look | **Settings → Appearance** lets you choose a theme (Classic, Daylight, Pebble or Dial), light or dark mode, the Dock icon, sky and animations. |
| Change the layout | Use **Settings → Layout** to put the sidebar on either side, choose Calendars or Agenda, and show or hide **Up next**. It appears 30 minutes before the next timed event today. |
| Report a problem | Help > Copy Debug Info, then Help > Report a Problem…. The info holds no events, calendar names or addresses. |

### Calendar link setup

**Experimental and read-only.** Check event times and recurring events against the original calendar. To edit events or reply to invitations, connect Google or iCloud directly.

1. Choose **A calendar from a link** when you [add an account](#before-you-start).
2. Paste the iCal subscription link and click **Check the link**. Keep the link private. Anyone with it can read the calendar.
3. Review the calendar name and click **Add calendar**.

MyCal checks for changes every 15 minutes by default. Change the interval in **Settings → Events → Calendars from links**. If a refresh fails, MyCal keeps the last copy. [Blocks](#blocks) made from these events do not follow changes to the original calendar.

## The menu bar

- **`⌘Q` and closing the window do not quit MyCal.** It stays in the menu bar and keeps syncing; `⌘Q` takes it out of the Dock too. "Quit MyCal Completely", in the app menu, the menu bar icon or the Dock icon, ends it.
- **The next event of today** shows by the menu bar icon, with the time until it starts. The icon's menu lists today's events that have not ended; pick one to open it. To leave a calendar out, right-click it in the sidebar and choose "Hide from menu bar".
- **In Settings, General:** "Days in the menu" adds up to 6 more days, "All-day events" adds those, and "Open at login" starts MyCal in the menu bar, without a window.

## Updates

MyCal checks for updates at launch and once a day. It shows a banner when it has downloaded and verified a newer version.

- **Restart to Update** installs the update and reopens MyCal. If you dismiss the banner, you can still restart from the menu bar.
- **Quit MyCal Completely** installs the update without reopening. Closing the window or pressing `⌘Q` does not install it.
- To check only when you choose, turn off **Settings → General → Check for updates automatically**. This does not cancel an update that is already ready.
- Choose **MyCal → Check for Updates…** or **Settings → About → Check now** to check for and download a newer version even when automatic checks are off.

## Keyboard shortcuts

| Key                     | Action                                       |
| ----------------------- | -------------------------------------------- |
| `T`                     | Go to today                                  |
| `J` or `→`              | Next period                                  |
| `K` or `←`              | Previous period                              |
| `D` / `W` / `M` / `Y`   | Day, week, month or year view                |
| `2` to `6`, `7`         | Show that many days; `7` is the week         |
| `Delete` or `Backspace` | Delete the open event                        |
| `⌘K`                    | Command menu: go to a date or find a command |
| `⌘,`                    | Settings                                     |
| `⌘\`                    | Hide or show the sidebar                     |
| `⌘R`                    | Refresh: ask all accounts for changes now    |
| `⌘+` / `⌘−` / `⌘0`      | Zoom the time grid                           |

You can change each of these in Settings, Shortcuts, but not the number keys, the arrows and `Backspace`.

## Known limits

- **iCloud:** a meeting needs a connection and a calendar that permits it. MyCal can answer a recurring invitation, but it cannot change a recurring meeting that you organize; use Apple Calendar. It cannot change a meeting silently or send an answer with a note. Offline, MyCal queues only changes to single events without guests.
- **Blocks of a series:** after a change to "All events" in MyCal, only the block of the occurrence you edited follows at once. On Google and iCloud calendars the other blocks follow at the next sync.
- **Moving an event to another calendar** works within one Google account or between calendars of one iCloud account that permit it. Recurring events, blocks and iCloud meetings cannot move.
