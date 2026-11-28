# Checks with real accounts

The end-to-end tests run MyCal against stand-ins for Google, iCloud CalDAV and macOS Calendar. They cannot show that real Google, real macOS prompts and real calendars behave the same. This list is what to try by hand, once, with an account where a mistake is acceptable. Each line says what to do and what should happen.

Use a throwaway calendar for anything that writes. Delete what you created when you are done.

## Direct iCloud Calendar

Run this section only with approved scratch accounts and recipients. Earlier standalone probes confirmed discovery, ranged reads, conditional guest-free create, rename and delete, stale ETag refusal, and a single-occurrence rename. They also confirmed one iCloud-to-Google invitation and receipt of a Google-to-iCloud invitation. Those results and the user's report that it works are not signed-build results. The checks below remain open.

- [ ] **Connection:** create a MyCal app-specific password. Add the account in a signed build, verify owned and shared calendars, and confirm that an address outside `@icloud.com` works. Disconnect and confirm the local cache and credential are gone; revoke the password at Apple.
- [ ] **Revocation and reconnect:** revoke while MyCal runs. Confirm that cached events remain, a permission refusal does not look like a revoked password, and reconnect restores the same calendar selections only for the original principal.
- [ ] **Reads and reminders:** check an all-day event, a timed event across a clock change, rich notes, a meeting link, and a supported relative alarm. With the window closed, create an event far enough ahead to allow the background poll and check that its alert opens the right occurrence. Turn off notifications on a duplicate Mac calendar and check the result.
- [ ] **Sync:** verify external creation, edits out of range, deletions, manual refresh and sleep/wake. For calendars that advertise sync, confirm that iCloud accepts the saved token after a restart, that expired tokens cause a complete reread, and that removing a series removes all its instances. Compare the same dates on iCloud.com and MyCal.
- [ ] **Sync while the window has the focus:** keep the window in front for 30 minutes. Expected: iCloud answers each one-minute poll and does not refuse or slow down. Then change an event in Apple Calendar, switch to MyCal, and see the change within seconds.
- [ ] **Offline writes:** queue a guest-free single create, edit, and delete on a scratch calendar. Quit and reopen without a connection. Reconnect and check that each safe change appears once. Make an external edit, add a guest, or revoke permission before reconnecting and check that MyCal leaves the remote version intact and reports the refusal. If the write response is lost, confirm that MyCal reads back first: it sends an edit or delete again only when the event is unchanged, and never sends a create again. Create an event offline, delete it on another device before MyCal confirms it, and check that it does not come back. Check that meetings never queue.
- [ ] **Ordinary edits:** create, duplicate, drag, resize, rename and delete. Confirm that renaming leaves alarms and Apple fields alone; change a resource externally while an edit form is open and confirm that MyCal refuses the old edit. Undo a delete before it is sent. Change a location that has an Apple map pin and travel time. Confirm Calendar does not keep the old pin or travel details.
- [ ] **Recurrence:** create a series in a named time zone before a clock change. Edit and delete an instance, move an instance into and out of the viewed range, and edit the whole series. Confirm that unrelated exceptions and unsupported rules remain intact.
- [ ] **Imports and blocks:** import a guest-bearing file and a series with skipped dates. No guest should receive an invitation from the import. Make Busy and Details blocks in both directions between Google and direct iCloud; change and remove the originals.
- [ ] **Organizer scheduling:** on a scratch owned calendar that permits scheduling, create, rename, reschedule, add and remove guests, and cancel a single meeting. Inspect the attendee copy and any messages. Verify what happens to previous replies and confirm recurring organizer changes are not offered.
- [ ] **Attendee replies:** on a scratch owned calendar that permits replies, answer and re-answer all three ways for meetings organized by both Google and iCloud. Inspect the organizer's copy, both recurrence scopes, decline visibility, and calendar versus inbox delivery. A saved status alone is not enough.
- [ ] **Move and calendar properties:** on a server that advertises MOVE, verify that a conditional move between two calendars preserves a guest-free single event and rejects an existing destination. Check Apple calendar colors and default alarms before enabling server-side changes.

