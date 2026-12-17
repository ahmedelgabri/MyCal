# Checks with real accounts

The end-to-end tests run MyCal against stand-ins for Google, iCloud CalDAV and macOS Calendar. They cannot show that real Google, real iCloud and real macOS prompts behave the same. This list is what to try by hand. Each check has one action and one expected result. The sections are in the order of one sitting: each section uses what the sections before it set up.

## Before you start

Have these ready:

- A Mac where a mistake is acceptable, with Homebrew and the `gh` command.
- The DMG of the newest signed release. Do all checks in the signed, installed MyCal unless a check says otherwise.
- A Google Cloud project with a client ID and a client secret.
- A scratch Google account with two scratch calendars, and a second Google account. Call them A and B.
- A scratch iCloud account with two scratch calendars, and a second iCloud account.
- A phone with the scratch iCloud account in its Calendar app.
- A browser with Google Calendar and iCloud.com open.
- A tool that sends HTTP requests with your own tokens, such as `curl`, for the section "Blocks: what the providers answer".

Write only to the scratch calendars. Delete what you created when you are done. Revoke the app-specific passwords at Apple.

## Install and first run

Needs: the DMG, Homebrew, the Google Cloud project, Google account A.

- [ ] **Newer release:** with an older release installed through Homebrew, start MyCal after a newer release is published. The line "A newer MyCal is out" shows the upgrade command.
- [ ] **Guided setup:** try the onboarding prompt and `mycal skill show`. Both ask which provider to set up before running commands. iCloud alone skips Google. For both, finish one account before starting the other. The agent never requests credentials.
- [ ] **Google with gcloud:** start signed out. Confirm the agent asks before sign-in, project creation and API changes. Verify all three APIs in that project. Create the desktop client in the browser and connect in MyCal.
- [ ] **Google without gcloud:** decline installation. Follow the project and API links manually. Check the project on each page and finish sign-in.
- [ ] **Existing Google account:** enable the APIs and add the scopes in the existing project. Sign in again through Add an account. Check that the account appears once and guest suggestions work.
- [ ] **Google setup from Settings:** in Settings, Accounts, Google project, click "Change…", paste the client ID and secret, and click "Save and sign in". The browser opens at Google. After the sign-in, MyCal offers the account's calendars.
- [ ] **Sign-in without the calendars:** add a Google account and untick the box for Calendar on Google's page. MyCal does not add the account and says to tick the box.
- [ ] **Sign-in with the calendars:** sign in again with the box ticked. MyCal adds the account.
- [ ] **An account that is no test user:** in a new profile, sign in to Google with a project in Testing and an account that is no test user. MyCal shows Google's answer and "Sign in again".
- [ ] **Open at login:** turn on "Open at login, in the menu bar", log out and log in. MyCal is in the menu bar with no window.

## Google: events and series

Needs: Google account A in MyCal, its two scratch calendars, Google Calendar in the browser.

- [ ] **Repeat, new:** create an event with Repeat "Every week". Google Calendar shows a weekly series.
- [ ] **Repeat, custom:** create an event with Custom, every 2 weeks, on Monday and Thursday, ending after 6 times. Google Calendar shows the same rule.
- [ ] **Repeat, monthly:** create an event with Custom, months, "On the third Wednesday" (or what the day offers). Google Calendar shows that rule.
- [ ] **One occurrence:** drag one occurrence of a series and choose "This event". Only that occurrence moves.
- [ ] **Whole series:** rename a series and choose "All events". Each occurrence has the new name.
- [ ] **Change the rule:** edit an occurrence, change Repeat, and save. MyCal does not ask "This event or all events", and the whole series follows the new rule.
- [ ] **Stop repeating:** edit an occurrence, choose "Does not repeat", and save. One event is left.

## Google: guests and invitations

Needs: Google accounts A and B, the mailbox of each.

