# Giving someone access, and taking it back

Two different things can be given to another person, and Google keeps them apart:

| What | Where it is given | Where it is taken back |
| --- | --- | --- |
| Use of your Google project, so their MyCal can sign in to Google | An OAuth client made for that person in the Google Cloud console | Delete that client |
| Sight of your calendars | Google Calendar, "Share with specific people" | Remove them from that list |

Google has no single switch for both. To end both you do two things, each under a minute. Neither changes your own setup.

The menu names below are Google's at the time of writing. Google moves them often.

## Your Google project

Do not give anyone your own client ID and secret. You cannot take those back without breaking your own MyCal: the only way is to reset the secret.

Make one client for each person:

1. Select the project you configured in [Google setup](GOOGLE.md) in the [Google Cloud console](https://console.cloud.google.com).
2. Go to **Google Auth Platform → Clients → Create client**.
3. Choose the type **Desktop app** and name it after the person.
4. Give that person the client ID and secret. They enter them in MyCal: in the dialog that shows when they add their first Google account, or later in Settings, Accounts, Google project.

What this gives them: their MyCal can sign in to **their own** Google account through your project. They cannot see your calendars or the project. The client only tells Google which app is asking.

**To take it back,** delete that person's client. Their MyCal can no longer sign in or get a new token. Your own client is not touched.

Good to know:

- Whether a session that is open stops at once is not tested. Google's token service refuses a deleted client, so it stops at the next token refresh, which comes within an hour.
- A project that Google has not verified shows the "Google hasn't verified this app" screen to each person once.
- Google limits an unverified project that asks for calendar access to 100 users in total.
- If your project is in "Testing" and not "Production", the person must also be on the list under **Audience → Test users**, and their sign-in ends after 7 days.

## Your calendars

In Google Calendar on the web: **Settings → your calendar → Share with specific people or groups → Add people**. You choose one of four levels:

| Level | What they can do | In their MyCal |
| --- | --- | --- |
| See only free/busy (hide details) | See that you are busy, with no titles | Your events show as busy times. Read-only. |
| See all event details | Read everything | Read-only |
| Make changes to events | Create, change and delete events | Writable |
| Make changes and manage sharing | The same, and share your calendar with others | Writable |

MyCal treats a Google calendar as writable only at the last two levels.

**To take it back,** remove the person from that list.

Good to know:

- If both accounts are in the same Google Workspace, a setting of the organization can let colleagues see your calendar with no share. Removing the share does not end that; the Workspace setting decides.
- The two kinds of access do not depend on each other. Deleting the person's client stops their MyCal, but your shared calendar still shows for them in Google Calendar on the web until you remove the share.

## Blocks on a shared calendar

"Block on…" writes a copy of an event to another calendar. MyCal offers every writable calendar as a place for the block.

| What they want to do | Level they need on your calendar |
| --- | --- |
| Block one of your events on their own calendar | "See all event details" or higher. The block is written to their calendar, not yours. |
| Block one of their events on your calendar | "Make changes to events" or higher. The block is written to your calendar. |

Good to know:

- A block follows its event, on Google and iCloud calendars. When the event changes, in any app, the block changes too. When the event is cancelled or declined, the block is deleted. So a block that the person wrote to your calendar changes or goes when they change or cancel their event. Each Mac with a MyCal that has the event's account can write the block.
- An edit to a block is put back: the event decides what the block shows. This is true for anyone who can write to the calendar.
- A block that someone gave a guest is left alone. MyCal marks it with an amber dot and does not update or delete it.
- A block carries a tag, so that MyCal can find its event. The tag holds no address, only IDs and hashes of the event's calendar ID and UID. But someone who can read the tag and guesses an address can test the guess.
- At "See only free/busy" your events have no title to copy. What MyCal does with a block of such an event is not tested.
- Removing the share does not remove the blocks. Events that the person wrote to your calendar stay there, and you delete them yourself.
