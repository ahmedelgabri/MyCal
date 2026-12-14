# Connect Google Calendar

MyCal signs in to Google through a Google Cloud project that you own. A downloaded build has none built in, so each person creates one. It is free.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Enable the **Google Calendar API** for the project.
3. Under **Google Auth Platform**, set **Audience** to **External**, then click **Publish app** to move it to production. In testing mode, sign-ins expire after 7 days. Google did not review your project, so it shows an "unverified app" warning once per account; that is expected for a personal project.
4. Under **Data Access**, add the scopes `openid`, `email` and `https://www.googleapis.com/auth/calendar`.
5. Under **Clients**, create an OAuth client of type **Desktop app**.
6. Copy its client ID and client secret into MyCal: in the dialog it shows when you add your first Google account, or later in Settings, Accounts, **Google project**.

The client ID and secret identify **your** project to Google. MyCal stores them on your Mac only, encrypted. Do not share them: to let someone else use your project, make a client for that person ([Sharing a Google project](SHARING.md)). Google does not treat the secret of a desktop client as confidential, so the encryption protects it from casual reading, not from a determined attacker on your Mac.

## Optional: guest suggestions

To have MyCal suggest guests while you type, also enable the **People API** for the project and add the scopes `contacts.readonly`, `contacts.other.readonly` and `directory.readonly` under **Data Access**. Then turn on "Suggest guests from Google contacts" in Settings, Events; your browser opens once for each account. When you turn it off, MyCal deletes the contacts it read.

## Optional: Google Workspace rooms

By default, the Rooms field offers the room calendars you added in Google Calendar. To have it offer the Workspace's whole list of rooms, also enable the **Admin SDK API** for the project and add the scope `admin.directory.resource.calendar.readonly` under **Data Access**. Then turn on "Rooms from your Workspace's list" in Settings, Events; your browser opens once for each Google account. Google gives the list only to a Workspace admin, or to someone an admin let see it.
