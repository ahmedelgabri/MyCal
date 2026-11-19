<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/mark-dark.svg">
    <img src="docs/brand/mark-light.svg" alt="" width="40" height="40" align="top">
  </picture>
  MyCal
</h1>

A personal macOS calendar for several Google accounts and every calendar set up on the Mac. Its goal is to block time across calendars, with or without showing details. The UI is inspired by Notion Calendar.

Apple Silicon only, macOS 14 or later.

- [Install](#install)
- [Security and privacy](#security-and-privacy)
- [Google project](#google-project)
- [Using MyCal](#using-mycal)
- [Calendars on this Mac](#calendars-on-this-mac)
- [Architecture](#architecture)
- [Develop](#develop)
- [Build, sign and release](#build-sign-and-release)
- [Branding](#branding)

More detail is in [docs/FEATURES.md](docs/FEATURES.md) (what MyCal does), the [MyCal project](https://github.com/users/ahmedelgabri/projects/2) (the plan; [docs/STATUS.md](docs/STATUS.md) says how to read it) and [docs/DECISIONS.md](docs/DECISIONS.md) (why it is built this way).

## Install

> [!IMPORTANT]
> MyCal is early software, not signed by Apple, and it gets full read and write access to the calendars you connect. Read [Security and privacy](#security-and-privacy) before you install it.

1. Download the newest `MyCal-<version>-arm64.dmg` from [Releases](https://github.com/ahmedelgabri/MyCal/releases). Every push to `main` publishes one, with notes that list what is new and what was fixed since the release before it.
2. Open it and drag MyCal to Applications.
3. Open MyCal. The app is not signed by Apple, so macOS blocks the first open. Go to System Settings, Privacy & Security, and click **Open Anyway**. Or remove the download mark in a terminal:

   ```bash
   xattr -dr com.apple.quarantine /Applications/MyCal.app
   ```

4. At its first start MyCal welcomes you and asks where your calendars are: on this Mac (iCloud, Exchange and others), at Google, or behind an iCal link. Pick one to start with; the others stay in the sidebar. The welcome shows once.
5. For Google, MyCal asks for a Google client ID and secret when you add your first Google account. Create them once with the steps in [Google project](#google-project), then paste them in.
6. Click **Add calendar account** and sign in.

> [!NOTE]
> **macOS asks for your login password after every update.** MyCal keeps its encryption key in the Keychain, and macOS asks before it lets a new build use that key. Choose **Always Allow**; it then stays quiet until the next update. This cannot be fixed without an Apple Developer ID, which MyCal does not have. See [Security and privacy](#security-and-privacy).

A Mac with device management may block the app or calendar access. If an account does not allow third-party apps, add it to macOS Calendar instead; MyCal then reads it through [Calendars on this Mac](#calendars-on-this-mac).

## Security and privacy

> [!WARNING]
> MyCal can create, change and delete events in every calendar you connect, and Google emails organizers when you answer an invitation. It is under active development. Use it with accounts where a mistake is acceptable.

### What you trust when you install it

- **The build.** Releases are built by this repository's GitHub Actions from its source, which everyone invited to the repository can read. They are **not signed or notarized by Apple**, so macOS cannot vouch for them and you bypass Gatekeeper yourself to open the app.
- **The signature.** Releases are signed with a self-signed certificate, "MyCal Self-Signed". It proves nothing about who built the app, and it does not stop the Keychain prompt below. Its private key is a secret of this repository. Whoever controls the repository, or gets that key, can sign an app with the same signature as MyCal.
- **No updates by themselves.** MyCal does not update itself and does not check for updates. You install a new release by hand.

### What MyCal can access

| Access | How it is granted | What MyCal does with it |
| --- | --- | --- |
| Your Google calendars, read and write | You sign in; the scope is `https://www.googleapis.com/auth/calendar` | Reads events and calendar lists; creates, changes, moves and deletes events; answers invitations |
| Your Google address | Scopes `openid` and `email` | Shows which account is which |
| Your Google contacts, read only | Only if you turn on "Suggest guests from Google contacts" in Settings; the scopes are `contacts.readonly`, `contacts.other.readonly` and `directory.readonly` | Reads names and mail addresses of your contacts, the people you wrote to and your organization's directory, to suggest guests |
| Calendars in macOS Calendar, read and write | The macOS prompt for full calendar access | The same, through Apple's EventKit |
| Contacts on this Mac, read only | Only if you turn on "Suggest guests from Contacts on this Mac" in Settings; then the macOS prompt for Contacts | Reads names and mail addresses while you type a guest. MyCal does not store them |
| The macOS Keychain | The macOS password prompt, at the first start and after every update | Keeps one encryption key, "MyCal Safe Storage" |

### What is stored on your Mac

Everything is in `~/Library/Application Support/MyCal/`. Nothing is stored anywhere else by MyCal.

| File | What is in it | Encrypted |
| --- | --- | --- |
| `accounts.json` | Your account addresses and the Google refresh tokens | Tokens: yes |
| `google-client.json` | Your Google client ID and secret | Yes |
| `events.db` | Events you looked at, yours and those of the people you added under People: titles, times, places, descriptions, guests and their answers. With guest suggestions on, also the names and mail addresses of your contacts | **No** |
| `events.db`, calendars from links | The link of each, and the calendar's text as last fetched | Link: yes. Text: **no** |
| `blocks.json` | Which block belongs to which event (IDs only) | No |
| `notifications.json` | Whether notifications are on, and for which calendars | No |
| `problems.log` | The last 50 problems MyCal ran into, such as a failed sync, for Help > Copy Debug Info. No events, calendar names or addresses | No |
| `window-state.json` and the browser storage folders | Window position and your settings | No |

> [!CAUTION]
> `events.db` is a plain SQLite file. Anyone who can read your user folder, including backups of it, can read those events. Refresh tokens and the client secret are encrypted with a key that only exists in your Keychain.

- **The Keychain prompt.** macOS asks for your login password before MyCal may use its key: at the first start, and again after every update. The reason: macOS remembers "Always Allow" per developer, by Apple Team ID. MyCal has no Team ID, so macOS falls back to remembering the exact build, and every update is a new build. "Always Allow" is safe to choose; it covers that one build only.
- **Access tokens** live in memory only. The window (the part that draws the UI) never sees tokens or the client secret; only the main process does.

### What leaves your Mac

- For a calendar you added by its link, MyCal fetches that link, and nothing else, from the server it points to.
- MyCal itself sends requests only to Google: `accounts.google.com` and `oauth2.googleapis.com` to sign in, and `www.googleapis.com` for calendars. Sign-in happens in your browser, not inside MyCal.
- MyCal has no server, no analytics, no crash reports and no telemetry.
- Links in events open in your browser or mail app. Event descriptions come from other people, so MyCal shows them as text only and loads nothing from them.

### Your Google project

- The client ID and secret you create identify **your** project to Google. Do not share them or a build made with them (`pnpm dist` with `.env.local` builds them in; releases never contain any).
- Google shows an "unverified app" warning when you sign in, because your project is not reviewed by Google. That is expected for a personal project.
- Google does not treat the secret of a desktop client as confidential, so the encryption protects it from casual reading, not from a determined attacker on your Mac.

### Removing MyCal and its access

1. Remove MyCal's access at Google: [myaccount.google.com/connections](https://myaccount.google.com/connections). Removing an account inside MyCal only deletes the token from your Mac; it does not tell Google.
2. Delete `~/Library/Application Support/MyCal/`.
3. In Keychain Access, delete "MyCal Safe Storage".
4. In System Settings, Privacy & Security, Calendars, turn MyCal off.
5. Delete the Google Cloud project, if you made it only for MyCal.

Developers: the signing certificate and the repository secrets are described in [Build, sign and release](#build-sign-and-release).

## Google project

MyCal signs in to Google through a Google Cloud project that you own. A downloaded build has none built in, so each person creates one. It is free and takes a few minutes, once.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Enable the **Google Calendar API** for the project.
3. Under **Google Auth Platform**, set **Audience** to **External**, then click **Publish app** to move it to production. In testing mode, sign-ins expire after 7 days. You do not need Google verification for personal use; you see an "unverified app" warning once per account.
4. Under **Data Access**, add the scopes `openid`, `email` and `https://www.googleapis.com/auth/calendar`.
5. Under **Clients**, create an OAuth client of type **Desktop app**.
6. Copy its client ID and client secret into MyCal: in the dialog at the first start, or later in Settings, **Google project**.

**Optional, for guest suggestions.** To have MyCal suggest guests while you type, also enable the **People API** for the project and add the scopes `contacts.readonly`, `contacts.other.readonly` and `directory.readonly` under **Data Access**. Then turn on "Suggest guests from Google contacts" in MyCal's Settings; your browser opens once for each account to ask for the permission. Turning it off again makes MyCal forget the contacts it read. Without this step everything else works.

MyCal stores both on your Mac only, encrypted with a key in the macOS Keychain. Google does not treat the secret of a desktop client as confidential, but it is still yours: do not share it.

## Using MyCal

- **Create:** drag across empty time or double-click it, fill in the form and pick a calendar. **Repeat** makes it a series: every day, week, month or year, or a custom rule.
- **Change:** drag to move, drag the bottom edge to resize, or click an event and choose Edit. For a recurring event you choose "This event" or "All events".
- **Delete:** click an event and choose Delete, or press Delete while its popover is open.
- **Answer an invitation:** click the event and choose Yes, No or Maybe. The popover lists the guests and their answers.
- **Invite people:** in the event form, type a mail address under Guests and press Enter (Google calendars). Each time you create, change, move or delete an event that has guests, MyCal asks whether Google should email them.
- **Block time elsewhere:** click an event, choose "Block on…", pick a calendar and Busy or Copy details. The block moves and disappears with the original when you change it in MyCal.
- **Move around:** pan the day and week views with the trackpad in any direction; the month view scrolls through the weeks.
- **Order:** drag an account, or a calendar inside its account, up or down in the sidebar. When one event is on several calendars, the copy on the calendar listed first is on top.
- **Colors:** hover a calendar in the sidebar and click its color dot.
- **Notifications:** MyCal notifies you before events, at the alert times set on the event or its calendar, and one minute before an event with a meeting link. If you never see one, use "Send a test" in Settings and allow MyCal under Notifications in the macOS settings. The notification has a Join button for meeting links; a click on it opens the event. Turn all of them off in Settings, or one calendar's with a right-click on it in the sidebar. macOS asks once whether MyCal may show notifications. If macOS Calendar already alerts for a calendar on this Mac, turn that calendar's notifications off in MyCal to avoid two alerts.
- **Report a problem:** Help > Copy Debug Info puts MyCal's version, counts of accounts and calendars, the sync state and its recent problems on the clipboard. It holds no events, calendar names or addresses. Help > Report a Problem… opens a new issue to paste it into.
- **Another person's calendar:** type their mail address in the field under the mini calendar in the sidebar. If their Google calendar is shared with one of your accounts you see their events; if not, only when they are busy. From the command menu, an address, or a name when guest suggestions are on, shows the calendar until MyCal quits, unless you click Keep.
- **A calendar from a link:** for an account that does not let apps sign in, choose **Add calendar account**, **Calendar from a link…** and paste the calendar's private iCal (ICS) link. MyCal shows it read-only and fetches it again every 15 minutes; Settings can change that to 1, 5, 10 or 30. The link works like a password to the calendar, so MyCal keeps it encrypted.
- **Declined invitations** are hidden unless "Show declined events" is on in Settings.
- **Closing the window does not quit MyCal.** It stays in the menu bar, where it sends changes that wait for a connection and keeps its stored events fresh. Open it again from the menu bar icon or the Dock; quit with `⌘Q` or from the menu bar icon. Settings has "Open at login, in the menu bar", which is off unless you turn it on.
- **Without a connection** MyCal shows the events it holds, and the line at the bottom of the sidebar says so. Changes you make are kept and sent when the connection is back.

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
| `⌘+` / `⌘−` / `⌘0`    | Zoom the time grid                           |

The single-key shortcuts can be changed in Settings.

## Calendars on this Mac

The "This Mac" section shows every calendar in macOS Calendar: iCloud, Exchange, CalDAV, subscribed and local calendars. Click "Connect calendars on this Mac" and allow access in the macOS prompt. If you refused, the section opens System Settings, Privacy & Security, Calendars.

A small Swift helper in `native/eventkit-helper` reads EventKit and prints JSON. You can run it on its own:

```bash
resources/bin/eventkit-helper status
```

Run from a terminal, macOS asks for calendar access for the terminal app, not for MyCal. In `pnpm dev`, the prompt may name Electron instead of MyCal; the packaged app shows MyCal.

## Known limits

- **macOS asks for the Keychain password after every update.** MyCal has no Apple Developer ID. The first open also shows the "unverified developer" warning. See [Security and privacy](#security-and-privacy).
- **Blocks only follow changes made in MyCal.** A change made in Google Calendar or macOS Calendar does not reach the block.
- **Series edits and blocks.** For "All events", only the edited occurrence's block follows.
- **Moving events** works only within one Google account or within the calendars on this Mac. Recurring events and blocks cannot move.

## Architecture

MyCal is an Electron app. The window never talks to Google or to macOS itself; it asks the main process through a small typed API.

```mermaid
flowchart LR
  subgraph window["Window (renderer, sandboxed)"]
    ui["React UI<br>shadcn components"]
    grid["FullCalendar grid"]
  end

  subgraph main["Main process"]
    api["window.calendar API<br>(preload + IPC)"]
    accounts["Accounts and tokens"]
    store[("events.db<br>SQLite")]
    blocks["Blocks"]
  end

  helper["EventKit helper<br>(Swift)"]
  keychain[("macOS Keychain")]
  google(["Google Calendar API"])
  maccal(["macOS Calendar<br>iCloud, Exchange, CalDAV"])

  ui --> api
  grid --> api
  api --> accounts
  api --> blocks
  api --> helper
  accounts <--> store
  accounts --> google
  accounts -. "encryption key" .-> keychain
  helper --> maccal
```

- **Main process.** It owns all tokens. Refresh tokens and the Google client are encrypted with Electron `safeStorage`, which keeps its key in the macOS Keychain, and stored in `~/Library/Application Support/MyCal/`.
- **Sign-in.** OAuth with PKCE. The browser redirects to a one-shot server on `127.0.0.1`.
- **Window.** It only sees `window.calendar` (`src/shared/api.ts`) through the preload script. The UI is React with shadcn components on Base UI; shared state is in TanStack Store, and lists from the main process come through TanStack Query.
- **Calendar grid.** FullCalendar 7 with its Forma theme, restyled in `src/renderer/calendar-theme.css`. MyCal adds panning, month scrolling and its own layout for overlapping events.
- **Local events.** Google events that were looked at are kept in `events.db`, a SQLite file that is not encrypted. The calendar draws from it at once and fetches again in the background.
- **Mac calendars.** They come from the EventKit helper, which the app runs as a child process. It ships in `MyCal.app/Contents/Resources/bin`.

| Folder                   | What is in it                                           |
| ------------------------ | ------------------------------------------------------- |
| `src/main`               | Main process: accounts, Google, the event store, blocks |
| `src/preload`            | The bridge that exposes `window.calendar`               |
| `src/renderer`           | The window: React components and the calendar           |
| `src/shared`             | Types and the API both sides use                        |
| `native/eventkit-helper` | The Swift helper for macOS Calendar                     |
| `e2e`                    | End-to-end tests, with a fake Google server and helper  |

## Develop

You need Nix with flakes, direnv, and Xcode 26 or later (for the Swift helper and the app icon). Nothing is installed globally: `direnv allow` loads Node and pnpm from `flake.nix`, and Electron downloads into `node_modules` the first time you run the app.

```bash
direnv allow
```

```bash
pnpm install
```

```bash
pnpm dev
```

MyCal asks for your Google client ID and secret at the first start, as in [Google project](#google-project). To build them into your own builds instead, put them in `.env.local`:

```bash
MAIN_VITE_GOOGLE_CLIENT_ID=
MAIN_VITE_GOOGLE_CLIENT_SECRET=
```

| Command              | What it does                                                 |
| -------------------- | ------------------------------------------------------------ |
| `pnpm dev`           | Run the app with hot reload                                  |
| `pnpm start`         | Build and run the production bundle                          |
| `pnpm dist`          | Build `dist/MyCal-<version>-arm64.dmg`                       |
| `pnpm test`          | Run unit tests                                               |
| `pnpm test:e2e`      | Build, then run end-to-end tests against fake calendar data  |
| `pnpm test:packaged` | Start the app from `dist/` and check that its window opens   |
| `pnpm check`         | Types, both linters, format check and tests, as CI runs them |

Notes for coding agents are in [AGENTS.md](AGENTS.md).

### Things to know while developing

- **Calendar access in dev.** Under `pnpm dev`, macOS grants calendar access to the terminal app, not to MyCal. Any process in that terminal can then read your calendars. Revoke it in System Settings, Privacy & Security, Calendars once the packaged app works.
- **Panning depends on a FullCalendar internal.** MyCal supplies its own scroll syncer for FullCalendar's pannable time grid ([DECISIONS.md](docs/DECISIONS.md)). Check panning after each FullCalendar update; `e2e/panning.e2e.ts` covers it.
- **"ResizeObserver loop completed with undelivered notifications"** in the console comes from FullCalendar's time grid and is harmless. The end-to-end tests list it as the only allowed page error.

## Build, sign and release

`pnpm dist` builds the app and a DMG into `dist/`. A build made on your Mac carries the Google client from `.env.local`, if there is one; do not share such a build.

**Contributing.** `main` takes changes through pull requests only. A pull request needs both CI jobs green and a review from the owner ([CODEOWNERS](.github/CODEOWNERS)). CI checks and builds every branch and every pull request; it publishes nothing for them.

**Releases.** CI builds every push to `main` without a Google client and publishes the DMG as a GitHub release. Its version is the one in `package.json` plus the commit, such as `0.1.0-g1a2b3c4`.

**Signing.** A release is signed with an Apple **Developer ID Application** certificate and notarized by Apple. CI does both for every push to `main`, once the five secrets below are set. Until then, and for every other branch and pull request, the build is signed ad hoc with `pnpm dist:unsigned`: such a build shows the "unverified developer" warning on any Mac but the one that built it.

- `pnpm dist` signs with the Developer ID certificate in your keychain. It also notarizes when `APPLE_API_KEY` (the path of the `.p8` file), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER` are set. Without a certificate it makes an app that does not start; use `pnpm dist:unsigned` then.
- The app and the EventKit helper inside it are signed with the hardened runtime and [build/entitlements.mac.plist](build/entitlements.mac.plist): JIT for Electron, and calendars and contacts, without which macOS would never show its permission question.

Setting it up, once, by the owner of the Apple Developer account:

1. **The certificate.** In Xcode: Settings > Accounts > your team > Manage Certificates > **+** > **Developer ID Application**. It lands in your login keychain.
2. **Export it.** In Keychain Access, under My Certificates, right-click "Developer ID Application: …" > Export, as a `.p12` file with a password.
3. **The API key.** In [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api), Users and Access > Integrations > App Store Connect API: create a key with the **Developer** role. Download the `.p8` file (only possible once) and note the **Key ID** and the **Issuer ID**.
4. **Store the secrets** with `gh`, from the folder that holds the two files:

   ```bash
   base64 -i certificate.p12 | gh secret set DEVELOPER_ID_CERTIFICATE_P12
   gh secret set DEVELOPER_ID_CERTIFICATE_PASSWORD   # asks for the .p12 password
   gh secret set APPLE_API_KEY_P8 < AuthKey_XXXXXXXXXX.p8
   gh secret set APPLE_API_KEY_ID                    # asks for the Key ID
   gh secret set APPLE_API_ISSUER                    # asks for the Issuer ID
   ```

5. **Delete the two files.** The certificate stays in your keychain, and the key in the secrets.

| Secret | What it is |
| --- | --- |
| `DEVELOPER_ID_CERTIFICATE_P12` | The Developer ID Application certificate and its private key, as a base64 `.p12` file |
| `DEVELOPER_ID_CERTIFICATE_PASSWORD` | The password of that file |
| `APPLE_API_KEY_P8` | The App Store Connect API key, the text of the `.p8` file |
| `APPLE_API_KEY_ID` | The key's ID |
| `APPLE_API_ISSUER` | The issuer ID of your App Store Connect team |

> [!CAUTION]
> The certificate's private key signs apps in your name, and the API key can act on your developer account. Keep them in your login keychain and the repository's secrets only, and limit who can change this repository's workflows: a workflow can read every secret.

CI fails the release when the app is not notarized: it checks the attached ticket with `stapler` and asks Gatekeeper with `spctl`. Pull requests from forks get no secrets, so their builds stay ad hoc signed.

## Branding

The mark is a sun rising over a line: a new day on the calendar. Its red, `#e5533a`, is also the app's accent color, used for today and the current time.

| Where                                               | File                                            |
| --------------------------------------------------- | ----------------------------------------------- |
| App icon on macOS 26 and later, in every icon style | `build/icon.icon`, a layered Icon Composer file |
| App icon on older macOS, and the DMG                | `build/icon.icns`                               |
| Dock icon while MyCal runs, light and dark          | `resources/brand/`                              |
| Logo in the sidebar                                 | `src/renderer/Logo.tsx`                         |
| The mark as SVG                                     | `docs/brand/`                                   |