- [ ] **Invite:** as A, create an event with B as guest and choose Send. The invitation arrives.
- [ ] **Do not send:** change the time and choose "Don't send". No mail arrives. B's calendar shows the new time.
- [ ] **Answers stay:** accept as B, then remove another guest in MyCal. B is still "Yes".
- [ ] **Move between calendars:** move an event with a guest and a meeting link to another calendar of the same account. It keeps its guests and its meeting link.
- [ ] **Delete:** delete the event and choose Send. B gets a cancellation.
- [ ] **An event someone else organizes:** as B, invite A. In MyCal, A cannot drag or edit the event.
- [ ] **Guests can modify:** turn on "Guests can modify event" at the organizer. The popover says that guests can change the event in Google Calendar. A try to drag says the same.
- [ ] **Answer an invitation:** answer Yes, then Maybe, then "No, with a note…" to an invitation from B. B sees each answer and the note.

## Direct iCloud: connection and sync

Needs: the scratch iCloud account, an app-specific password for MyCal, iCloud.com in the browser, the phone.

Probes made with scripts outside MyCal confirmed these: discovery, ranged reads, a conditional create, rename and delete of an event without guests, the refusal of an old ETag, the rename of one occurrence, one invitation from iCloud to Google, and the receipt of one invitation from Google to iCloud. No check in this section or the next was done in a signed build.

- [ ] **Add the account:** create an app-specific password and add the account. Its own calendars and the calendars shared with it show.
- [ ] **Another address:** add an Apple Account whose address is not at `@icloud.com`. It connects.
- [ ] **Revoked password:** revoke the password at Apple while MyCal runs. The stored events stay, and MyCal says that the password no longer works.
- [ ] **Reconnect:** connect again with a new password. The same calendars are shown and hidden as before.
- [ ] **Reconnect with another account:** in the reconnect step, give the second iCloud account. MyCal refuses it.
- [ ] **Permission refusal:** change an event on a calendar that is shared with you as read-only. MyCal reports a refusal and does not say that the password is revoked.
- [ ] **Disconnect:** remove the account. Its stored events and its password are gone from this Mac. Then add it again for the next sections.
- [ ] **All-day event:** make an all-day event on iCloud.com. MyCal shows it on the same day.
- [ ] **Clock change:** make a timed event on the day after a clock change. MyCal shows the same local time as iCloud.com.
- [ ] **Notes and link:** make an event with formatted notes and a meeting link. MyCal shows the notes and the link.
- [ ] **Alert:** make an event with an alert 10 minutes before. MyCal notifies at that time.
- [ ] **Alert with no window:** close the window. On the phone, make an event with an alert that starts in 15 minutes. The notification shows, and a click opens that event.
- [ ] **A change out of range:** on iCloud.com, change an event in a month that MyCal does not show. Go to that month. MyCal shows the change.
- [ ] **A delete elsewhere:** delete an event on iCloud.com. It goes from MyCal.
- [ ] **A series removed:** delete a whole series on iCloud.com. All its occurrences go from MyCal.
- [ ] **Refresh by hand:** change an event on iCloud.com and press `⌘R`. The change shows.
- [ ] **Saved sync token:** restart MyCal and change one event on iCloud.com. The change shows, and iCloud accepts the saved token.
- [ ] **Expired sync token:** leave MyCal closed until iCloud refuses the token. MyCal reads the calendar again in full and shows the same events as iCloud.com.
- [ ] **Compare:** compare one week with many events on iCloud.com and in MyCal. They show the same events.

## Direct iCloud: writes, series and scheduling

Needs: the section before, the second iCloud account, Google account B for mixed meetings, Apple Calendar on the Mac or the phone.

