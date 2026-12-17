# Connect iCloud Calendar

You need your Apple Account email address and an [app-specific password](https://support.apple.com/en-us/102654) for MyCal. Apple requires two-factor authentication to create this password.

> [!NOTE]
> For guided setup, choose **Copy a prompt for it** in MyCal or give your AI agent the output of [`mycal skill show`](CLI.md). Choose **iCloud Calendar** when it asks. You do not need a Google project or the Google Cloud CLI.

## Create an app-specific password

1. Sign in to your [Apple Account](https://account.apple.com/account/manage).
2. Open **Sign-In and Security → App-Specific Passwords**.
3. Choose **Generate an app-specific password**, name it **MyCal** and follow the prompts.

## Connect in MyCal

1. When you first open MyCal, choose **iCloud, with an app-specific password**. If you already use MyCal, click **Add an account** in the sidebar first.
2. Enter your Apple Account email address and paste the app-specific password. **Do not enter your regular Apple Account password.**
3. Click **Connect to iCloud**. MyCal checks the password before saving it.
4. Select the calendars you want to see and click **Show**.

If you see the same calendars twice, hide the copies under [Calendars on this Mac](USAGE.md#calendars-on-this-mac).
