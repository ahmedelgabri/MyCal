---
name: mycal
description: Read the user's calendar with the `mycal` command of MyCal, a macOS calendar app (events, the next event, the calendars, open an event), and help the user set MyCal up, with a Google Cloud project for Google and an app-specific password for iCloud.
---

# MyCal

MyCal is a calendar app for macOS. It shows Google and iCloud calendars in one window, and it has a command, `mycal`, that reads what the app holds. Use this guide to read the user's calendar, and to help the user set MyCal up.

## Start here for setup

Before running any command or opening a page, ask: **Which calendars would you like to connect: Google Calendar, iCloud Calendar, or both?** Wait for the answer.

Guide one step at a time. Wait for confirmation before moving on. For both, ask which to do first and finish it before starting the other from **Add an account** in the sidebar. For iCloud alone, skip all Google and CLI checks. Setup does not require the `mycal` command.

MyCal connects to providers directly. If the user previously used **Calendars on this Mac**, check which accounts already appear in the sidebar before adding one. Do not ask for macOS Calendars access. See [Upgrading to MyCal 2](https://github.com/ahmedelgabri/MyCal/blob/main/docs/USAGE.md#upgrading-to-mycal-2).

macOS may ask for Contacts access during onboarding. It lets MyCal suggest guests from this Mac. The user can decline and continue, then change access in **System Settings → Privacy & Security → Contacts**.

## Rules

- **`mycal` only reads.** It cannot create, change or delete an event. To change the calendar, tell the user what to do in MyCal.
- **Never ask the user to give you a secret.** The user enters the Google client ID and secret or the iCloud app-specific password directly in MyCal. Never request credentials in chat, read the clipboard or downloaded credentials, or save secrets. The user handles sign-in and consent in the browser.
- **Ask for JSON.** Use `--json` and read the fields. The table that `mycal` prints without it is for people.
- **The answer is what MyCal holds.** It is as fresh as the last sync, which runs each minute. Do not add `--refresh` unless the user needs the newest state.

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
- **`--calendar ID`** keeps only the events of one calendar. **`--skip-calendar ID`** leaves out the events of one calendar. Give either again for more. The IDs are the `calendarId` values of `mycal calendars --json`, such as `95764d6f61`.
- **`--refresh`** asks the accounts for changes first. **`--timeout S`** sets how long to wait for MyCal, in seconds; the default is 10.

### What the JSON holds

`mycal events --json` prints `{ "version": 2, "events": [...] }`, and `mycal next --json` prints `{ "version": 2, "next": {...} }` with one such event or `null`.

| Field | What it is |
| --- | --- |
| `title` | The title |
| `start`, `end` | An instant with the Mac's offset, such as `2026-12-07T09:00:00+01:00`. For an all-day event, a date; `end` is the day after the last day |
| `allDay` | `true` for an all-day event |
| `calendar` | The name of the calendar |
| `location` | The place, when the event has one |
| `meeting` | The link to join the call, when the event has one |
| `link` | A `mycal://` link for `mycal open` |
| `calendarId`, `id` | The IDs of the calendar and of the event |
| `color`, `calendarColor` | The colors MyCal shows, such as `#3b78e7` |

`mycal calendars --json` prints `{ "version": 2, "calendars": [...] }`, each with `calendarId`, `title`, `color` and, for a calendar of an account, `account`.

### Exit codes

| Code | Meaning                                       | What to do                                  |
| ---- | --------------------------------------------- | ------------------------------------------- |
| 0    | It worked                                     | Read standard output                        |
| 1    | Wrong arguments, or MyCal refused the request | Read standard error and correct the command |
| 2    | MyCal could not be reached or started         | Ask the user to open MyCal, then try again  |

## Set up Google

### Choose the setup path

1. Check for the Google Cloud CLI with `command -v gcloud`. If it is missing, explain that it can create the project and enable the APIs. **Ask before installing it.** If the user agrees, follow [Google's installation instructions](https://cloud.google.com/sdk/docs/install) for their Mac and check again. If they decline, you lack terminal access, or installation fails, use the manual steps below.
2. With the CLI, run `gcloud auth list --filter=status:ACTIVE --format='value(account)'`. Confirm that this is the account the user wants to manage the project. If sign-in is needed, ask before running `gcloud auth login`. The user signs in in the browser. Confirm the active account again. If unavailable, continue manually.
3. Ask whether to use an existing project or create one. Confirm its project ID, not its display name. Do not change the default project or enable billing.

### Prepare the project

**With gcloud:** Explain each change and get approval first. Replace `PROJECT_ID` with the confirmed ID. For a new project, agree on a globally unique ID and run:

```sh
gcloud projects create PROJECT_ID --name=MyCal
```

For both new and existing projects, enable the three APIs:

```sh
gcloud services enable calendar-json.googleapis.com people.googleapis.com admin.googleapis.com --project=PROJECT_ID
```

If a command fails, explain the error and resume manually at the unfinished step. Do not create a second project.

**Manually:** Help the user [create a project](https://console.cloud.google.com/projectcreate) or select an existing one. Guide them to enable the [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com), [People API](https://console.cloud.google.com/apis/library/people.googleapis.com) and [Admin SDK API](https://console.cloud.google.com/apis/library/admin.googleapis.com) one at a time.

For every API and Auth Platform link, append `?project=PROJECT_ID` using the actual ID. Ask the user to confirm the selected project.

### Finish in the browser and MyCal

1. In [Google Auth Platform](https://console.cloud.google.com/auth/overview), choose **Get started** for a new project. Use **MyCal** for the name, the user's support and contact email addresses, and **External** for the audience.
2. In [Data Access](https://console.cloud.google.com/auth/scopes), add and save these scopes. Google may list `email` as `https://www.googleapis.com/auth/userinfo.email`.

   ```text
   openid
   email
   https://www.googleapis.com/auth/calendar
   https://www.googleapis.com/auth/contacts.readonly
   https://www.googleapis.com/auth/contacts.other.readonly
   https://www.googleapis.com/auth/directory.readonly
   https://www.googleapis.com/auth/admin.directory.resource.calendar.readonly
   ```

3. In [Audience](https://console.cloud.google.com/auth/audience), explain **Publish app** for a personal project. If the user stays in testing, add their accounts under **Test users**. They will need to sign in again after seven days.
4. If they do not have a desktop client, guide them to [create a client](https://console.cloud.google.com/auth/clients/create) of type **Desktop app**.
5. In MyCal, choose **Google, signed in from MyCal**. If prompted, choose **I have a client ID**, paste both values directly into MyCal and click **Save and sign in**. For an existing connection, add the same Google account again to grant new permissions.
6. In the browser, have the user check the account and project. If Google warns that the app is unverified, use **Advanced** only for a project they recognize. Review the permissions and choose **Select all** for calendars, guest suggestions and rooms. Contacts and directories are read-only. Personal Gmail users do not need admin rights. Without a Workspace directory, MyCal suggests room calendars the user added.
7. Have the user select calendars, click **Show** and confirm they appear in MyCal.

## Sign in to iCloud

MyCal connects to iCloud directly, with the user's Apple Account and an app-specific password. It does not use the Apple Account's own password.

1. The Apple Account must have two-factor authentication. Apple gives app-specific passwords only then.
2. Open [account.apple.com](https://account.apple.com/account/manage), sign in, and choose **Sign-In and Security**, then **App-Specific Passwords**.
3. Make a password and name it "MyCal". Apple shows it one time.
4. In MyCal, at **Where are your calendars?**, choose **iCloud, with an app-specific password**. This is the first dialog of a new MyCal; later, **Add an account** in the sidebar opens it. The user enters their Apple Account email and the app-specific password directly in MyCal and clicks **Connect to iCloud**.
5. Have the user select calendars, click **Show** and confirm they appear in MyCal.

What the user can meet:

- **MyCal says that the password no longer works.** The password was revoked at Apple, or the Apple Account's password changed, which revokes every app-specific password. Make a new one and connect again.
- **To take the access away,** revoke the password named "MyCal" at account.apple.com, and remove the account in MyCal.

## More help

- **To report a problem,** the user chooses Copy Debug Info in the Help menu, then Report a Problem…. The info holds no events, calendar names or addresses.
- **What MyCal stores and what leaves the Mac** is in the privacy guide: https://github.com/ahmedelgabri/MyCal/blob/main/docs/PRIVACY.md