- [ ] **Ordinary edits:** create, duplicate, drag, resize, rename and delete an event. iCloud.com shows each change.
- [ ] **Rename keeps the rest:** rename an event that has an alarm made in Apple Calendar. The alarm and the other Apple fields stay.
- [ ] **A change during an edit:** open the edit form, change the event on iCloud.com, then save in MyCal. MyCal refuses the old edit.
- [ ] **Map pin:** change the location of an event that has an Apple map pin and travel time. Apple Calendar does not keep the old pin or the old travel time.
- [ ] **Undo a delete:** on a Google and on an iCloud calendar, delete an event and click "Undo". The event is back, and the provider's web calendar never lost it.
- [ ] **A delete that is not undone:** delete the event again and quit MyCal within 5 seconds. The event is gone at the provider.
- [ ] **Offline writes:** without a connection, create, edit and delete events without guests. Quit, reopen, then connect. Each change appears one time on iCloud.com.
- [ ] **Offline, changed elsewhere:** edit an event offline, change it on iCloud.com, then connect. iCloud keeps its version, and MyCal reports the refusal.
- [ ] **Offline, guest added elsewhere:** edit an event offline, add a guest to it on iCloud.com, then connect. iCloud keeps its version, and MyCal reports the refusal.
- [ ] **Offline, permission removed:** edit an event offline on a shared calendar, make the share read-only, then connect. MyCal reports the refusal.
- [ ] **Lost answer:** cut the connection immediately after a save, so that the answer is lost. After the connection returns, each edit and delete is there one time, and no create is there twice.
- [ ] **Created offline, deleted elsewhere:** create an event offline. Delete it on another device before MyCal confirms it. It does not come back.
- [ ] **Meetings do not queue:** without a connection, change an event that has guests. MyCal does not queue the change.
- [ ] **A series across a clock change:** create a weekly series in a named time zone that starts before a clock change. The occurrences after the change are at the same local time.
- [ ] **Edit one occurrence:** rename one occurrence. Only that occurrence changes on iCloud.com.
- [ ] **Delete one occurrence:** delete one occurrence. The other occurrences stay.
- [ ] **Move an occurrence out of view:** move one occurrence to a week that is not shown, then back. It shows one time, at the right place.
- [ ] **Edit the whole series:** rename the series with "All events". The changed occurrence and the deleted occurrence stay as they were.
- [ ] **A rule MyCal cannot show:** change an event of a series with a rule that MyCal's form cannot show. The rule on iCloud.com is the same after the save.
- [ ] **Organizer, create:** on a calendar that permits scheduling, create a meeting with one guest. The guest gets the invitation.
- [ ] **Organizer, rename and reschedule:** rename the meeting, then change its time. The guest's copy shows each change.
- [ ] **Organizer, guests:** add a second guest, then remove the first. The first guest gets a cancellation.
- [ ] **Organizer, earlier answers:** let the guest accept, then change the time. Note what happens to the answer.
- [ ] **Organizer, cancel:** delete the meeting. The guest gets a cancellation.
- [ ] **Organizer, series:** open a recurring meeting that you organize. MyCal does not offer organizer changes for it.
- [ ] **Answer, organizer on Google:** answer Yes, then Maybe, then No to a meeting that B organizes. B's copy shows each answer.
- [ ] **Answer, organizer on iCloud:** do the same for a meeting that the second iCloud account organizes. The organizer's copy shows each answer.
- [ ] **Answer, a series:** answer for one occurrence, then for the whole series. The organizer's copy shows each scope.
- [ ] **Decline:** decline a meeting. Note whether the event stays visible and whether the organizer gets the answer in the calendar or in the inbox.
- [ ] **Move between calendars:** move an event without guests between the two scratch calendars. It is on the new calendar with the same content, and not on the old one.
- [ ] **Move to a taken place:** move an event to a calendar that already has a resource with the same name. iCloud refuses, and both events stay.
- [ ] **Calendar properties:** note the colors and default alarms that iCloud gives for each calendar. Compare them with Apple Calendar before MyCal changes them on the server.

## Sync

Needs: Google account A and the scratch iCloud account in MyCal, the browser, the phone.

- [ ] **A change in Google:** with MyCal open and untouched, add an event in Google Calendar in the browser. It appears in MyCal within about a minute.
- [ ] **A change in iCloud:** with MyCal in the background, add an event on iCloud.com. It appears in MyCal within about five minutes.
- [ ] **Sync on focus, Google:** leave MyCal in the background for 10 minutes. Change an event in Google Calendar and click MyCal's window. The change shows within a few seconds, without `⌘R`.
- [ ] **Sync on focus, iCloud:** leave MyCal in the background for 10 minutes. Change an event in the phone's Calendar app and click MyCal's window. The change shows within a few seconds, without `⌘R`.
- [ ] **Many switches:** switch to MyCal and away 10 times in one minute. Google and iCloud refuse no request, and MyCal shows no sync error.
- [ ] **Window in front for 30 minutes:** keep the window in front for 30 minutes. iCloud answers each one-minute poll and does not refuse or become slower.
- [ ] **Without a connection:** turn Wi-Fi off, move a Google event, and turn Wi-Fi on. MyCal marks the event as not saved, then as saved. Google Calendar shows the new time.
- [ ] **Sleep and wake:** put the Mac to sleep, change an event at each provider, and wake the Mac. Both changes show.
- [ ] **Signed out:** remove MyCal's access at [myaccount.google.com/connections](https://myaccount.google.com/connections). Within about two minutes MyCal shows "MyCal is signed out of …" above the calendar.
- [ ] **Sign in again:** click "Sign in again". The account is back.

