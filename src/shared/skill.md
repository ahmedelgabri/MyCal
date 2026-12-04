---
name: mycal
description: Read the user's calendar with the `mycal` command of MyCal, a macOS calendar app (events, the next event, the calendars, open an event), and help the user set MyCal up, with a Google Cloud project for Google and an app-specific password for iCloud.
---

# MyCal

MyCal is a calendar app for macOS. It shows Google and iCloud calendars in one window, and it has a command, `mycal`, that reads what the app holds. Use this guide to read the user's calendar, and to help the user set MyCal up.

## Rules

- **`mycal` only reads.** It cannot create, change or delete an event. To change the calendar, tell the user what to do in MyCal.
- **Never ask the user to give you a secret.** The Google client secret and the iCloud app-specific password go into MyCal's own dialogs. Tell the user where to type them; do not ask for them in the chat, and do not write them to a file.
- **Ask for JSON.** Use `--json` and read the fields. The table that `mycal` prints without it is for people.
- **The answer is what MyCal holds.** It is as fresh as the last sync, which runs each minute. Add `--refresh` only when the user needs the newest state.

## The `mycal` command

Check that the command is there with `mycal --version`. If it is not, the user installs it in MyCal: Settings, General, **Install…**; or `⌘K`, then "Install the mycal command…". macOS asks for the user's password. A MyCal installed with Homebrew has the command already. When MyCal does not run, the command starts it in the menu bar, without a window.

| Command                                                 | What it prints                                      |
| ------------------------------------------------------- | --------------------------------------------------- |
| `mycal events --json`                                   | The events of today                                 |
| `mycal events --from tomorrow --json`                   | The events of one day                               |
| `mycal events --from 2026-12-07 --to 2026-12-11 --json` | The events from one day to another, both included   |
| `mycal next --json`                                     | The next event of today, or `null`                  |
| `mycal calendars --json`                                | The calendars, each with its ID                     |
| `mycal open '<link>'`                                   | Nothing: it opens MyCal on the event with that link |

- **A date** is `today`, `tomorrow`, `YYYY-MM-DD`, or a time such as `2026-12-07T14:00`.
- **`--calendar ID`** keeps only the events of one calendar. Give it again for more. The IDs are the `sourceId` values of `mycal calendars --json`.
- **`--refresh`** asks the accounts for changes first. **`--timeout S`** sets how long to wait for MyCal, in seconds; the default is 10.

### What the JSON holds

`mycal events --json` prints `{ "version": 1, "events": [...] }`, and `mycal next --json` prints `{ "version": 1, "next": {...} }` with one such event or `null`.

| Field | What it is |
| --- | --- |
| `title` | The title |
| `start`, `end` | An instant with the Mac's offset, such as `2026-12-07T09:00:00+01:00`. For an all-day event, a date; `end` is the day after the last day |
| `allDay` | `true` for an all-day event |
| `calendar` | The name of the calendar |
| `location` | The place, when the event has one |
| `meeting` | The link to join the call, when the event has one |
| `link` | A `mycal://` link for `mycal open` |
| `sourceId`, `id` | The IDs of the calendar and of the event |
| `color`, `calendarColor` | The colors MyCal shows, such as `#3b78e7` |

`mycal calendars --json` prints `{ "version": 1, "calendars": [...] }`, each with `sourceId`, `title`, `color` and, for a calendar of an account, `account`.

### Exit codes

| Code | Meaning                                       | What to do                                  |
| ---- | --------------------------------------------- | ------------------------------------------- |
| 0    | It worked                                     | Read standard output                        |
| 1    | Wrong arguments, or MyCal refused the request | Read standard error and correct the command |
| 2    | MyCal could not be reached or started         | Ask the user to open MyCal, then try again  |

## Set up Google

MyCal signs in to Google through a Google Cloud project that the user owns. A downloaded MyCal has none built in, so each person makes one. It is free. The user does these steps in a browser; you can guide each one.

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Enable the **Google Calendar API** for the project.
3. Under **Google Auth Platform**, set **Audience** to **External**, then click **Publish app** to move it to production. In testing mode a sign-in expires after 7 days.
4. Under **Data Access**, add the scopes `openid`, `email` and `https://www.googleapis.com/auth/calendar`.
5. Under **Clients**, create an OAuth client of the type **Desktop app**.
6. In MyCal, click **Add an account** in the sidebar and choose Google. MyCal asks for the client ID and the client secret; the user pastes them there. Later they are in Settings, Accounts, **Google project**.
7. The browser opens at Google. The user signs in and allows access to the calendar. The box for Calendar must stay ticked.

What the user can meet:

- **"Google hasn't verified this app."** This is expected for a personal project. The user chooses Advanced, then continues.
- **The sign-in stops after a week.** The project is still in testing mode. Do step 3.
- **Another person wants to use the project.** Make one more client for that person in the same project. Do not share a client ID and secret.

Two more features need more of the project. Each one is a switch in Settings, Events, and the browser opens once for each account when the user turns it on.

| Feature | Enable this API | Add these scopes |
| --- | --- | --- |
| Suggest guests from Google contacts | People API | `contacts.readonly`, `contacts.other.readonly`, `directory.readonly` |
| Rooms from your Workspace's list | Admin SDK API | `admin.directory.resource.calendar.readonly` |

## Sign in to iCloud

MyCal connects to iCloud directly, with the user's Apple Account and an app-specific password. It does not use the Apple Account's own password.

1. The Apple Account must have two-factor authentication. Apple gives app-specific passwords only then.
2. Open [account.apple.com](https://account.apple.com/account/manage), sign in, and choose **Sign-In and Security**, then **App-Specific Passwords**.
3. Make a password and name it "MyCal". Apple shows it one time.
4. In MyCal, click **Add an account** in the sidebar and choose **iCloud, with an app-specific password**. The user types the Apple Account's mail address and the app-specific password there.
5. MyCal shows the account's calendars. The user picks the ones to show.

What the user can meet:

- **The same calendars show twice.** The Mac's own Calendar app may show them too, under "This Mac" in MyCal. Hide one copy in the sidebar.
- **MyCal says that the password no longer works.** The password was revoked at Apple, or the Apple Account's password changed, which revokes every app-specific password. Make a new one and connect again.
- **To take the access away,** revoke the password named "MyCal" at account.apple.com, and remove the account in MyCal.

## Where things are in MyCal

| To do this                            | Go here                                                  |
| ------------------------------------- | -------------------------------------------------------- |
| Add or remove an account              | The sidebar, "Add an account"; or Settings, Accounts     |
| Change the Google project             | Settings, Accounts, Google project                       |
| Install the `mycal` command           | Settings, General, Install…                              |
| Report a problem                      | The Help menu: Copy Debug Info, then Report a Problem…   |
| Read about privacy and what is stored | The README: https://github.com/ahmedelgabri/MyCal#readme |
