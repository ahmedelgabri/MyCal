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

Four themes, each with its own icon: Classic, Daylight, Pebble and Dial.

Apple Silicon only, macOS 14 or later.

- [Install](#install)
- [Security and privacy](#security-and-privacy)
- [Google project](#google-project)
- [Using MyCal](#using-mycal)
- [Calendars on this Mac](#calendars-on-this-mac)
- [Known limits](#known-limits)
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

MyCal asks where your calendars are. Pick one to start with; the others stay in the sidebar.

| Choice | What happens |
| --- | --- |
| Google | MyCal asks for a client ID and secret from a Google project of your own. [Google project](#google-project) has the steps; it takes about 10 minutes, once. |
| iCloud | Connect directly with an Apple Account and an app-specific password named MyCal, made in your [Apple Account](https://account.apple.com/account/manage) ([how](https://support.apple.com/en-us/102654)). |
| Calendar from a link | Paste a calendar's private iCal link. It is read-only. |
| Calendars on this Mac | Going away on 1 January 2027; see [Calendars on this Mac](#calendars-on-this-mac). |

macOS also asks once for your login password, so MyCal can keep its key in the Keychain. Choose **Always Allow**.

### Updates

MyCal says when a newer release is out and links to it. It installs nothing by itself: download the new DMG, or upgrade with Homebrew:

```bash
HOMEBREW_GITHUB_API_TOKEN="$(gh auth token)" brew upgrade --cask ahmedelgabri/tap/mycal
```

### Good to know

- **Coming from a release before 0.2.0?** Replace the app in Applications. To macOS the signed MyCal is a new app, so it asks once more for your login password and for the calendar, contacts and notification permissions. Your accounts and settings stay.
- **A Mac with device management** may block the app or calendar access.

## Security and privacy

> [!WARNING]
> MyCal can create, change and delete events in every calendar you connect, and Google emails organizers when you answer an invitation. It is under active development. Use it with accounts where a mistake is acceptable.

### What you trust when you install it

- **The build.** Releases are built by this repository's GitHub Actions from its source, which everyone invited to the repository can read.
- **The signature.** Releases are signed with the owner's Apple Developer ID and notarized by Apple: Apple scanned the build for known malware and can revoke it. This says who signed the app, not that the app is free of mistakes. The certificate and the notarization key are secrets of this repository; whoever controls the repository's workflows can sign a build in the owner's name.
- **Updates are yours to install.** MyCal does not update itself. Once a day it looks whether a newer release is out and shows a line with a link when there is one; Settings turns that off.

### What MyCal can access

| Access | How it is granted | What MyCal does with it |
| --- | --- | --- |
| Your Google calendars, read and write | You sign in; the scope is `https://www.googleapis.com/auth/calendar` | Reads events and calendar lists; creates, changes, moves and deletes events; answers invitations |
| Your Google address | Scopes `openid` and `email` | Shows which account is which |
| Your Google contacts, read only | Only if you turn on "Suggest guests from Google contacts" in Settings; the scopes are `contacts.readonly`, `contacts.other.readonly` and `directory.readonly` | Reads names and mail addresses of your contacts, the people you wrote to and your organization's directory, to suggest guests |
| Calendars in macOS Calendar, read and write | The macOS prompt for full calendar access | The same, through Apple's EventKit |
| Contacts on this Mac, read only | Only if you turn on "Suggest guests from Contacts on this Mac" in Settings; then the macOS prompt for Contacts | Reads names and mail addresses while you type a guest. MyCal does not store them |
| The macOS Keychain | The macOS password prompt, at the first start | Keeps one encryption key, "MyCal Safe Storage" |

### What is stored on your Mac

Everything is in `~/Library/Application Support/MyCal/`. Nothing is stored anywhere else by MyCal.

| File | What is in it | Encrypted |
| --- | --- | --- |
| `accounts.json` | Your account addresses, Google refresh tokens and iCloud app-specific passwords | Tokens and passwords: yes |
| `google-client.json` | Your Google client ID and secret | Yes |
| `events.db` | Events you looked at, yours and those of the people you added under People: titles, times, places, descriptions, guests and their answers. With guest suggestions on, also the names and mail addresses of your contacts | **No** |
| `events.db`, calendars from links | The link of each, and the calendar's text as last fetched | Link: yes. Text: **no** |
| `blocks.json` | Which block belongs to which event (IDs only) | No |
| `notifications.json` | Whether notifications are on, and for which calendars | No |
| `problems.log` | The last 50 problems MyCal ran into, such as a failed sync, for Help > Copy Debug Info. No events, calendar names or addresses | No |
| `window-state.json` and the browser storage folders | Window position and your settings | No |

> [!CAUTION]
> `events.db` is a plain SQLite file. Anyone who can read your user folder, including backups of it, can read those events. Refresh tokens and the client secret are encrypted with a key that only exists in your Keychain.

- **The Keychain prompt.** macOS asks for your login password before MyCal may use its key, at the first start. Choose **Always Allow**. macOS remembers that choice per developer, by Apple Team ID, and signed releases have one, so an update does not ask again. If it does, please report it.
- **Access tokens** live in memory only. The window (the part that draws the UI) never sees tokens or the client secret; only the main process does.

### What leaves your Mac

- For a calendar you added by its link, MyCal fetches that link, and nothing else, from the server it points to.
- MyCal itself sends requests to Google: `accounts.google.com` and `oauth2.googleapis.com` to sign in, and `www.googleapis.com` for calendars. Sign-in happens in your browser, not inside MyCal.
- Once a day, and at each start, MyCal fetches one public file from `raw.githubusercontent.com`: its Homebrew cask, to read the newest version. The request carries nothing about you or your calendars. "Tell me when a newer MyCal is out" in Settings turns it off.
- While you type an event's location, macOS sends the text to Apple Maps to suggest places, from three letters on. "Suggest places from Apple Maps" in Settings turns it off; places of your past events are suggested from your Mac alone.
- MyCal has no server, no analytics, no crash reports and no telemetry.
- Links in events open in your browser or mail app. Event descriptions come from other people, so MyCal shows them as text only and loads nothing from them.

- For a direct iCloud account, MyCal sends the app-specific password and calendar requests only to Apple's calendar servers over HTTPS. It keeps event details for offline use, but does not store the full server files.

### Your Google project

- The client ID and secret you create identify **your** project to Google. Do not share them or a build made with them (`pnpm dist` with `.env.local` builds them in; releases never contain any). To let someone else use your project, make a client for that person: [docs/SHARING.md](docs/SHARING.md).
- Google shows an "unverified app" warning when you sign in, because your project is not reviewed by Google. That is expected for a personal project.
- Google does not treat the secret of a desktop client as confidential, so the encryption protects it from casual reading, not from a determined attacker on your Mac.

### Removing MyCal and its access

1. Remove MyCal's access at Google: [myaccount.google.com/connections](https://myaccount.google.com/connections). Removing an account inside MyCal only deletes the token from your Mac; it does not tell Google.
2. Delete `~/Library/Application Support/MyCal/`.
3. In Keychain Access, delete "MyCal Safe Storage".
4. In System Settings, Privacy & Security, Calendars, turn MyCal off.
5. Delete the Google Cloud project, if you made it only for MyCal.

Developers: the signing certificate and the repository secrets are described in [docs/RELEASING.md](docs/RELEASING.md).

## Google project

MyCal signs in to Google through a Google Cloud project that you own. A downloaded build has none built in, so each person creates one. It is free and takes a few minutes, once.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Enable the **Google Calendar API** for the project.
3. Under **Google Auth Platform**, set **Audience** to **External**, then click **Publish app** to move it to production. In testing mode, sign-ins expire after 7 days. You do not need Google verification for personal use; you see an "unverified app" warning once per account.
4. Under **Data Access**, add the scopes `openid`, `email` and `https://www.googleapis.com/auth/calendar`.
5. Under **Clients**, create an OAuth client of type **Desktop app**.
6. Copy its client ID and client secret into MyCal: in the dialog it shows when you add your first Google account, or later in Settings, **Google project**.

**Optional, for guest suggestions.** To have MyCal suggest guests while you type, also enable the **People API** for the project and add the scopes `contacts.readonly`, `contacts.other.readonly` and `directory.readonly` under **Data Access**. Then turn on "Suggest guests from Google contacts" in MyCal's Settings; your browser opens once for each account to ask for the permission. Turning it off again makes MyCal forget the contacts it read. Without this step everything else works.

**Optional, for your Workspace's rooms.** Without this, the Rooms field offers the room calendars you added in Google Calendar. To have it offer the Workspace's whole list of rooms, also enable the **Admin SDK API** for the project and add the scope `admin.directory.resource.calendar.readonly` under **Data Access**. Then turn on "Rooms from your Workspace's list" in MyCal's Settings, Events; your browser opens once for each Google account. Google gives the list only to a Workspace admin, or to someone an admin let see it; for anyone else MyCal goes on offering the rooms you added.

MyCal stores both on your Mac only, encrypted with a key in the macOS Keychain. Google does not treat the secret of a desktop client as confidential, but it is still yours: do not share it.

## Using MyCal

**Events**

| To | Do this |
| --- | --- |
| Create | Drag across empty time or double-click it. **Repeat** in the form makes a series. |
| Change | Drag to move, drag the lower edge to resize, or click the event and choose Edit. A recurring event asks "This event" or "All events". |
| Delete | Click the event and choose Delete, or press Delete while its popover is open. |
| Answer an invitation | Click the event and choose Yes, No or Maybe. |
| Invite people | In the form, type a mail address under Guests and press Enter (Google calendars). MyCal asks whether Google should email the guests. |
| Block time on another calendar | Click the event, choose "Block on…", pick a calendar and Busy or Copy details. |
| Open an event from another app | A `mycal://event?source=<calendar>&id=<event>&start=<start>` link opens MyCal on that event, from another app or with `open '<link>'` in Terminal. |

**Calendars**

| To | Do this |
| --- | --- |
| Add calendars | **Add an account** in the sidebar takes you through it step by step: the calendars on this Mac, Google, direct iCloud, or a calendar from a private iCal link (read-only, fetched every 15 minutes). |
| Show or hide one | Click it in the sidebar. A right-click has more: show only this one, color, notifications. |
| Order them | Drag an account, or a calendar inside its account. Of the copies of one event, the calendar listed first is on top. |
| See another person's calendar | Type their mail address in the field under the mini calendar. Without sharing you see only when they are busy. |

**Getting around**

| To | Do this |
| --- | --- |
| Move through time | Pan the day and week views with the trackpad; scroll the month and year views. |
| Go to a date or find a command | `⌘K`, then type, for example "next friday". |
| Get notified | At each event's alert times, and one minute before an event with a meeting link, with a Join button. "Send a test" in Settings checks that macOS shows them. |
| Report a problem | Help > Copy Debug Info, then Help > Report a Problem…. The info holds no events, calendar names or addresses. |

**Appearance** (Settings, Appearance)

| To | Do this |
| --- | --- |
| Change the look | Pick a theme: Classic (the default), Daylight, Pebble or Dial. Light or dark follows macOS unless you choose one. |
| Pick the Dock icon | The theme's icon, or one theme's icon always. When MyCal is closed, macOS shows the Classic icon. |
| See the time of day | The sky behind the logo follows the day. With "Real sunrise and sunset" on, it uses where the Mac is; macOS asks once. |
| Calm the motion | Animations follow "Reduce motion" in macOS, or are on or off. "Snappy" makes them faster and shorter. |
| Place the sidebar | Left or right. `⌘\` hides it; it comes back when the pointer reaches the window's edge. |

Good to know:

- **`⌘Q` and closing the window do not quit MyCal.** It stays in the menu bar and keeps syncing; `⌘Q` takes it out of the Dock too. "Quit MyCal Completely", in the app menu, the menu bar icon or the Dock icon, ends it.
- **Without a connection** MyCal shows the events it holds and sends your changes when the connection is back.
- **Declined invitations** are hidden unless Settings shows them.

| Key                   | Action                                       |
| --------------------- | -------------------------------------------- |
| `T`                   | Go to today                                  |
| `J` or `→`            | Next period                                  |
| `K` or `←`            | Previous period                              |
| `D` / `W` / `M` / `Y` | Day, week, month or year view                |
| `2` to `6`, `7`       | Show that many days; `7` is the week         |
| `⌘K`                  | Command menu: go to a date or find a command |
| `⌘,`                  | Settings                                     |
| `⌘\`                  | Hide or show the sidebar                     |
| `⌘R`                  | Refresh: ask all accounts for changes now    |
| `⌘+` / `⌘−` / `⌘0`    | Zoom the time grid                           |

The single-key shortcuts can be changed in Settings. [docs/FEATURES.md](docs/FEATURES.md) lists everything MyCal does.

### Command line

Homebrew puts `mycal` on your PATH; without Homebrew, Settings, General has **Install…**, which puts it in /usr/local/bin after your password. It asks the MyCal that runs, and starts it in the menu bar when it does not run. It reads the events MyCal holds; `--refresh` asks the accounts first.

| Command | What it prints |
| --- | --- |
| `mycal events [--from DATE] [--to DATE] [--json]` | The events from one day to another, today by default, as a table: calendar, time, title and location. In a terminal the calendar's name is on its color. DATE is `today`, `tomorrow`, `YYYY-MM-DD` or a time |
| `mycal next [--json]` | The next event of today, as the menu bar shows it: a row of the same table, with how long until it starts |
| `mycal calendars [--json]` | The calendars as a table: name on its color, account and ID |
| `mycal --version` | The version of MyCal |
| `mycal open <link>` | Opens MyCal on the event of a `mycal://` link |

`events` and `next` take `--calendar ID`, once for each calendar, to show only those calendars. `mycal calendars` lists the IDs. For `next`, the calendars you name replace the ones the menu bar shows.

For scripts: `--json` prints only JSON, with a `version` field; each event has `title`, `start`, `end`, `allDay`, `calendar`, `color`, `calendarColor`, `location`, `meeting`, `link`, `sourceId` and `id`. Times have your Mac's offset; all-day events are dates. Messages go to stderr. The exit code is 0 when it worked, also with no events; 1 for wrong arguments or a request MyCal refused; 2 when MyCal could not be reached or started, as when no one is logged in. Outside a terminal, or with `NO_COLOR`, nothing is colored.

```sh
mycal events --json | jq -r '.events[] | "\(.start) \(.title)"'
mycal next --json | jq -r '.next.link // empty' | xargs open
```

## Calendars on this Mac

**Going away on 1 January 2027.** MyCal stops showing calendars from macOS Calendar then. Add your Google or iCloud account instead. Nothing moves over automatically: after you add an account, hide its calendars under "Calendars on this Mac", so events do not show twice. Until then a notice says so once a day, and the option in "Add an account" is dimmed.

The "This Mac" section shows every calendar in macOS Calendar: iCloud, Exchange, CalDAV, subscribed and local calendars. Click "Connect calendars on this Mac" and allow access in the macOS prompt. If you refused, the section opens System Settings, Privacy & Security, Calendars.

## Known limits

- **Direct iCloud:** MyCal keeps cached events and queues ordinary single-event changes while offline. Meetings need a connection and the appropriate iCloud calendar permissions. iCloud handles delivery. MyCal can reply to a recurring invitation, but changes by the organizer of a recurring meeting need Apple Calendar. MyCal cannot make silent meeting changes or send a reply with a note. If a calendar appears both under iCloud and Calendars on this Mac, hide one copy and turn off its notifications in MyCal. When you disconnect, revoke MyCal's app-specific password in your Apple Account.

- **Blocks only follow changes made in MyCal.** A change made in Google Calendar or macOS Calendar does not reach the block.
- **Series edits and blocks.** For "All events", only the edited occurrence's block follows.
- **Moving events** works within one Google account, within the calendars on this Mac, or between permitted calendars of one iCloud account that supports moves. Recurring events and blocks cannot move. iCloud meetings cannot move.

## More

| Document | What is in it |
| --- | --- |
| [docs/FEATURES.md](docs/FEATURES.md) | Everything MyCal does, and what is planned |
| [docs/SHARING.md](docs/SHARING.md) | Letting someone else use your Google project or see your calendars, and taking that back |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the app is built |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Running and testing it from source |
| [docs/RELEASING.md](docs/RELEASING.md) | Building, signing, notarizing and releases |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Why it is built this way |
| [docs/BRANDING.md](docs/BRANDING.md) | The icon, its colors per theme, and where its files are |
| [MyCal project](https://github.com/users/ahmedelgabri/projects/2) | The plan; [docs/STATUS.md](docs/STATUS.md) says how to read it |