## Blocks: what the providers answer

Needs: the HTTP tool with tokens for Google accounts A and B and for both iCloud accounts, the scratch calendars. Only the checks that name a block need MyCal.

Do these before the block engine runs against calendars that matter. The answers decide what counts as "deleted" or "cancelled" in `src/main/engine/reads.ts`. Write each answer on its "Answer:" line. Where an answer differs from the expected one, change the classification and the test that records the answer. Treat the answer as unknown until then.

**Google**

- [ ] **Cancelled occurrence:** cancel one occurrence of a series, then `GET` its ID. Expected: `200` with `"status": "cancelled"`, or `410`. Note which, and whether the answer has `originalStartTime` and `iCalUID`.
  - Answer:
- [ ] **Deleted event:** delete a single event, then `GET` its ID. Expected: `200` with `"status": "cancelled"`, or `410`.
  - Answer:
- [ ] **Cancelled by the organizer:** as B, cancel a meeting that A is invited to. As A, `GET` the event. Expected: `200` with `"status": "cancelled"`, or `410`.
  - Answer:
- [ ] **Whole series deleted:** block one occurrence of a weekly series, then delete the whole series in Google Calendar. `GET` the occurrence's ID and the series' ID. Note for each: `200` with `"status": "cancelled"`, `404` or `410`. MyCal removes the block only for `200` with `"status": "cancelled"`.
  - Answer:
- [ ] **Lost access:** share a calendar from B, read an event on it as A, then stop the share. `GET` the event again as A. Expected: `404`, which MyCal treats as unknown and not as deleted.
  - Answer:
- [ ] **Private event:** as B, make an event on the shared calendar private. Note what A's `GET` shows.
  - Answer:
- [ ] **Moved:** move an event to another calendar in Google Calendar. Note whether it keeps its ID and what `GET` on the old calendar answers. MyCal must delete the block only if the old calendar says cancelled.
  - Answer:
- [ ] **A series moves:** block one occurrence of a weekly series, then move the whole series by half an hour in Google Calendar. `GET` the old occurrence's ID. Expected: not `200` with `"status": "cancelled"`. If it is, MyCal deletes the block while the meetings continue, and `googleOriginalFacts` needs a fix first.
  - Answer:
- [ ] **Old version, change:** `PATCH` an event with an `If-Match` of an old `etag`. Expected: `412`.
  - Answer:
- [ ] **Old version, delete:** `DELETE` an event with an `If-Match` of an old `etag`. Expected: `412`.
  - Answer:
- [ ] **Untag:** `PATCH` a block with its private extended properties set to `null`. Expected: the `mycal-*` keys are gone and the other keys stay. "Keep them" relies on this.
  - Answer:
- [ ] **Who sees the tag:** put a block on a calendar that is shared with B. Note what B sees of the block's private extended properties, in Google Calendar and through the API.
  - Answer:

**iCloud**

- [ ] **Tag kept, Mac:** edit a block's title in Apple Calendar on the Mac. Expected: each `X-MYCAL-*` property is still on the event.
  - Answer:
- [ ] **Tag kept, iCloud.com:** edit a block's title on iCloud.com. Expected: each `X-MYCAL-*` property is still on the event.
  - Answer:
- [ ] **Tag kept, iPhone:** edit a block's title in the Calendar app on the phone. Expected: each `X-MYCAL-*` property is still on the event. If one is gone, MyCal stops following that block.
  - Answer:
- [ ] **Organizer cancels:** as the second account, cancel a meeting that the scratch account is invited to. Note what the attendee's resource is after that: gone, or `STATUS:CANCELLED`.
  - Answer:
- [ ] **Lost access:** stop the share of a calendar with the scratch account. Note whether `GET` on an event there gives a plain `404` while the calendar is still listed. If it does not, `originalFacts` in `providers/icloud/client.ts` can read a `404` on a listed calendar as deleted. Today it reads it as unknown, so a block stays when its iCloud event is deleted outside MyCal.
  - Answer:
