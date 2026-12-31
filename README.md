<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/mark-dark.svg">
    <img src="docs/brand/mark-light.svg" alt="" width="40" height="40" align="top">
  </picture>
  MyCal
</h1>

MyCal brings Google Calendar and iCloud together on your Mac. Block time across calendars without sharing the details. If your dentist appointment moves, MyCal moves the “Busy” block on your work calendar too.

**[Try MyCal in your browser](https://ahmedelgabri.github.io/MyCal/)** · [Install](#install) · [User guide](docs/USAGE.md) · [Privacy](#security-and-privacy)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/week-dark.webp">
  <img src="docs/images/week-light.webp" alt="MyCal week view with Google and iCloud events, a mini calendar and the next meeting in the sidebar.">
</picture>

The browser demo uses fictional events. You can edit them, try blocking time and switch themes without connecting an account. Reload to reset the demo.

## Install

Requires **Apple Silicon** and **macOS 14 or later**.

```bash
brew install --cask ahmedelgabri/tap/mycal
```

Or download the signed and notarized DMG from [Releases](https://github.com/ahmedelgabri/MyCal/releases/latest), open it and drag MyCal to Applications.

> [!IMPORTANT]
> MyCal is early software. It can create, change and delete events on connected accounts. Read [Security and privacy](#security-and-privacy) before connecting a calendar.

**Upgrading to MyCal 2?** MyCal no longer reads calendars from Apple Calendar. Your events stay where they are. [Reconnect your calendars and check existing blocks](docs/USAGE.md#upgrading-to-mycal-2).

### First start

Choose one calendar source. You can add more later with **Add an account** in the sidebar.

- **iCloud:** Follow the [iCloud setup guide](docs/ICLOUD.md) to create an app-specific password for MyCal.
- **Google:** Set up a [Google project](#google-project) once, then sign in through your browser.
- **Calendar link (experimental):** [Subscribe with an iCal link](docs/USAGE.md#calendar-link-setup) for read-only access.

For help from an AI agent, choose **Copy a prompt for it** when adding an account, or give your agent the output of [`mycal skill show`](docs/CLI.md). Enter credentials in MyCal, not in chat.

macOS may ask for your Mac login password so MyCal can use the Keychain. Choose **Always Allow** to avoid repeated prompts. A managed Mac may restrict access.

### Google project

[Set up Google Calendar](docs/GOOGLE.md) with your own Google Cloud project. It’s free and takes about ten minutes. Create a desktop OAuth client and paste its ID and secret into MyCal. The same sign-in requests access to contacts for guest suggestions and to Workspace rooms.

### Updates

MyCal checks GitHub Releases at launch and once a day. It downloads updates in the background. Choose **Restart to Update** in the calendar or menu bar to install now. **Quit MyCal Completely** installs a ready update without reopening. Closing the window or pressing `⌘Q` leaves MyCal running. [Change update settings](docs/USAGE.md#updates).

If your version includes a commit hash, upgrade manually once to get `0.4.0` or later. You can always install the latest DMG or run `brew upgrade --cask --greedy-auto-updates ahmedelgabri/tap/mycal` for a Homebrew installation.

## Using MyCal

- **Block time.** Open an event and choose **Block on…**. Preview each calendar separately. **Busy** shows the time and the title “Busy”. **Details** copies the original title, location and notes. [How MyCal links a block to its event](docs/PRIVACY.md#what-a-block-stores).
- **Plan your day.** Switch the sidebar to **Agenda**, or join your next meeting from **Up next**. MyCal stacks copies of the same event.
- **Jump to a date.** Press `⌘K` and type `next Friday`. Press `T` to return to today.
- **Make it yours.** Choose Classic, Daylight, Pebble or Dial in light or dark mode. Move the sidebar to either side in **Settings → Layout**.

Closing the window or pressing `⌘Q` leaves MyCal running in the menu bar so it can keep blocks in sync. Choose **Quit MyCal Completely** to stop it.

[User guide](docs/USAGE.md) · [Keyboard shortcuts](docs/USAGE.md#keyboard-shortcuts) · [All features](docs/FEATURES.md)

### Command line

Homebrew installs the read-only `mycal` CLI. If you installed the DMG, choose **Settings → General → Install…**.

```bash
mycal next
mycal events --from tomorrow
mycal calendars --json
```

See the [CLI reference](docs/CLI.md) for filters, JSON output and scripting examples.

## Security and privacy

MyCal connects directly to Google and iCloud. There’s no MyCal account, server, analytics or telemetry. MyCal encrypts credentials using a key in the macOS Keychain. **The local event database is not encrypted.** Anyone who can read it or a backup can read your events.

[What stays on your Mac, what leaves it and how to revoke access](docs/PRIVACY.md) · [Report a vulnerability privately](SECURITY.md)

## Known limits

See [known limits](docs/USAGE.md#known-limits) for recurring events, moving events and offline iCloud changes.

## A personal project

I decide what MyCal does and how it works. AI coding agents write most of the code, tests and documentation. The interface takes inspiration from Notion Calendar.

[Bug reports and ideas](https://github.com/ahmedelgabri/MyCal/issues/new/choose) are welcome. Only invited collaborators can open pull requests. You’re free to fork MyCal under the [MIT License](LICENSE).

[Contributing](CONTRIBUTING.md) · [Development](docs/DEVELOPMENT.md) · [Architecture](docs/ARCHITECTURE.md) · [Releases](docs/RELEASING.md) · [Design decisions](docs/DECISIONS.md)
