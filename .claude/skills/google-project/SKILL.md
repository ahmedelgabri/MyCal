---
name: google-project
description: Creates the Google Cloud project and Desktop OAuth client that MyCal signs in to Google with, by driving the Google Cloud console with agent-browser, and downloads the client JSON to ~/Downloads for MyCal's "Import JSON file" button. Use when the user says "create google cloud project", "set up google project for mycal", "google client for mycal", "make me a google client", or wants the README's "Google project" steps done for them.
---

# Google project for MyCal

This does steps 1 to 5 of "Google project" in `README.md` in the Google Cloud console, then downloads the client JSON. The user signs in to Google by hand. The agent does the rest in the same window.

Before you start, read the current agent-browser guide and flags. They change between versions:

```bash
agent-browser skills get core --full
agent-browser --help
```

## Rules

- Google refuses to sign in inside Chrome for Testing ("This browser or app may not be secure"). So don't let agent-browser launch its own browser. Start the user's Google Chrome with a separate profile and a debugging port, and attach to it with `--cdp` (step 2).
- Every agent-browser command in this skill is `agent-browser --cdp 9333 ...`.
- The window stays visible the whole run. It is the user's own Chrome, and they may need to step in.
- Run `snapshot -i` before each action and act on refs from it. The console UI changes often, so each step below says what to reach, not which button to click.
- Prefer the direct console URLs below, with `?project=PROJECT_ID`, over clicking through menus.
- Some console buttons ignore agent-browser's `click` ("Add domain", "Publish app" and its "Confirm"). When a click changes nothing, use `focus @ref` then `press Enter`.
- Secrets: the console shows the client secret in the dialog after the client is created and in the client's secret list. Pass every snapshot through `sed -E 's/GOCSPX-[A-Za-z0-9_-]+/GOCSPX-[redacted]/g'` so no secret reaches the transcript. Never open, print or read the downloaded JSON. If a secret does get printed, add a new secret on the client, download the JSON for it, then disable and delete the old one.
- Put no personal details (names, addresses, account emails) in files in this repo.

## When the console doesn't match

The steps below were written from a real run, but Google changes the console often. Each step ends with a **Done when** check. Use it in both directions:

- Before a step, check whether it's already done (a rerun, or a project the user set up partly by hand). If it is, say so and skip it. Never create a second project or client because the first one is hard to find.
- After a step, check again. If the check fails, or a page has no control the step names, don't guess with clicks. Take a `screenshot`, read the page's own text (greyed-out buttons usually say what is missing), and look for the same setting under the Google Auth Platform menu or the console search. If you still can't find it, ask the user, and show them the screenshot.

When anything differed from this file (a renamed button, a moved page, a new required field, a URL that redirects), finish the run, then tell the user what changed and offer to update this skill with it.

## 1. Ask once

Ask the user, in one question:

- The project ID. Suggest `mycal-` plus a random 6-character suffix, such as `mycal-k3v9qz`. IDs are global, lowercase, 6 to 30 characters.
- Which Google account to use.
- Whether they want guest suggestions from Google contacts (the optional step 9).
- Which home page and privacy policy link the consent screen should show. Google needs both, and their domain, before the app can be published. The MyCal repo works: `https://github.com/ahmedelgabri/MyCal` and `https://github.com/ahmedelgabri/MyCal#privacy`, domain `github.com`.

## 2. Open Chrome and sign in

Tell the user this opens their Google Chrome with a separate profile, not their everyday one. Then:

```bash
open -na "Google Chrome" --args --user-data-dir="$HOME/.agent-browser/profiles/mycal-google-chrome" --remote-debugging-port=9333 --no-first-run --no-default-browser-check https://accounts.google.com
curl -s http://127.0.0.1:9333/json/version
```

Ask the user to sign in with the account they chose and to say when they are done. Don't attach agent-browser until they have. If the profile is already signed in to that account, go on.

If the console shows terms of service or a country choice on first use, ask the user before you accept anything.

## 3. Create the project

Open `https://console.cloud.google.com/projectcreate`. Set the project name to `MyCal`, click the edit link next to the generated ID and set the ID the user chose. Leave the parent as it is. Create it.

The console may land on another project afterwards. Confirm the new one exists at `https://console.cloud.google.com/iam-admin/settings?project=PROJECT_ID`. If the ID is taken, ask for another.