- [ ] **Who sees the tag, share:** share the block's calendar with the second account. Note whether that account sees the `X-MYCAL-*` properties.
  - Answer:
- [ ] **Who sees the tag, export:** export the block's calendar as `.ics`. Note whether the file has the `X-MYCAL-*` properties.
  - Answer:
- [ ] **No overwrite:** `PUT` with `If-None-Match: *` to a resource name that exists. Expected: `412`.
  - Answer:
- [ ] **Old ETag, change:** read a block's ETag, edit the block in Apple Calendar, then `PUT` with `If-Match` and the old ETag. Expected: `412`, and the edit from Apple Calendar stays.
  - Answer:
- [ ] **Old ETag, delete:** do the same with `DELETE`. Expected: `412`, and the event stays.
  - Answer:

## Blocks: MyCal follows

Needs: Google account A and the scratch iCloud account in MyCal, account B, a second laptop with MyCal for one check.

- [ ] **Block on two calendars:** open "Block on…" for an event, check a Google calendar as Busy and an iCloud calendar as Details, and save. One calendar shows "Busy". The other shows the title, the place and the notes.
- [ ] **The dialog remembers:** open "Block on…" again. Both calendars are checked, each with its mode.
- [ ] **Untick one:** untick one calendar and save. Its block is gone and the other block stays.
- [ ] **Follow, Google to iCloud:** block a Google event on an iCloud calendar as Busy. Move the original in Google Calendar. The block moves within about 1 minute.
- [ ] **Follow, iCloud to Google:** block an iCloud event on a Google calendar as Busy. Move the original in Apple Calendar. The block moves within about 5 minutes.
- [ ] **Organizer cancels:** as B, cancel a meeting that has a block. The block goes.
- [ ] **Decline:** decline a meeting that has a block. The block goes, and it does not come back when you accept again.
- [ ] **Delete in MyCal:** delete a blocked event in MyCal. The event and its blocks go.
- [ ] **Decline a series:** accept one occurrence of a series on its own, block that occurrence and one more, then decline the whole series. Only the block of the declined occurrence goes.
- [ ] **Whole series deleted:** after the probe "Whole series deleted", wait for MyCal's next check. Note whether the block of the occurrence goes. If it stays, `googleOriginalFacts` does not see this delete.
  - Answer:
- [ ] **iCloud, one occurrence deleted:** block two occurrences of an iCloud series. Delete one of the two in Apple Calendar. Its block goes and the other block stays.
- [ ] **iCloud, a series moves:** move that whole series by half an hour in Apple Calendar. The block that is left stays.
- [ ] **Two laptops:** make a Details block on one laptop and close MyCal there. Move the original on the other laptop. The block follows from there.
- [ ] **Edit the block:** change a block's title in the provider's app. MyCal puts the title back at the next check.
- [ ] **Guard:** block 12 events on a scratch calendar, then delete all 12 originals together in the provider's app. MyCal asks before it deletes.
- [ ] **Keep them:** answer "Keep them". 12 plain events stay.
- [ ] **Remove an account:** remove an account that has a block of one of its events. MyCal asks, with Keep as the default.

## Notifications

Needs: Google account A in MyCal, a Mac where MyCal has not asked for notifications yet.

- [ ] **Permission:** send the first notification with Settings > Notifications > "Send a test". macOS asks whether MyCal may show notifications.
- [ ] **They reach the screen:** allow it and click "Send a test" again. A notification named MyCal shows. If it does not, "macOS settings" opens the place to allow it.
- [ ] **On time:** set an alert 1 minute before an event that starts in 3 minutes. The notification comes at that minute.
- [ ] **Before a call:** make an event with a Meet link that starts in 3 minutes, with no alert. One minute before the start a notification shows, and its Join button opens the call. Do it one more time with a Zoom link.
- [ ] **Click:** click a notification. MyCal opens on the event, with its details next to it.
- [ ] **No window:** close MyCal's window and do "On time" again. The notification comes at that minute.

## Menu bar, `⌘Q` and the `mycal` command

Needs: the signed MyCal installed without Homebrew, an event later today, Terminal.