## Events

- [ ] **Repeat, new:** create an event with Repeat "Every week". Google Calendar shows a weekly series.
- [ ] **Repeat, custom:** create one with Custom, every 2 weeks, on Monday and Thursday, ending after 6 times. Google Calendar shows the same rule.
- [ ] **Repeat, monthly:** create one with Custom, months, "On the third Wednesday" (or what the day offers). Google Calendar shows that rule.
- [ ] **One occurrence:** drag one occurrence of a series and choose "This event". Only that one moves.
- [ ] **Whole series:** rename a series and choose "All events". Every occurrence has the new name.
- [ ] **Change the rule:** edit an occurrence, change Repeat, save. MyCal does not ask "This event or all events", and the whole series follows the new rule.
- [ ] **Stop repeating:** edit an occurrence, choose "Does not repeat", save. One event is left.
- [ ] **A rule MyCal cannot show:** in macOS Calendar make a series that repeats monthly on two weekdays, such as the first Monday and the first Tuesday. In MyCal the form shows "Custom, set elsewhere", and saving another change leaves the rule as it is.
- [ ] **Move between calendars:** move an event to another calendar of the same account. It keeps its guests and meeting link.
- [ ] **Only calendars on this Mac:** on a Mac where MyCal never asked for calendar access, in a downloaded build with no Google client: click "Not now", then "Connect calendars on this Mac". Wait 30 seconds before you click Allow in the macOS question. The calendars appear.
- [ ] **A link to an event:** in a signed, installed MyCal, make a link to an event with a tool that knows its IDs (such as the command-line tool, #146, once there is one), quit MyCal, and run `open '<link>'` in Terminal. MyCal starts on that event with its details open. Do it again with the window closed and with it open.
- [ ] **Places from Apple Maps:** in a signed, installed MyCal, open a new event and type a street of your town in Location. Places and their addresses drop down. Turn "Suggest places from Apple Maps" off in Settings, Events: only places of past events are left.
- [ ] **Book a room:** with a Workspace account that has a room calendar added in Google Calendar, make an event, type the room's name under Rooms, check that Free or Busy matches Google Calendar, and save. Google Calendar shows the room booked. Edit the event and take the room off: it is no longer booked.
- [ ] **A Workspace's rooms:** with a Workspace admin account, enable the Admin SDK API in the Google project, turn on "Rooms from your Workspace's list" in Settings, Events, and allow it in the browser. Rooms that you never added show under Rooms. With an account that is no admin, the same steps leave the rooms you added.
- [ ] **Google setup from Settings:** in Settings, Accounts, Google project, click "Change…", paste the client ID and secret of a real project, and click "Save and sign in". The browser opens at Google, and after the sign-in the account's calendars are offered.
- [ ] **A series on a Mac calendar:** repeat the first three checks on an iCloud calendar.
- [ ] **A block of a Mac event:** block an iCloud event on a Google calendar. Drag the event two times, then change its time and its calendar in the form, then drag it again. The block follows each time. Do the same with an occurrence of an iCloud series and "All events": the block follows that occurrence.
- [ ] **Block on two calendars at once:** "Block on…" an event, check a Google calendar as Busy and an iCloud calendar as Details, and save. One calendar shows "Busy", the other the title, place and notes. Open "Block on…" again: both are checked, each with its mode. Untick one and save: its block is gone and the other stays.

## Guests

- [ ] **Invite:** create an event with one of your own other addresses as guest and choose Send. The invitation arrives.
- [ ] **Do not send:** change the time and choose "Don't send". No mail arrives; the guest's calendar still shows the new time.
- [ ] **Answers stay:** accept as the guest, then remove another guest in MyCal. The first guest is still "Yes".
- [ ] **Delete:** delete the event and choose Send. The guest gets a cancellation.
- [ ] **An event someone else organizes:** an invitation from your other account cannot be dragged or edited in MyCal. With "Guests can modify event" on at the organizer, the popover says guests can change it in Google Calendar, and a try to drag says so too.
- [ ] **Answer an invitation:** answer Yes, Maybe and "No, with a note…" to an invitation from your other account. The organizer sees each answer and the note.

## Notifications

- [ ] **They reach the screen:** Settings > Notifications > "Send a test". A notification named MyCal shows. If not, "macOS settings" opens the place to allow it.
- [ ] **Before a call:** make an event with a Meet link that starts in three minutes, with no alert. One minute before the start a notification shows; its Join button opens the call.
- [ ] **Permission:** the first notification makes macOS ask whether MyCal may show notifications.
- [ ] **On time:** set an alert 1 minute before an event that starts in 3 minutes. The notification comes at that minute, not later.
- [ ] **Join:** an event with a Meet or Zoom link has a Join button on its notification; it opens the meeting.
- [ ] **Click:** a click on the notification opens MyCal on the event, with its details next to it.
- [ ] **No window:** close MyCal's window (it stays in the menu bar) and repeat "On time".
- [ ] **Mac calendar:** an event on an iCloud calendar with an alert notifies once from MyCal. If macOS Calendar also notifies, turn that calendar's notifications off in MyCal and check that MyCal stays quiet.

## Sync

- [ ] **A change elsewhere:** with MyCal open and untouched, add an event in Google Calendar on the web. It appears in MyCal within about a minute.
- [ ] **A change in macOS Calendar:** add an event to an iCloud calendar in Calendar. It appears in MyCal within seconds. Add a calendar there; it appears in MyCal's sidebar.
- [ ] **Without a connection:** turn Wi-Fi off, move an event, turn Wi-Fi on. The event is marked as not saved, then saved; Google Calendar shows the new time.
- [ ] **Signed out:** remove MyCal's access at [myaccount.google.com/connections](https://myaccount.google.com/connections). Within a minute or two MyCal shows "MyCal is signed out of …" above the calendar. "Sign in again" brings the account back.

## Blocks that follow their event

Do these before the engine runs against calendars that matter. They decide which answers count as "deleted" or "cancelled" in `src/main/engine/reads.ts`. Where an answer differs from what is written here, change the classification there and the test that records the answer, and treat the answer as unknown until then. Use scratch calendars and a scratch second account.

**Google**

- [ ] **Cancelled and deleted:** `GET` an occurrence that was cancelled, an event that was deleted, and an event whose organizer (the second account) cancelled it. Expected: `200` with `"status": "cancelled"`, or `410`. Note which, and whether a cancelled occurrence still carries `originalStartTime` and `iCalUID`.
- [ ] **Lost access:** share a calendar from the second account, read an event on it, then stop sharing. `GET` the event again. Expected: `404`, which MyCal treats as unknown, never as deleted. Make an event private and check what the other account sees.
- [ ] **Moved:** move an event to another calendar in Google Calendar. Check that it keeps its ID, and what `GET` on the old calendar returns. MyCal does not relink such a move: the block should be deleted only if the old calendar says cancelled.
- [ ] **A series moves:** block one occurrence of a weekly series, then move the whole series half an hour in Google Calendar. `GET` the old occurrence's ID. It must not read as cancelled (`200` with `"status": "cancelled"`) while the meetings go on; if it does, MyCal would delete the block, and `googleOriginalFacts` needs a fix first.
- [ ] **Versions:** `PATCH` and `DELETE` with an `If-Match` of an old `etag`. Expected: `412`.
- [ ] **Delete from MyCal:** delete a blocked event in MyCal: the event and its blocks go. Decline a whole series of which you accepted one occurrence separately, with blocks on both: only the declined occurrence's block goes.
- [ ] **Untag:** `PATCH` a block with its private extended properties set to `null`. Expected: the `mycal-*` keys are gone and the other keys stay. "Keep them" relies on this.
- [ ] **Who sees the tag:** on a calendar shared with the second account, check what the second account sees of the block's private extended properties, in Google Calendar and through the API. The tag holds no address, only hashes and IDs.

**iCloud**

- [ ] **Tag kept:** edit a block's title in Apple Calendar on the Mac and on iCloud.com. Check that every `X-MYCAL-*` property is still on the event. If one is gone, MyCal should treat the block as unmanaged and leave it alone.
- [ ] **Organizer cancels:** have the second account cancel a meeting the scratch account is invited to. Check what the attendee's resource looks like after the cancel (gone, or `STATUS:CANCELLED`).
- [ ] **Lost access:** stop sharing a calendar with the scratch account. Check whether `GET` on an event there gives a plain `404` while the calendar is still listed. If it does not, a `404` on a listed calendar means "deleted", and `originalFacts` in `providers/icloud/client.ts` can say so again (today it says unknown, so blocks of iCloud events deleted outside MyCal stay).
- [ ] **Who sees the tag:** share the block's calendar, and export it as `.ics`. Note whether the sharee and the export show the `X-MYCAL-*` properties.
- [ ] **No overwrite:** `PUT` with `If-None-Match: *` to a resource name that exists. Expected: `412`.

**MyCal**

- [ ] **Follow:** block a Google event on an iCloud calendar and an iCloud event on a Google calendar, both as Busy. Move each original in the provider's own app. Within about 5 minutes (iCloud) or 1 minute (Google), the block moves.
- [ ] **Cancel and decline:** have the organizer cancel a meeting that has a block. The block goes. Decline another; its block goes, and accepting again does not bring it back.
- [ ] **Two laptops:** make a Details block on one laptop and close it. Move the original on the other; the block follows from there.
- [ ] **Edit the block:** change a block's title in the provider's app. MyCal puts it back at the next check.
- [ ] **Guard:** block 12 events on a scratch calendar, then delete all 12 originals at once in the provider's app. MyCal asks before it deletes. "Keep them" leaves 12 plain events.
- [ ] **Remove an account:** remove an account that has a block of one of its events. MyCal asks, with Keep as the default.

## Suggestions and other calendars

- [ ] **Google contacts:** after the steps in the README (People API and three scopes), turn on "Suggest guests from Google contacts". The browser opens once per account. Typing a few letters of a contact's name in the guest field suggests them.
- [ ] **Contacts on this Mac:** turn on "Suggest guests from Contacts on this Mac". macOS asks for access once. A contact that is only on this Mac is suggested.
- [ ] **A colleague's calendar:** under People, type the address of someone whose calendar is shared with you. Their events show. Type someone whose calendar is not shared: only "Busy" shows.
- [ ] **A calendar from a link:** in Google Calendar, copy a calendar's "Secret address in iCal format" and add it with "Add an account", "A calendar from a link". Its events show, a series included, at the right local times.
- [ ] **Copies:** an invitation that is on two of your calendars shows as one stack in the week view, and as one bar with two stripes in the month view.

## The app itself

- [ ] **Newer release:** with an older release installed, start MyCal after a newer one is published. The line "A newer MyCal is out" shows; "See the release" opens its page. "Later" hides it.
- [ ] **Import to Google:** import an `.ics` file with a single event, a weekly series that leaves a day out, and an event with guests. The events are on the calendar, the series skips that day, no guest is on the copies and nobody got an email. Import the same file again: MyCal names all of them as already there. Choose "Import them again": each event is there twice.
- [ ] **Import to a calendar on this Mac:** the same file into an iCloud calendar. The series is there and skips the day it leaves out.
- [ ] **Open from Finder:** in a release build, right-click an `.ics` file → Open With → MyCal. MyCal comes to the front with the import dialog, also when it was not running.
- [ ] **Homebrew:** `HOMEBREW_GITHUB_API_TOKEN="$(gh auth token)" brew install --cask ahmedelgabri/tap/mycal` installs the newest release, and the app then shows the upgrade command when a newer one is out.
- [x] **Signed release:** download the DMG of a release made after the signing secrets were set. It opens without the "unverified developer" warning; `spctl --assess --type execute -vv /Applications/MyCal.app` says "Notarized Developer ID".
- [ ] **Permissions under the hardened runtime:** in that build, "Connect calendars on this Mac" still brings the macOS question and the calendars show; the same for Contacts in Settings.
- [x] **Keychain after an update:** install the next signed release over it. macOS does not ask for the login password again.
- [ ] **Year view:** press `Y`. Each day shows up to three dots, one per calendar color; scrolling goes on into the next year, and its dots appear when the scroll stops.
- [ ] **Command menu:** `⌘K`, type "next friday", press Enter. The view goes there. Type "contacts" and pick "Suggest guests from Contacts on this Mac": macOS asks for Contacts as from Settings; refuse, and Settings opens at the switch saying so. Type "mycal" and pick Install: macOS asks for your password.
- [ ] **Debug info:** Help > Copy Debug Info, paste it somewhere. It has no event title, calendar name or mail address.
- [ ] **⌘Q to the menu bar:** in a signed, installed MyCal, press `⌘Q`. The window closes and the Dock icon goes; the menu bar icon stays. Open MyCal from it: the window and the Dock icon are back. "Quit MyCal Completely" ends MyCal from each place: the menu bar icon's menu, the app menu and the Dock icon's menu.
- [ ] **Next event in the menu bar:** with an event later today, the menu bar icon shows "Title in N min", one minute less each minute. Its menu lists today's events; pick one: the window opens on it. Choose "Hide from menu bar" for that calendar: the title and the menu leave it out. Set Settings, General, Days in the menu to 3 days: the menu has a heading for each day with events, drawn by macOS as a section heading.
- [ ] **The mycal command:** in a signed, installed MyCal without Homebrew, Settings, General, click Install…: macOS asks for your password, and `mycal events` in a new Terminal lists today, each calendar's name on its color. Quit MyCal completely and run `mycal next`: MyCal starts in the menu bar, with no window, and answers. Remove… takes `mycal` away. Installed with Homebrew, the row says so and has no button.
- [ ] **Open at login:** turn on "Open at login, in the menu bar", log out and in. MyCal is in the menu bar with no window.
- [ ] **Undo a delete:** delete an event and click "Undo": it is back, and Google Calendar in the browser never lost it. Delete it again and quit MyCal within 5 seconds: the event is gone in Google Calendar.
- [ ] **Account flow, as the first run:** in a new profile, pick "Calendars on this Mac" and click Don't Allow in the macOS prompt. MyCal says where to allow it. Allow MyCal in System Settings and come back: the step moves on by itself to the calendars found. Do the same for Google with a project in Testing and an account that is no test user: MyCal shows Google's answer and "Sign in again".
- [ ] **Real sunrise and sunset:** in a signed build, turn on "Real sunrise and sunset" in Settings, Appearance. macOS asks for the location once, with MyCal's name. Allow it: the sky is dark after the real sunset, and MyCal is on in System Settings, Location Services. Start MyCal again: no question, and the sky is still right. Switch MyCal off and on there: the switch stays where you put it. Then switch it off and start MyCal: its switch is off and the sky is on its fixed hours. Turn it on in MyCal: macOS does not ask again, and MyCal says to allow it in Location Services, with a button that opens that page.
- [ ] **Sign-in without the calendars:** add a Google account and untick the box for Calendar on Google's page. MyCal does not add the account and says to tick the box. Sign in again with the box ticked: the account is added.
