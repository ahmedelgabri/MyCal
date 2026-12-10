<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/mark-dark.svg">
    <img src="docs/brand/mark-light.svg" alt="" width="40" height="40" align="top">
  </picture>
  MyCal
</h1>

A personal macOS calendar for Google accounts, direct iCloud calendars and calendars set up on the Mac. Its goal is to block time across calendars, with or without showing details. The UI is inspired by Notion Calendar.

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/icon-classic-dark.svg">
    <img src="docs/brand/icon-classic-light.svg" alt="Classic" width="64" height="64">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/icon-daylight-dark.svg">
    <img src="docs/brand/icon-daylight-light.svg" alt="Daylight" width="64" height="64">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/icon-pebble-dark.svg">
    <img src="docs/brand/icon-pebble-light.svg" alt="Pebble" width="64" height="64">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/icon-dial-dark.svg">
    <img src="docs/brand/icon-dial-light.svg" alt="Dial" width="64" height="64">
  </picture>
</p>

Four themes, each with its own icon: Classic, Daylight, Pebble and Dial. Apple Silicon only, macOS 14 or later.

> [!NOTE]
> MyCal is built by AI coding agents. I decide what it does and how it should work; agents write most of the code, tests and docs.

- [Install](#install)
- [Google project](#google-project)
- [Using MyCal](#using-mycal)
- [Calendars on this Mac](#calendars-on-this-mac)
- [Security and privacy](#security-and-privacy)
- [Known limits](#known-limits)
- [A personal project](#a-personal-project)
- [More](#more)

## Install

> [!IMPORTANT]
> MyCal is early software, and it gets full read and write access to the calendars you connect. Read [Security and privacy](#security-and-privacy) before you install it.

### Download

1. Get the newest `MyCal-<version>-arm64.dmg` from [Releases](https://github.com/ahmedelgabri/MyCal/releases).
2. Open it and drag MyCal to Applications.
3. Open MyCal. It is signed and notarized by Apple, so macOS only asks whether to open an app from the internet.

### Or with Homebrew

```bash
HOMEBREW_GITHUB_API_TOKEN="$(gh auth token)" brew install --cask ahmedelgabri/tap/mycal
```

While this repository is private, Homebrew needs a GitHub token that can read it. The command takes yours from the [GitHub CLI](https://cli.github.com) (`gh auth login` first). Without it, use the download.

### First start

MyCal asks where your calendars are. Pick one to start with; you can add the others later.

| Choice | What happens |
| --- | --- |
| Google | MyCal asks for a client ID and secret from a Google project of your own. [Google project](#google-project) has the steps; it takes about 10 minutes, once. |
| iCloud | Connect directly with an Apple Account and an app-specific password named MyCal, made in your [Apple Account](https://account.apple.com/account/manage) ([how](https://support.apple.com/en-us/102654)). |
| A calendar from a link | Paste a calendar's private iCal link. It is read-only. |
| Calendars on this Mac | Going away on 1 January 2027; see [Calendars on this Mac](#calendars-on-this-mac). |

macOS also asks once for your login password, so that MyCal can keep its encryption key in the Keychain. Choose **Always Allow**; an update does not ask again. A Mac with device management can block the app or its access to calendars.

**Updates.** MyCal does not update itself. Once a day, and at each start, it looks for a newer release and shows a line with a link when there is one. "Tell me about new versions" in Settings, General turns that off. To update, download the new DMG, or run the Homebrew command above with `upgrade` in place of `install`.

## Google project

MyCal signs in to Google through a Google Cloud project that you own. A downloaded build has none built in, so each person creates one. It is free.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Enable the **Google Calendar API** for the project.
3. Under **Google Auth Platform**, set **Audience** to **External**, then click **Publish app** to move it to production. In testing mode, sign-ins expire after 7 days. Google did not review your project, so it shows an "unverified app" warning once per account; that is expected for a personal project.
4. Under **Data Access**, add the scopes `openid`, `email` and `https://www.googleapis.com/auth/calendar`.
5. Under **Clients**, create an OAuth client of type **Desktop app**.
6. Copy its client ID and client secret into MyCal: in the dialog it shows when you add your first Google account, or later in Settings, Accounts, **Google project**.

The client ID and secret identify **your** project to Google. MyCal stores them on your Mac only, encrypted. Do not share them: to let someone else use your project, make a client for that person ([docs/SHARING.md](docs/SHARING.md)). Google does not treat the secret of a desktop client as confidential, so the encryption protects it from casual reading, not from a determined attacker on your Mac.

**Optional, for guest suggestions.** To have MyCal suggest guests while you type, also enable the **People API** for the project and add the scopes `contacts.readonly`, `contacts.other.readonly` and `directory.readonly` under **Data Access**. Then turn on "Suggest guests from Google contacts" in Settings, Events; your browser opens once for each account. When you turn it off, MyCal deletes the contacts it read.

**Optional, for your Workspace's rooms.** Without this, the Rooms field offers the room calendars you added in Google Calendar. To have it offer the Workspace's whole list of rooms, also enable the **Admin SDK API** for the project and add the scope `admin.directory.resource.calendar.readonly` under **Data Access**. Then turn on "Rooms from your Workspace's list" in Settings, Events; your browser opens once for each Google account. Google gives the list only to a Workspace admin, or to someone an admin let see it.

## Using MyCal

### Events

| To | Do this |
| --- | --- |
| Create | Drag across empty time or double-click it. **Repeat** in the form makes a series. |
| Change | Drag to move, drag the lower edge to resize, or click the event and choose Edit. A recurring event asks "This event" or "All events". |
| Delete | Click the event and choose Delete, or press Delete while its details are open. "Undo" shows for 5 seconds. |
| Answer an invitation | Click the event and choose Yes, No or Maybe (Google and direct iCloud calendars). |
| Invite people | In the form, type a mail address under Guests and press Enter (Google calendars, and single meetings on direct iCloud calendars). MyCal asks first, because Google or iCloud can email the guests. |
| Import an `.ics` file | File > Import…, drop the file on the window, or open it with MyCal from Finder. MyCal shows what is in the file and asks for the calendar. It copies the events once and sends nothing to guests. |
| Open an event from another app | A `mycal://event?source=<calendar>&id=<event>&start=<start>` link opens MyCal on that event, from another app or with `open '<link>'` in Terminal. |

### Blocks

A block is a copy of an event on another calendar, so that people who see that calendar know you are busy. Click an event, choose "Block on…", and check one or more calendars, each as Busy (only the time) or Details (the title, place and notes too).

- **A block follows its event.** When the event moves or changes, in any app, the block changes too. When the event is cancelled, or you decline it, MyCal deletes the block.
- **An edit to a block is put back.** The event decides what the block shows. To change a block, change its event.
- **MyCal asks before it deletes many blocks at once**: "Delete them" or "Keep them". Kept blocks become plain events.
- **An amber dot** marks a block that MyCal does not update, and its event. The details say why: for example, someone added a guest to the block, or MyCal could not write it. The line at the bottom of the sidebar says how many blocks MyCal could not update; click it to try again.
- **When you remove an account,** MyCal asks whether to delete the blocks made from its events. "Keep them" is the default.
- **Calendars on this Mac and calendars from links:** a block of one of their events, or on a calendar on this Mac, follows only the changes you make in MyCal.

### Calendars and getting around

| To | Do this |
| --- | --- |
| Add calendars | **Add an account** in the sidebar takes you through it step by step: Google, direct iCloud, or a calendar from a private iCal link (read-only, fetched every 15 minutes). |
| Show or hide one | Click it in the sidebar. A right-click has more: show only this one, color, notifications, the menu bar. |
| Order them | Drag an account, or a calendar inside its account. Of the copies of one event, the calendar listed first is on top. |
| See another person's calendar | Type their mail address in the field under the mini calendar (needs a Google account). Without sharing you see only when they are busy. |
| Move through time | Pan the day and week views with the trackpad; scroll the month and year views. |
| Go to a date or find a command | `⌘K`, then type, for example "next friday". |
| Get the newest changes | MyCal asks the accounts by itself, also each time its window gets the focus. `⌘R` asks all of them now. Without a connection, MyCal shows the events it holds and sends your changes when the connection is back. |
| Get notified | At each event's alert times, and one minute before an event with a meeting link, with a Join button. "Send a test" in Settings, Notifications checks that macOS shows them. |
| See declined invitations | They are hidden. "Show declined events" in Settings, Events shows them. |
| Change the look | Settings, Appearance: a theme (Classic, Daylight, Pebble or Dial), light or dark, the Dock icon, the sky behind the logo, how much moves, and the side of the sidebar. |
| Report a problem | Help > Copy Debug Info, then Help > Report a Problem…. The info holds no events, calendar names or addresses. |

### The menu bar

- **`⌘Q` and closing the window do not quit MyCal.** It stays in the menu bar and keeps syncing; `⌘Q` takes it out of the Dock too. "Quit MyCal Completely", in the app menu, the menu bar icon or the Dock icon, ends it.
- **The next event of today** shows by the menu bar icon, with the time until it starts. The icon's menu lists today's events that have not ended; pick one to open it. To leave a calendar out, right-click it in the sidebar and choose "Hide from menu bar".
- **In Settings, General:** "Days in the menu" adds up to 6 more days, "All-day events" adds those, and "Open at login" starts MyCal in the menu bar, without a window.

### Keys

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

### Command line

Homebrew puts `mycal` on your PATH; without Homebrew, Settings, General has **Install…**, which puts it in /usr/local/bin after your password. It asks the MyCal that runs, and starts it in the menu bar when it does not run. It only reads.

| Command | What it prints |
| --- | --- |
| `mycal events [--from DATE] [--to DATE]` | The events from one day to another, today by default, as a table: calendar, time, title and location. DATE is `today`, `tomorrow`, `YYYY-MM-DD` or a time such as `2026-11-28T14:00` |
| `mycal next` | The next event of today, as the menu bar shows it, with the time until it starts |
| `mycal calendars` | The calendars: name, account and ID |
| `mycal open <link>` | Nothing. It opens MyCal on the event of a `mycal://` link |
| `mycal skill show` | A guide to MyCal for an AI agent, as Markdown: the command, the Google project and the iCloud sign-in. Give it to an agent that helps you set MyCal up, or save it as a skill. It needs no running MyCal |

`events` and `next` take `--calendar ID`, once for each calendar, to show only those calendars; for `next`, the calendars you name replace the ones the menu bar shows. They take `--skip-calendar ID` the same way, to leave calendars out. An ID is short, such as `95764d6f61`, and stays the same. They read the events MyCal holds; `--refresh` asks the accounts first. `events`, `next` and `calendars` take `--json`. Each command takes `--timeout S`, the seconds to wait for MyCal (10 by default). `mycal --version` prints the version of MyCal, and `mycal --help` the commands and options.

For scripts: `--json` prints only JSON, with a `version` field. Each event has `title`, `start`, `end`, `allDay`, `calendar`, `color`, `calendarColor`, `location`, `meeting`, `link`, `calendarId` and `id`; each calendar has `calendarId`, `title`, `account` and `color`. Times have your Mac's offset; all-day events are dates. Messages go to stderr. The exit code is 0 when it worked, also with no events; 1 for wrong arguments or a request MyCal refused; 2 when MyCal could not be reached or started, as when no one is logged in. In a terminal a calendar's name is on its color; outside a terminal, or with `NO_COLOR`, nothing is colored. An example, which opens the next event: `mycal next --json | jq -r '.next.link // empty' | xargs open`.

## Calendars on this Mac

**Going away on 1 January 2027.** MyCal stops showing calendars from macOS Calendar then. Add your Google or iCloud account instead. Nothing moves over automatically: after you add an account, hide its calendars under "Calendars on this Mac", so events do not show twice. Until then a notice says so once a day, and the option in "Add an account" is dimmed.

The "This Mac" section shows every calendar in macOS Calendar: iCloud, Exchange, CalDAV, subscribed and local calendars. Click "Connect calendars on this Mac" and allow access in the macOS prompt. If you refused, the section opens System Settings, Privacy & Security, Calendars. If a calendar shows both here and under a direct iCloud account, hide one copy and turn off its notifications in MyCal.

## Security and privacy

### What MyCal can do

- **Your calendars:** read, create, change, move and delete events, and answer invitations, in each Google account, iCloud account and calendar on this Mac that you connect. From Google it also reads your address, to show which account is which. Google emails the organizer when you answer an invitation. MyCal is under active development: use it with accounts where a mistake is acceptable.
- **Your contacts, read only,** and only if you turn on guest suggestions in Settings: your Google contacts and directory, or Contacts on this Mac.
- **Where the Mac is,** only if you turn on "Real sunrise and sunset". MyCal keeps the place to about 11 km, on this Mac only.

### What is stored on your Mac

Everything is in `~/Library/Application Support/MyCal/`. These are the main files; [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#what-is-stored-where) has the full table.

- `accounts.json` and `google-client.json`: your account addresses, Google tokens, iCloud app-specific passwords and Google client. The tokens, passwords and client are encrypted with the key in your Keychain.
- `events.db`: the events of your Google and iCloud calendars and of the people you added, with titles, places, descriptions and guests. With guest suggestions on, also your contacts' names and mail addresses. **It is not encrypted**, but for the address of each calendar from a link: it is a plain SQLite file, so anyone who can read your user folder, or a backup of it, can read those events.
- `calendars.json`: the names, colors and account addresses of your calendars, for the `mycal` command.
- `problems.log`: the last 50 problems MyCal ran into, for the debug info.

### What leaves your Mac

- **To Google:** sign-in and calendar requests, at `accounts.google.com`, `oauth2.googleapis.com` and `www.googleapis.com`. Sign-in happens in your browser, not inside MyCal.
- **To Apple's calendar servers,** for a direct iCloud account: the app-specific password and calendar requests, over HTTPS.
- **To the server of a calendar's link:** the request for that link, and nothing else.
- **To `raw.githubusercontent.com`:** the request for one public file, to read the newest version. It carries nothing about you or your calendars.
- **To Apple Maps:** what you type in an event's location, from three letters on, to suggest places. "Suggest places from Apple Maps" in Settings, Events turns it off.
- MyCal has no server, no analytics, no crash reports and no telemetry. Links in events open in your browser or mail app. Event descriptions come from other people, so MyCal shows them as text only and loads nothing from them.

### Removing MyCal and its access

1. Remove MyCal's access at Google: [myaccount.google.com/connections](https://myaccount.google.com/connections). When you remove an account inside MyCal, that only deletes the token from your Mac; it does not tell Google.
2. For iCloud, revoke MyCal's app-specific password in your Apple Account.
3. Delete `~/Library/Application Support/MyCal/`.
4. In Keychain Access, delete "MyCal Safe Storage".
5. In System Settings, Privacy & Security, turn MyCal off under Calendars, and under Contacts and Location Services if you allowed those.
6. Delete the Google Cloud project, if you made it only for MyCal.

## Known limits

- **Direct iCloud:** a meeting needs a connection and a calendar that permits it. MyCal can answer a recurring invitation, but it cannot change a recurring meeting that you organize; use Apple Calendar. It cannot change a meeting silently or send an answer with a note. Offline, MyCal queues only changes to single events without guests.
- **Blocks of a series:** after a change to "All events" in MyCal, only the block of the occurrence you edited follows at once. On Google and iCloud calendars the other blocks follow at the next sync.
- **Moving an event to another calendar** works within one Google account, within the calendars on this Mac, or between calendars of one iCloud account that permit it. Recurring events, blocks and iCloud meetings cannot move.

## A personal project

MyCal is first of all a personal project. I own it, and I decide what goes in and what does not. Problem reports and ideas are welcome; [CONTRIBUTING.md](CONTRIBUTING.md) says how. If we do not agree on a change, you are free to fork MyCal and make it in your own copy.

## More

| Document | What is in it |
| --- | --- |
| [docs/FEATURES.md](docs/FEATURES.md) | Everything MyCal does, and what is planned |
| [docs/SHARING.md](docs/SHARING.md) | Letting someone else use your Google project or see your calendars, and taking that back |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the app is built |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Running and testing it from source |
| [docs/RELEASING.md](docs/RELEASING.md) | Building, signing, notarizing and releases |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Why it is built this way |
| [docs/EFFECT.md](docs/EFFECT.md) | Effect in MyCal: how the code uses it |
| [docs/BRANDING.md](docs/BRANDING.md) | The icon, its colors per theme, and where its files are |
| [MyCal project](https://github.com/users/ahmedelgabri/projects/2) | The plan; [docs/BACKLOG.md](docs/BACKLOG.md) says how to read it |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Reporting a problem, suggesting an idea, changing the code |
| [SECURITY.md](SECURITY.md) | Reporting a security problem privately |

MyCal is under the [MIT License](LICENSE).