- [ ] **`⌘Q`:** press `⌘Q`. The window closes and the Dock icon goes. The menu bar icon stays.
- [ ] **Open from the menu bar:** open MyCal from the menu bar icon. The window and the Dock icon are back.
- [ ] **Quit completely:** choose "Quit MyCal Completely" from the menu bar icon's menu, then from the app menu, then from the Dock icon's menu. Each one ends MyCal.
- [ ] **Next event:** with an event later today, look at the menu bar icon. It shows "Title in N min", one minute less each minute.
- [ ] **Today's events:** open the icon's menu and pick an event. The window opens on that event.
- [ ] **Hide from menu bar:** choose "Hide from menu bar" for that calendar in the sidebar. The title and the menu leave its events out.
- [ ] **Days in the menu:** set Settings, General, "Days in the menu" to 3 days. The menu has a heading for each day with events, and macOS draws it as a section heading.
- [ ] **Install the command:** in Settings, General, click "Install…". macOS asks for your password.
- [ ] **Install from the command menu:** click "Remove…", press `⌘K`, type "mycal" and pick Install. macOS asks for your password.
- [ ] **`mycal events`:** run `mycal events` in a new Terminal window. It lists today's events, each calendar's name on its color.
- [ ] **`mycal next` with MyCal quit:** quit MyCal completely and run `mycal next`. MyCal starts in the menu bar with no window, and the command answers.
- [ ] **`mycal next` after login:** with "Open at login" on, log out and log in, then run `mycal next` immediately. It answers within a few seconds with the right event.
- [ ] **`mycal open`:** run `mycal events --json`, copy the `link` of one event, and run `mycal open '<link>'`. MyCal comes to the front on that event with its details open.
- [ ] **Remove the command:** click "Remove…". `mycal` is no longer found in a new Terminal window.
- [ ] **Installed with Homebrew:** install MyCal with Homebrew and open Settings, General. The row says that Homebrew installed the command and has no button.

## Other calendars and suggestions

Needs: Google account A, a Workspace account with a room calendar, a Workspace admin account, a project configured as in [Google setup](GOOGLE.md), a contact that is only on this Mac.

- [ ] **A colleague's calendar, shared:** under People, type the address of a person whose calendar is shared with you. Their events show.
- [ ] **A colleague's calendar, not shared:** type the address of a person whose calendar is not shared with you. Only "Busy" shows.
- [ ] **A calendar from a link:** in Google Calendar, copy a calendar's "Secret address in iCal format". Add it with "Add an account", "A calendar from a link". Its events show at the right local times, a series included.
- [ ] **Copies:** look at an invitation that is on two of your calendars. It shows as one stack in the week view and as one bar with two stripes in the month view.
- [ ] **Google contacts:** allow contact access at Google sign-in. A few letters of a contact's name in the guest field suggest that contact.
- [ ] **Contacts on this Mac:** allow Contacts during onboarding. MyCal suggests a contact that is only on this Mac.
- [ ] **Contacts refused:** decline Contacts during onboarding. Finish setup and type a guest address. Allow Contacts in System Settings, Privacy & Security, Contacts. A new search finds a local contact. Revoke access and check that another search no longer does.
- [ ] **Book a room:** with the Workspace account, make an event and type the room's name under Rooms. Free or Busy is the same as in Google Calendar. Save. Google Calendar shows the room as booked.
- [ ] **Release a room:** edit the event and remove the room. Google Calendar no longer shows the room as booked.
- [ ] **A Workspace's rooms, admin:** allow directory access at sign-in. Type a room you never added in Location. MyCal offers to book it.
- [ ] **A Workspace's rooms, no admin:** sign in without directory access. Only the room calendars you added appear.
- [ ] **Places from Apple Maps:** open a new event and type a street of your town in Location. Places and their addresses drop down.
- [ ] **Places switched off:** turn off "Suggest places from Apple Maps" in Settings, Events. Only places of past events show.

## Import and files

Needs: Google account A and the scratch iCloud account in MyCal, an `.ics` file with a single event, a weekly series that leaves one day out, and an event with guests. Use your own other addresses as the guests.

- [ ] **Import:** import the file into a Google calendar, then into an iCloud calendar. Each calendar has the events, and the series skips the day.
- [ ] **No guests:** look at the copies and at the guests' mailboxes. No copy has a guest, and no guest got an invitation.
- [ ] **Import again:** import the same file into the same calendar. MyCal names all the events as already there.
- [ ] **A second copy:** choose "Import them again". Each event is there two times.
- [ ] **Open from Finder:** quit MyCal. Right-click an `.ics` file, choose Open With, then MyCal. MyCal starts and comes to the front with the import dialog.

