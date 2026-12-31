# Connect Google Calendar

You need a Google Cloud project and a desktop OAuth client. Set up the project once. You can use it for all your Google accounts.

> [!NOTE]
> **With an AI agent:** Choose **Copy a prompt for it** on the first screen of **Add an account**, or give your agent the [guide](../src/shared/skill.md) printed by `mycal skill show`. Choose Google Calendar when it asks. With your approval, the agent can use `gcloud` to create the project and enable the APIs. Otherwise it guides you through the same steps in your browser. You create the desktop client and sign in yourself. Never paste credentials into chat.

**Already connected?** Use your existing project and client. Check the three APIs and the permissions below. In MyCal, choose **Add an account → Google** and sign in again with each account. You do not need to remove it first.

## Enable the APIs

[Create a project](https://console.cloud.google.com/projectcreate) or select an existing one. Check the project name at the top of each page before you click **Enable**.

| Enable | What MyCal uses it for |
| --- | --- |
| [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com) | Read and edit calendars and events |
| [People API](https://console.cloud.google.com/apis/library/people.googleapis.com) | Suggest guests from contacts, people you have emailed and your Workspace directory |
| [Admin SDK API](https://console.cloud.google.com/apis/library/admin.googleapis.com) | Find rooms in the Workspace directory |

Enable all three. You do not need to be a Workspace administrator to connect. Personal Gmail accounts have no Workspace directory. If Google does not provide the room list, MyCal suggests room calendars you added in Google Calendar.

## Configure Google Auth Platform

1. Open [Overview](https://console.cloud.google.com/auth/overview). For a new project, click **Get started**. Enter **MyCal** as the app name, your support and contact email addresses, and choose **External** for the audience.
2. Open [Data Access](https://console.cloud.google.com/auth/scopes) and choose **Add or remove scopes**. Add the following permissions and save. Google may list `email` as `https://www.googleapis.com/auth/userinfo.email`.

   ```text
   openid
   email
   https://www.googleapis.com/auth/calendar
   https://www.googleapis.com/auth/contacts.readonly
   https://www.googleapis.com/auth/contacts.other.readonly
   https://www.googleapis.com/auth/directory.readonly
   https://www.googleapis.com/auth/admin.directory.resource.calendar.readonly
   ```

3. Open [Audience](https://console.cloud.google.com/auth/audience). For a personal project, choose **Publish app** to move to production. If you stay in testing, add each account under **Test users** and expect to sign in again after seven days.
4. [Create an OAuth client](https://console.cloud.google.com/auth/clients/create) of type **Desktop app**. Keep the client ID and secret ready for MyCal.

## Sign in to MyCal

1. Choose **Google, signed in from MyCal**, then **I have a client ID**. If you already use MyCal, click **Add an account** in the sidebar first.
2. Paste the ID and secret into MyCal and click **Save and sign in**. To change the client later, open **Settings → Accounts → Google project**.
3. Your browser opens. Check the account and project. If Google says it has not verified the app, continue through **Advanced** only if you recognize the project.
4. Review the permissions and choose **Select all** for calendars, guest suggestions and rooms. MyCal needs Google Calendar access, not macOS Calendars access. Contacts and directory access are read-only.
5. In MyCal, select the calendars to display and click **Show**.

The client ID and secret identify **your** project to Google. MyCal stores them on your Mac only, encrypted. Do not share them: to let someone else use your project, make a client for that person ([Sharing a Google project](SHARING.md)). Google does not treat the secret of a desktop client as confidential, so the encryption protects it from casual reading, not from a determined attacker on your Mac.