Done when: the settings page shows the project ID.

## 4. Enable the Google Calendar API

`https://console.cloud.google.com/apis/library/calendar-json.googleapis.com?project=PROJECT_ID`. Enable it and wait for the API's page to load.

Done when: the API page offers **Disable API** or **Manage** instead of **Enable**.

## 5. Set up the Auth Platform

`https://console.cloud.google.com/auth/branding?project=PROJECT_ID`, then **Get started**. The wizard has four steps:

1. App name `MyCal`, support email the user's account.
2. Audience **External**.
3. Contact email the user's account. Press Enter after typing it so it becomes a chip.
4. Google's API Services User Data Policy. Tell the user what it is and tick it only when they agree. Then **Continue** and **Create**.

Done when: the Branding page shows the app name instead of **Get started**.

## 6. Branding links

Back on `https://console.cloud.google.com/auth/branding?project=PROJECT_ID`, fill in the home page and privacy policy link from step 1. Under **Authorized domains**, add their domain (**Add domain**, then fill **Authorized domain 1**). Save.

Done when: after a reload, both links and the domain are still there and no error is shown.

## 7. Data access

`https://console.cloud.google.com/auth/scopes?project=PROJECT_ID`, then **Add or remove scopes**. In **Manually paste scopes**, enter `openid, https://www.googleapis.com/auth/userinfo.email, https://www.googleapis.com/auth/calendar`, then **Add to table**, **Update** and **Save**. Done when: after a reload, all three are listed.

## 8. Publish

`https://console.cloud.google.com/auth/audience?project=PROJECT_ID`. **Publish app**, then **Confirm** (both with focus and Enter). Reload and check that it says **In production**. In testing mode sign-ins expire after 7 days. If **Publish app** is greyed out, the page says what is missing; it is usually step 6.

Done when: after a reload, the page says **In production** and offers **Back to testing**.

## 9. Optional, only if the user asked for guest suggestions

Enable the People API at `https://console.cloud.google.com/apis/library/people.googleapis.com?project=PROJECT_ID`, then add the scopes `https://www.googleapis.com/auth/contacts.readonly`, `https://www.googleapis.com/auth/contacts.other.readonly` and `https://www.googleapis.com/auth/directory.readonly` as in step 7.

## 10. Create the client and download its JSON

`https://console.cloud.google.com/auth/clients/create?project=PROJECT_ID`. Application type **Desktop app**, name `MyCal`. Create it.

The dialog that follows is the only place the console offers the secret for download. Click its **Download JSON** button with a plain `click`. Don't use `agent-browser download`: attached over CDP it hangs and leaves files with random names in Downloads.

Chrome saves the file as `client_secret_*.json` in Downloads. Rename the newest one and check only that it exists. Never `cat`, `head` or otherwise print it:

```bash
f=$(command ls -t ~/Downloads/client_secret_*.json | head -1) && mv "$f" ~/Downloads/mycal-google-client.json
stat -f '%N %z bytes' ~/Downloads/mycal-google-client.json
```

Done when: the file exists and the clients page lists one Desktop client named MyCal. To check the file is a Desktop client without reading the secret, print only its top-level key: `python3 -I -c 'import json,sys; print(list(json.load(open(sys.argv[1]))))' ~/Downloads/mycal-google-client.json` should print `['installed']`.

## 11. Hand over to MyCal

Tell the user:

1. In MyCal, add a Google account (or open Settings, **Google project**).
2. Click **Import JSON file** and pick `~/Downloads/mycal-google-client.json`.
3. Sign in. Google shows an "unverified app" warning once per account; that is expected for a personal project.

When they confirm it worked, offer to delete the JSON from Downloads (`rm ~/Downloads/mycal-google-client.json`). MyCal keeps its own encrypted copy.

## 12. Clean up

Always, also after a failure:

```bash
agent-browser close --all
pkill -f '/[a]gent-browser-darwin-arm64'
pkill -f 'user-data-dir=.*/[m]ycal-google-chrome'
pgrep -fl '/[a]gent-browser-darwin-arm64|[m]ycal-google-chrome' || echo 'none left'
```

Never widen these patterns, for example to plain "Google Chrome": that would quit the user's own browser. The profile directory stays, so a later run needs no new login.
