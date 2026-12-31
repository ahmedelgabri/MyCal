# Security and privacy

## What MyCal can do

- **Your calendars:** MyCal does not request access to macOS Calendars. It connects directly to Google and iCloud. Where the account permits it, MyCal can read, create, change, move and delete events and answer invitations. Calendar links are read-only. From Google it also reads your address, to show which account is which. Google emails the organizer when you answer an invitation. MyCal is under active development: use it with accounts where a mistake is acceptable.
- **Your contacts:** MyCal asks for access to Contacts on this Mac during onboarding. It searches them locally when you type a guest and does not save a copy. You can change access in **System Settings → Privacy & Security → Contacts**. At Google sign-in, MyCal asks to read your contacts, other people you have emailed and your Workspace directory, including rooms. It cannot change your contacts or directory.
- **Your location:** If you turn on **Real sunrise and sunset**, MyCal stores your approximate location on this Mac, rounded to one decimal place.

## What is stored on your Mac

MyCal keeps its data in `~/Library/Application Support/MyCal/`. These are the main files; [Architecture](ARCHITECTURE.md#what-is-stored-where) has the full table.

- `accounts.json` and `google-client.json`: your account addresses, Google tokens, iCloud app-specific passwords and Google client. The tokens, passwords and client are encrypted with the key in your Keychain.
- `events.db`: the events of your Google and iCloud calendars and of the people you added, with titles, places, descriptions and guests. With Google Contacts access, it also stores names and email addresses for suggestions. Signing in again without Contacts access or removing the account deletes its cached contacts. **The event database is not encrypted.** MyCal encrypts private calendar URLs, but anyone who can read this SQLite file or a backup can read your events.
- `calendars.json`: the names, colors and account addresses of your calendars, for the `mycal` command.
- `blocks.json`: local links between subscribed events and their blocks, plus older account links awaiting migration. MyCal ignores links to former Mac calendars. It does not delete the events.
- `problems.log`: the last 50 problems MyCal ran into, for the debug info.

## What leaves your Mac

- **To Google:** sign-in, calendar, contact and room requests at `accounts.google.com`, `oauth2.googleapis.com`, `www.googleapis.com`, `people.googleapis.com` and `admin.googleapis.com`. Sign-in happens in your browser, not inside MyCal.
- **To Apple's calendar servers,** for an iCloud account: the app-specific password and calendar requests, over HTTPS.
- **To the server of a calendar's link:** the request for that link, and nothing else.
- **To GitHub Releases:** MyCal requests a public list of releases and downloads the new app when an update is available. These requests need no GitHub credentials and include no calendar or account data. Turn off **Settings → General → Check for updates automatically** to stop automatic requests. **Check for Updates…** and **Check now** still contact GitHub.
- **To Apple Maps:** what you type in an event's location, from three letters on, to suggest places. "Suggest places from Apple Maps" in Settings, Events turns it off.
- MyCal has no server, no analytics, no crash reports and no telemetry. Links in events open in your browser or mail app. Event descriptions come from other people, so MyCal shows them as text only and loads nothing from them.

## What a block stores

A **Busy** block shows the time and the title “Busy”. It does not copy the original title, location, notes or guests. **Details** copies the original title, location and notes, but not guests.

When both calendars are connected directly through Google or iCloud, MyCal also writes a tag to the destination calendar in both modes. It contains the original event ID and version, the block mode and, for a recurring event, the series ID and original start time of the occurrence. MyCal stores hashes of the source calendar ID and the event’s unique identifier (UID). A hash hides the original value, but someone who knows a possible value can check whether it matches.

Google stores the tag in private extended properties. On iCloud, the tag is part of the calendar entry as `X-MYCAL-*` properties. Treat these identifiers as potentially visible to people who can read or export the destination calendar. **Busy** controls which event details MyCal copies. It does not change the calendar’s sharing permissions.

For an event from a calendar link, MyCal keeps the link between the two events on this Mac instead of writing a tag.

## Removing MyCal and its access

1. Remove MyCal's access at Google: [myaccount.google.com/connections](https://myaccount.google.com/connections). When you remove an account inside MyCal, that only deletes the token from your Mac; it does not tell Google.
2. For iCloud, revoke MyCal's app-specific password in your Apple Account.
3. Delete `~/Library/Application Support/MyCal/`.
4. In Keychain Access, delete "MyCal Safe Storage".
5. In **System Settings → Privacy & Security**, revoke any permissions you granted MyCal, including Contacts and Location Services.
6. Delete the Google Cloud project, if you made it only for MyCal.

To report a security problem, follow the [private reporting instructions](../SECURITY.md).
