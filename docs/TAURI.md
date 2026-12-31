# MyCal on Tauri

MyCal Next, a second build of MyCal: the same window code in a WKWebView, with the main process rewritten in Rust (`src-tauri`). It is a separate app, so it can run next to the Electron app. [For testers](NEXT.md): how to install it and report a problem.

|                | Electron                 | Tauri                         |
| -------------- | ------------------------ | ----------------------------- |
| App            | `MyCal.app`              | `MyCal Next.app`              |
| Bundle ID      | `com.ahmedelgabri.mycal` | `com.ahmedelgabri.mycal-next` |
| Command, links | `mycal`, `mycal://`      | `mycal-next`, `mycal-next://` |

## Build and test

```bash
nix develop --command pnpm dev:tauri
```

| Script                | What it does                                                 |
| --------------------- | ------------------------------------------------------------ |
| `pnpm build:tauri`    | Builds the app for this Mac, with an ad-hoc signature        |
| `pnpm test:tauri`     | Drives the packaged app in a real WKWebView                  |
| `pnpm test:e2e:tauri` | The above, and then the end-to-end suite of the Electron app |

The end-to-end suite needs Playwright's own WebKit once: `pnpm exec playwright install webkit`.

An ad-hoc build cannot copy the sign-ins of the Electron app (see below). For that, sign with the same Developer ID team:

```bash
APPLE_SIGNING_IDENTITY="Developer ID Application: …" nix develop --command pnpm tauri build --bundles app
```

## The first start copies the Electron app's data

The first start of a release build copies the events, accounts, settings, window size and block links. It never changes the Electron app's files, and it works while that app runs. All or nothing: a copy that fails starts again at the next start.

- **Sign-ins.** Electron encrypts them with a key in the Keychain that macOS gives only to the Electron app and to code with its identifier and team. The bundled `profile-key` helper has that identity. It answers only the Tauri app of the same team. A sign-in that cannot be read is left out, and MyCal asks for it again.
- **Not copied:** unsent edits, “Open at login” and macOS permissions for Contacts, notifications and location. MyCal sends its own pending edits. MyCal Next can ask for Contacts access to suggest guests.
- **Older profiles:** the Rust backend ignores former Mac calendars in the saved CLI list and block links. It does not request macOS Calendars access or change events on either calendar. See [Upgrading to MyCal 2](USAGE.md#upgrading-to-mycal-2).
- **A setting changed just before the first start can be missed.** Chromium writes settings to disk some seconds later.

After the copy, the apps are like two Macs with the same accounts. Both show notifications.

## What differs

- Date and time fields are WebKit's. They have no icon in the field. A click on a date opens the macOS date picker; the time field has no list to choose from, only typing and the arrow keys.
- Updates come through Tauri's updater, from the feed `updates/mycal-next.json` in the Homebrew tap: see [the release notes for maintainers](RELEASING.md#mycal-next). A build made on your Mac does not update itself.
- `native/location/finders.h` repeats a part of `location.m`, which belongs to the Electron app and ends a cancelled search in another way.

## Measured against `main`

2026-12-25, Apple Silicon with a 120 Hz screen, on battery. Release builds, a copy of the same profile with 3,000 events, a window of 1280 × 820, the median of five starts in alternating order. Background: three runs of ten seconds. Sync: two runs of 65 seconds with one scheduled sync.

| Measure                                     | Electron | Tauri   |
| ------------------------------------------- | -------- | ------- |
| App size                                    | 263 MB   | 26 MB   |
| Start to window                             | 229 ms   | 169 ms  |
| Start to first event visible                | 350 ms   | 450 ms  |
| Next week                                   | 223 ms   | 194 ms  |
| Open the event form                         | 24 ms    | 65 ms   |
| Frame rate                                  | 121 fps  | 122 fps |
| Memory, window open                         | 454 MiB  | 275 MiB |
| Memory after navigation and the form        | 893 MiB  | 626 MiB |
| CPU time for navigation and the form        | 542 ms   | 615 ms  |
| Energy for navigation and the form          | 1.5 J    | 2.1 J   |
| Memory in the background                    | 77 MiB   | 14 MiB  |
| CPU time in the background, a minute's sync | 451 ms   | 10 ms   |
| Energy in the background, a minute's sync   | 476 mJ   | 22 mJ   |

The first start of a new binary takes about 300 ms longer, while macOS checks it. To measure again, build with `CARGO_PROFILE_RELEASE_DEBUG_ASSERTIONS=true CARGO_TARGET_DIR=$PWD/src-tauri/target/measure pnpm tauri build --bundles app --config src-tauri/adhoc.json`, and run `pnpm measure:start` with `MYCAL_ELECTRON_REFERENCE` set to a checkout of `main` and `MYCAL_MODE` set to `window`, `background` or `sync`.
