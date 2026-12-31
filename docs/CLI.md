# The `mycal` command

Read your calendar from Terminal or a script. The CLI asks the app for events and starts it in the menu bar if needed. It cannot change your calendars.

[Homebrew](../README.md#install) installs the command with the app. If you installed the DMG, go to **Settings → General** and choose **Install…**. Enter your macOS password to install `/usr/local/bin/mycal`.

```bash
mycal next
mycal events --from tomorrow
mycal calendars --json
```

If an update is ready, the app includes its version in the reply. The CLI prints a notice to `stderr` only when input, output and error are all terminals. It skips the notice for `--json`, pipes and redirects. It never waits for an update check or changes the command’s output or exit status because of an update.

## Commands

| Command | What it prints |
| --- | --- |
| `mycal events [--from DATE] [--to DATE]` | The events from one day to another, today by default, as a table: calendar, time, title and location. DATE is `today`, `tomorrow`, `YYYY-MM-DD` or a time such as `2026-11-28T14:00` |
| `mycal next` | The next event of today, as the menu bar shows it, with the time until it starts |
| `mycal calendars` | The calendars: name, account and ID |
| `mycal open <link>` | Nothing. It opens MyCal on the event of a `mycal://` link |
| `mycal skill show` | Prints the [agent guide](../src/shared/skill.md) without starting MyCal. Give it to your agent and ask for setup help. The agent asks which calendars to connect: Google, iCloud or both. The command itself does not run setup |

## Options

If you used **Calendars on this Mac**, [reconnect the account](USAGE.md#upgrading-to-mycal-2) and run `mycal calendars` again. Replace old calendar IDs in scripts and save new event links from `mycal events --json`.

- `mycal events` and `mycal next` use the events on your Mac. Add `--refresh` to check for changes first.
- Pass `--calendar ID` to include only one calendar, or `--skip-calendar ID` to exclude it. Repeat either option for more calendars. For `next`, the calendars you include replace the menu bar selection. Run `mycal calendars` to get the IDs.
- `--timeout S` sets how many seconds to wait for MyCal. The default is 10.
- `mycal --version` prints the app version. `mycal --help` lists the commands and options.

## Scripts

Use `--json` with `events`, `next` or `calendars`. For example, to open the next event in MyCal with [jq](https://jqlang.org/):

```bash
link=$(mycal next --json | jq -r '.next.link // empty')
if [ -n "$link" ]; then
  mycal open "$link"
fi
```

Standard output contains only JSON, including a `version` field. Messages go to standard error. Treat the output like your calendar: it can contain private titles, places and meeting links.

- Each event has `title`, `start`, `end`, `allDay`, `calendar`, `color`, `calendarColor`, `location`, `meeting`, `link`, `calendarId` and `id`. Times include your Mac's UTC offset. All-day events use dates.
- Each calendar has `calendarId`, `title`, `account` and `color`.
- Exit status `0` means success, even when there are no events. Status `1` means invalid arguments or a request MyCal refused. Status `2` means the app could not start or respond, for example when no one is logged in.

Tables use calendar colors in Terminal. Redirecting output or setting `NO_COLOR` turns colors off.