## macOS: location, event links, debug info

Needs: the signed, installed MyCal, System Settings, Terminal, the `mycal` command.

- [ ] **Location question:** turn on "Real sunrise and sunset" in Settings, Appearance. macOS asks for the location one time, with MyCal's name.
- [ ] **Location allowed:** allow it. The sky is dark after the real sunset, and MyCal is on in System Settings, Location Services.
- [ ] **Location after a restart:** start MyCal again. macOS does not ask, and the sky is still right.
- [ ] **Location off and on in System Settings:** switch MyCal off and on in Location Services. MyCal's switch stays where you put it.
- [ ] **Location off at the start:** switch MyCal off in Location Services and start MyCal. Its switch is off, and the sky is on its fixed hours.
- [ ] **Location refused:** turn the switch on in MyCal. macOS does not ask again. MyCal says to allow it in Location Services, with a button that opens that page.
- [ ] **A link to an event:** copy a `link` from `mycal events --json`, quit MyCal, and run `open '<link>'` in Terminal. MyCal starts on that event with its details open.
- [ ] **A link, MyCal running:** run `open '<link>'` with the window closed, then with the window open. Each time MyCal shows that event.
- [ ] **Debug info:** choose Help > Copy Debug Info and paste the text. It has no event title, no calendar name and no mail address.

## Calendars on this Mac (ends on 1 January 2027)

Needs: macOS Calendar with an iCloud calendar, a Google calendar in MyCal for the block check. Each check here uses calendars that MyCal reads through macOS Calendar.

MyCal stops showing these calendars on 1 January 2027. Remove this whole section then.

- [ ] **Connect:** on a Mac where MyCal never asked for calendar access, in a downloaded build with no Google client, click "Not now", then "Connect calendars on this Mac". Wait 30 seconds before you click Allow in the macOS question. The calendars appear.
- [ ] **Permission under the hardened runtime:** in the signed build, click "Connect calendars on this Mac". macOS asks, and the calendars show.
- [ ] **A change in macOS Calendar:** add an event to an iCloud calendar in Calendar. It appears in MyCal within seconds.
- [ ] **A new calendar:** add a calendar in Calendar. It appears in MyCal's sidebar.
- [ ] **A series:** do "Repeat, new", "Repeat, custom" and "Repeat, monthly" on a calendar on this Mac. Calendar shows each rule.
- [ ] **A rule MyCal cannot show:** in Calendar, make a series that repeats monthly on two weekdays, such as the first Monday and the first Tuesday. MyCal's form shows "Custom, set elsewhere". Save another change. The rule stays as it is.
- [ ] **A block of a Mac event:** block an event of a calendar on this Mac on a Google calendar. Drag the event two times, change its time and its calendar in the form, then drag it again. The block follows each time.
- [ ] **A block of a Mac occurrence:** do the same with an occurrence of a series and "All events". The block follows that occurrence.
- [ ] **Notification:** set an alert on an event of a calendar on this Mac. MyCal notifies one time.
- [ ] **Notifications off:** if macOS Calendar also notifies, turn that calendar's notifications off in MyCal. MyCal stays quiet for it.
- [ ] **The same calendar two times:** show one iCloud calendar through the direct account and through this Mac. Turn off notifications for the copy on this Mac. One notification shows for an alert, not two.
- [ ] **Import:** import the file from "Import and files" into a calendar on this Mac. The series is there and skips the day.

## Done

- [x] **Signed release:** download the DMG of a release made after the signing secrets were set. It opens without the "unverified developer" warning, and `spctl --assess --type execute -vv /Applications/MyCal.app` says "Notarized Developer ID". Done on release `v0.1.0-gfa26b8e`.
- [x] **Keychain after an update:** install the next signed release over it. macOS does not ask for the login password again. Done with a second signed build, installed over the first.
- [x] **Homebrew:** CI writes the cask after a release, and `HOMEBREW_GITHUB_API_TOKEN="$(gh auth token)" brew install --cask ahmedelgabri/tap/mycal` installs the newest release. Confirmed by the owner on 2026-12-04.
