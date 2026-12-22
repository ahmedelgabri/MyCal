# Build MyCal Stable and MyCal Next from one codebase

[Tracking issue #319](https://github.com/ahmedelgabri/MyCal/issues/319) · [MyCal backlog](https://github.com/users/ahmedelgabri/projects/2)

**Goal: explore whether switching MyCal from Electron to Tauri is worth it.** This is an evaluation, not a commitment to migrate or maintain two apps indefinitely. Keeping Electron is a valid outcome.

**Stable and Next are release channels, not runtime names.** During the trial, Stable uses Electron and Next uses Tauri with Rust. Whichever runtime wins, keep both channels available for future releases. A switch of Stable’s runtime requires a separate decision and a tested upgrade path.

The evaluation includes the full beta experience: signed builds, Homebrew installation, automatic first-launch migration after user confirmation, independent automatic updates and a safe return to Stable. Compare day-to-day usability, sync reliability, resource use with populated calendars and the effort to maintain the Rust backend. The measurements below are a starting point.

Build both from `main` with one root `package.json`, one pnpm lockfile and separate build entry points. Both use `src/renderer` and `src/shared` directly. No pnpm workspace conversion is needed. A UI fix should land once.

Users can install both apps and both commands. **Only one calendar service may run at a time for a macOS user.** Installing or updating Stable must never install Next, move data to it or change what `mycal` opens.

## Local evaluation — not cleared for distribution

**Keep Electron as Stable.** Next is much smaller and used less memory here, but the populated calendar took longer to become useful. The measurements do not justify a runtime switch or opening a public preview. [Installation, switching, rollback and release controls](NEXT.md) describe the intended user flow, not an available release.

The local `stable-next` bookmark starts at Electron 0.5.1 (`f191d5fc`). The root manifest still says 0.5.1. The native app, command and installer take their version from `src-tauri/Cargo.toml`. No release, live update, public feed or tap change is part of these checks.

### Measurements with the two targets in one tree

| Measurement                | Stable 0.5.1 | Next 0.6.0-next.1 |
| -------------------------- | -----------: | ----------------: |
| App, MiB                   |        262.8 |              23.1 |
| DMG, MiB                   |        117.0 |              10.4 |
| Empty profile, first grid  |       297 ms |            331 ms |
| Empty profile, summed RSS  |    473.7 MiB |         262.3 MiB |
| Empty profile, sampled CPU |        1.63% |             0.33% |
| 3,000 events, first event  |       335 ms |            902 ms |
| 3,000 events, summed RSS   |    554.0 MiB |         360.8 MiB |
| 3,000 events, sampled CPU  |        0.98% |             1.96% |

At `a741e741`, five alternating launches per target and condition on the same Apple Silicon Mac. Median per metric. Hidden windows, test mode, optimized Rust with debug assertions, no release credentials. A temporary copy of the renderer checked for a grid or event with nonzero width every 10 ms. Elapsed time is from spawning the process to that DOM observation, not an actual screen paint. For the populated runs, prime a separate profile per app with 25 synthetic events a day for 120 days, check the SQLite count, then restart against the local Google server. The first populated launch was for setup only.

RSS includes helpers and can count shared pages twice. CPU is the change in process CPU time over three seconds after settling. Test sync runs much more often than production. The sample is too short to establish a battery or CPU advantage. An earlier three-run trial had a sandbox warning on Electron warm-up. The five-run repeat above used canonical paths and had no sandbox warnings. Its populated result was consistent with the earlier trial (351 ms versus 1,092 ms). Repeat with signed installs, authorized live sync, a longer sample, and timing for first interaction and packaging before drawing conclusions. Do not compare these timings to the disk marker in the original experiment.

### Verification and remaining gates

- **#320–321:** Direct source reuse. A shared Settings test checks that the same General pane names `mycal` on Stable and `mycal-next` on Next. Stable and Next were built in both orders and concurrently. Stable bundles only its own renderer, preload, main and resources. Next has a separate icon and bundle, no Electron, Node or Playwright driver. Electron renderer entry/initial JS/initial CSS: 583.7/849.6/109.2 KiB. Next: 599.8/865.8/113.8 KiB. Limits: 650/890/115 KiB.
- **#322–323:** Both apps use `native/channel.m`. The process holds the file lock until exit, including while hidden and draining writes. The file is not a PID lease. Tested both ownership orders, concurrent contenders, crash recovery, CLI probes, pending WAL writes, unresolved block deletes, legacy bundle refusal, and both command/link schemes. A disposable Applications folder and command links survived removing either app first without changing the other install. A legacy binary started later cannot be forced to honor the guard. With the opposite lock held, both test hosts refused normal, background, file and URL arguments before opening a database or socket. Both apps kept the lock through a delayed delete. When the request exceeded the five-second quit limit, one write remained queued and the owner sent it once on restart. Concurrent commands recovered after a stale socket in each isolated profile. Still rehearse Finder, login, CLI autostart, same-app handoff, signed updater restart and legacy copies on a disposable Mac.
- **#324:** A signed Next asks its signed sibling to offer the one-time transfer. Stable uses a temporary Chromium session without starting its calendar service. Only the verified Next executable receives unsealed values over stdin. The native guard checks the other database; the staged snapshot repeats the pending-write and block-delete checks. The copy excludes `openAtLogin` and preserves appearance and shortcuts. Synthetic tests cover committed WAL data, credential rewrapping, invalid account and block records, interruption before activation, failure cleanup and no overwrite. Simulated failures are not proof of actual disk exhaustion, Keychain consent, token rotation, or remote mutation safety.
- **#325:** 293 unit tests passed in each of two time zones, as did 25 Rust tests and 93 desktop scenarios per runtime. A further Settings scenario passed on each runtime. Both hosts check that test profile paths resolve inside temporary storage. The packaged WKWebView smoke test separately exercises native window and CLI behavior. The proposed CI job gets no signing secrets. A local pass does not imply a hosted CI run.
- **#326:** The manual workflow requires the exact preview version, current guarded Stable tag, a green main run and the Next environment. The local disposable-key run rejected a changed archive and installed the original signed update into a temporary app. Both packaging and publication compare the app in the DMG with that verified update. Substituting Stable’s DMG failed this check. Both generated casks passed Ruby syntax checks and the channel-version tests passed locally. In a temporary workspace the updater replaced a complete `0.6.0-next.1` app with `0.6.0-next.2` using a disposable signing key. The modified archive left the old CLI usable; the valid update installed the new CLI and matched the new DMG. Neither version was published. This is not Developer ID signing, notarization or an update and GUI restart from a live feed.
- **Homebrew (#323, #326):** Homebrew installed the generated casks from local DMGs in a temporary prefix. Stable upgraded from `0.5.0` to `0.5.1` and Next from `0.6.0-next.1` to `0.6.0-next.2`. Both removal orders preserved the other app and CLI link. The bundle IDs, version metadata and local signatures passed verification. Gatekeeper rejected the quarantined, ad-hoc Next build. Test installed commands with notarized builds before distribution.
- **Command collisions (#323):** Both generated casks now check link ownership before install and removal. With Homebrew 7.0.15, both refused regular files and dangling links on install, and both stopped upgrades and uninstalls when their links pointed elsewhere. The apps, links and unrelated targets stayed intact. Normal upgrades and both removal orders passed after restoring the links and, for blocked uninstalls, [trust in the affected cask](NEXT.md). Previously installed casks do not gain these checks retroactively.
- **#327:** Started the 0.5.1 source build with a synthetic Google account. Opened the same temporary profile with guarded Stable, staged a snapshot using test credentials, activated it with the native exclusive rename, read the event through Next’s CLI and returned to Stable. The original account, database, WAL and calendar list fingerprints did not change while Next ran. A repeat transfer was refused. The local providers recorded no writes. This did not exercise the signed app prompts or a live update. No public preview until the compatible Stable update ships, signed installations pass on clean and upgraded Macs, and authorized provider checks demonstrate safe switching. No production release is authorized by this record.

## What we measured in the original prototype

| Metric                         |   Electron | Tauri + Rust |            Change with Tauri |
| ------------------------------ | ---------: | -----------: | ---------------------------: |
| Installed app                  |  262.7 MiB |     23.1 MiB |            **91.2% smaller** |
| DMG                            |  117.0 MiB |     10.4 MiB |            **91.1% smaller** |
| Memory, summed RSS             | 496.06 MiB |   288.45 MiB |              **41.9% lower** |
| Idle CPU, one core             |      1.18% |        0.59% | **50% lower in this sample** |
| Startup to first calendar list |     315 ms |       382 ms |        67 ms slower (+21.3%) |
| Cached build and package       |   26.285 s |     39.130 s |     12.845 s longer (+48.9%) |
| Processes                      |          4 |            4 |                    No change |

Local MyCal 0.5.0 builds on the same Apple Silicon Mac, not a comparison of shipping 0.5.1 and a released Next build. Runtime medians use five alternating launches per app, empty profiles and hidden windows. The optimized Rust build enabled test instrumentation. Startup ends at the first calendar list written to disk, not first paint. RSS includes helpers and can double-count shared pages. CPU was sampled for five seconds after settling, not during sync. Cached builds exclude installation and notarization.

## Pros and cons

| Pros | Cons and risks |
| --- | --- |
| Much smaller installs and downloads; no bundled Chromium or Node in Next. | WebKit follows macOS. Rendering, input and accessibility need native checks. |
| Lower memory and idle CPU in the baseline. | Startup and builds took longer. We still need populated-profile and live-sync measurements. |
| One UI and shared tests for both apps; users choose when to try Next. | Two backends, update systems and signed packages to maintain during the preview. |
| Separate profiles make it possible to return to Stable. | Local settings can diverge. Keychain access can prompt, tokens can rotate, and switching back does not undo remote changes. |

## Conditions for a public preview

- Keep Stable’s identity, updater, Homebrew cask, links, CLI and profile intact.
- Ship the launch guard to Stable first. Refuse the second app with instructions to quit the other completely, even when it is hidden. Never terminate it. Older Electron versions cannot enforce this themselves.
- Install `mycal` and `mycal-next` together. Each uses only its own app, socket and links.
- Offer an in-app copy on first launch, without a terminal command. Never overwrite either profile or replay pending changes twice.
- Pass shared desktop scenarios, native checks, signed upgrade and rollback tests before inviting users. Publish Next as a prerelease, never as GitHub’s latest stable release.

The steps below cover delivery and verification. Replacing Electron as Stable is a separate decision.

## Boundaries and rollout

Start from the released Electron 0.5.1 on `main`. Use the local `tauri` bookmark as a source of individual changes, not as a replacement tree. Keep the existing Stable release workflow usable at every step. Do not tag, publish, push, change a real profile or retire either app as part of this plan.

| Boundary                   | Stable                             | Next                               |
| -------------------------- | ---------------------------------- | ---------------------------------- |
| Application                | MyCal.app                          | MyCal Next.app                     |
| Bundle ID                  | `com.ahmedelgabri.mycal`           | `com.ahmedelgabri.mycal.tauri`     |
| Application Support folder | `MyCal`                            | `com.ahmedelgabri.mycal.tauri`     |
| Command and cask           | `mycal`                            | `mycal-next`                       |
| Event links                | `mycal://`                         | `mycal-next://`                    |
| Updates                    | Existing Electron feed             | Separate signed Tauri preview feed |
| Root commands              | `dev`, `build`, `dist`, `test:e2e` | Same commands with `:next`         |

- Keep runtime-specific imports in the Electron preload and the Tauri entry point. Keep Stable’s version in the root manifest and give Next an independent version source. Share source assets and contract fixtures, not writable build directories or runtime state.
- Run Node and pnpm at build time for Next, not as a shipped backend. Keep the native CLI in Rust. Keep one Storybook and check for duplicate React runtimes.
- Roll out the shared launch guard and any required export support in Stable **before** distributing Next. A second service must not start even if the first is launching or shutting down. On an unexpected lock error, stop safely and explain how to recover.
- An older app can ignore a lock. Test detection and refusal before a supported install is declared safe. If coverage is incomplete, keep Next private rather than promising protection the older binary cannot provide.
- Make the transfer a one-time copy into a new profile, not a synchronization protocol. Validate data before enabling background jobs. Do not infer consent for login items or Apple privacy permissions from copied preferences.
- CI can build both apps without releasing either. Keep Stable as the public default and require separate approval to publish Next. If Next fails, stop its distribution without changing Stable or deleting user data.

The comparison above uses Electron `ad9fbdec` and the native prototype `51e2dc4e`. See the native comparison in `tauri.tsv` for the individual samples; the earlier Tauri + Node experiment is not the proposed build.

## Implementation order

### 1. Verify the shared renderer and protect the existing Electron build ([#320](https://github.com/ahmedelgabri/MyCal/issues/320))

Keep Electron as Stable. Verify that a second build can reuse the UI through the existing `window.calendarBridge` contract. Fix only concrete blockers. No package split or directory moves are needed.

**Acceptance criteria**

- [x] Keep one root `package.json` and `pnpm-lock.yaml`. Leave `src/main`, `src/preload`, `src/cli`, `src/renderer` and `src/shared` in place. Keep the existing pnpm build settings, site and Storybook.
- [x] Confirm shared UI code uses the contract in `src/shared/api.ts` without importing a desktop runtime. Keep Electron IPC in the preload and main process. Reuse the current bridge rather than introducing a plugin framework.
- [x] Keep `pnpm dev`, `pnpm build`, `pnpm dist` and `pnpm test:e2e` targeting Stable. Keep the root version as Stable’s release source. This work must not trigger a new release.
- [x] Preserve `MyCal.app`, `com.ahmedelgabri.mycal`, the profile, Safe Storage identity, login item, `mycal`, `mycal://`, signing and `releases.json`.
- [x] Record the current package contents and renderer budget. Electron packages `out/**/*`, so identify a separate output location for Next before adding its build.
- [x] Run `nix develop --command pnpm check`, Electron end-to-end and package checks. Verify settings, account visibility, cached events and CLI behavior with an isolated 0.5.1 profile. If the existing boundaries pass, record the results and proceed to #321 without refactoring.

**Local baseline (Electron 0.5.1, f191d5fc).** No renderer or shared contract imports a desktop runtime. `pnpm check` passed (282 tests twice), as did all 80 desktop scenarios including Settings, account visibility and cached events. The ad-hoc arm64 package opened with a temporary profile. The bundled CLI reported 0.5.1; the CLI returned version 2 JSON for calendars, events and next over that profile’s socket.

Electron packages main, preload and renderer from `out/` into app.asar, plus brand assets, native EventKit and location helpers, the command wrapper and its separate JS bundle. Keep Next artifacts in `src-tauri/target/`. Renderer budgets in KiB: entry 583.7/650, initial JavaScript 849.5/890, CSS 109.1/115. Preload 7.3/15, main entry 5.6/40, initial main JS 475.3/510.

### 2. Build MyCal Next with Tauri from the existing renderer ([#321](https://github.com/ahmedelgabri/MyCal/issues/321))

Add the Tauri prototype to `main` as a second build target. Use the same React and FullCalendar source as Electron, not a second frontend. Bring over the required changes selectively; the prototype branch removed the Electron app.

Depends on #320.

**Acceptance criteria**

- [x] Keep the Rust backend, native CLI and WKWebView host in `src-tauri/`. Cargo owns Rust dependencies. Reuse the native helpers where applicable and keep Electron’s backend, preload, packaging and tests intact.
- [x] Build directly from `src/renderer` and `src/shared`. Use a Tauri-specific Vite entry point to install the same `window.calendarBridge` contract before the UI starts. Keep Tauri imports out of the Electron build and runtime checks out of shared components.
- [x] Add root commands `dev:next`, `build:next`, `dist:next`, `test:e2e:next` and `build:all`. Keep one JavaScript package and lockfile. Do not change Stable’s version to build Next.
- [x] Treat Stable and Next as release channels, not runtime names. For the trial, use Electron for Stable and Tauri for Next. Keep app identity and version selection separate from renderer code so both channels can later use the same runtime.
- [x] Give `MyCal Next.app` its own icon, bundle ID `com.ahmedelgabri.mycal.tauri`, profile, Keychain service, preferences, window state, login item and notifications. Use `mycal-next://` without claiming Stable’s links or changing the default .ics handler.
- [x] Keep Next output outside Electron’s `out/**/*` and isolate generated assets, tests and installers. Build in both orders and concurrently. Verify Stable contains no Next assets and Next bundles neither Node nor Electron.
- [ ] Verify a single UI change appears in both apps. Check that installing and removing either app leaves the other’s files, defaults and credentials intact. Keep the beta install, migration, update and Homebrew work in #324, #326 and #327.

### 3. Prevent Stable and Next from running at the same time ([#322](https://github.com/ahmedelgabri/MyCal/issues/322))

Allow both apps to be installed, but let only one own the calendar service per macOS user. A hidden or menu-bar-only app still counts as running.

Depends on #321.

**Acceptance criteria**

- [x] Acquire a shared, atomic, per-user launch lock before opening the profile or starting sync, writes, reminders or other services. Keep it through shutdown and write draining. Use a mechanism released by the OS on exit, not a stale PID file or a process-name check alone.
- [x] Keep normal same-app behavior: a second launch can focus the existing window or hand off a request. For the other channel, refuse startup without killing or activating the wrong app.
- [ ] Cover Finder, background launch, login, deep links, .ics files, CLI autostart, import and updater relaunch. Avoid repeated login prompts or restart loops.
- [x] Show the running app’s name and how to quit it. Example: “MyCal is already running. Choose MyCal → Quit MyCal Completely, then open MyCal Next.” Provide the reverse message for Stable. Never offer to force quit.
- [ ] Test both launch orders, simultaneous launches, a hidden window, a slow shutdown, crash recovery and same-channel relaunch. Confirm only one service can sync or deliver alerts.
- [ ] Ship the guard in Stable before Next. Detect running older builds and require a compatible Stable update for coexistence. Document and test the limitation that an older binary cannot honor a new lock; block preview rollout if the supported setup cannot enforce exclusion.

### 4. Install mycal and mycal-next side by side ([#323](https://github.com/ahmedelgabri/MyCal/issues/323))

Keep existing shell scripts working. A command must never silently connect to or start the other channel.

Depends on #321, #322.

**Acceptance criteria**

- [x] Keep `mycal` for Stable and expose `mycal-next` for Next in app bundles, manual installation, Homebrew, help, settings and shell examples.
- [ ] Route each command to its own profile socket, app bundle and event-link scheme, including cold starts, `open`, `next`, `events` and `calendars`.
- [x] If a command needs a service and the other app owns the lock, exit promptly with a nonzero status and actionable stderr. Keep stdout clean for JSON. Offline help and version commands must not start an app.
- [x] Test with neither app running, each app running or hidden, concurrent CLI launches, and stale sockets. Reject cross-channel links rather than forwarding them.
- [ ] Verify install, upgrade, unlink and uninstall leave the other command and unrelated user-owned files untouched.

### 5. Copy a Stable profile safely on first launch of Next ([#324](https://github.com/ahmedelgabri/MyCal/issues/324))

Let users bring their existing setup into Next without a terminal command or a bundled Electron runtime. Stable stays intact. The launch lock alone does not prevent duplicate writes across separate sessions.

Depends on #321, #322.

**Acceptance criteria**

- [x] Detect an existing Stable profile only on first launch of Next. Offer to copy or start fresh. Never merge with or overwrite an existing Next profile, including profiles made by the prototype. Do not run both calendar services during transfer.
- [x] Design a safe handoff for Electron Safe Storage, for example an export performed by a compatible Stable build. Re-encrypt for Next’s Keychain identity. Never put plaintext secrets in arguments, environment variables, logs or temporary files. Handle denied prompts and OAuth reauthentication explicitly.
- [ ] Check for pending or uncertain changes before copying. Require resolution in the owning app before transfer or switching profiles where replay is unsafe. Do not copy a live write queue or trigger a second block reconciliation, invitation, delete or reminder.
- [x] Stage a consistent SQLite snapshot, including committed WAL data, and copy supported account, feed, block, calendar, shortcut, appearance, notification and window preferences. Preserve the user’s existing login-item owner. Verify integrity and expected counts before atomic activation.
- [ ] Test interrupted import, low disk space, locked Keychain, malformed input, repeat launch and slow or offline providers. Show precise, credential-safe recovery instructions. A failed transfer must leave Stable usable.
- [x] Verify rollback without copying Next data back over Stable. Explain that local settings can diverge, sign-in may be needed and remote calendar changes persist.

### 6. Run shared desktop scenarios against Electron and Tauri in CI ([#325](https://github.com/ahmedelgabri/MyCal/issues/325))

Catch regressions in both runtimes without maintaining two copies of the same UI tests.

Depends on #320, #321.

**Acceptance criteria**

- [x] Keep Electron backend tests and add Rust tests for storage, sync and mutation safety. Use shared scenarios with small runtime-specific launch and bridge adapters.
- [x] Run Electron and WebKit scenarios with isolated profiles, local provider servers and a fake macOS helper. Keep a packaged WKWebView check for native behavior that Playwright WebKit cannot prove.
- [x] Exercise startup, scrolling, settings, editing, recurrence, offline recovery, invites, calendar blocks, feeds, CLI and updates. Test the launch guard and transfer failure cases as those features land.
- [x] Check both package layouts and bundle budgets. Build shared changes against both runtimes; never expose signing secrets to pull requests.
- [ ] Confirm test builds cannot touch real profiles, login items or credentials. Verify production binaries exclude test-only IPC.

### 7. Separate Stable and Next versions, updates and Homebrew releases ([#326](https://github.com/ahmedelgabri/MyCal/issues/326))

Release either app independently. A Next release must never change what existing Stable users download or install.

Depends on #320, #321, #323, #325.

**Acceptance criteria**

- [x] Keep Stable’s version, `vX.Y.Z` tags, latest GitHub release, DMG, ZIP, `releases.json` and `mycal` cask compatible with current installs.
- [x] Use one independent Next version source for package metadata, Rust, CLI and updater. Publish uniquely named prerelease assets and tags, for example `v0.6.0-next.1`. Never mark a preview as latest.
- [x] Give Next a dedicated signed updater feed with a stable channel URL, not `/releases/latest/download/tauri.json`. Verify signature, version, architecture and channel. Reject cross-channel updates, tampering and downgrades.
- [x] Use separate packaging paths, release triggers, release notes and Homebrew casks. `mycal-next` must install `MyCal Next.app` and `mycal-next` only. Check both uninstall and zap paths.
- [ ] Test no version change, Stable only, Next only, both changed and a retry after partial failure. Verify Developer ID signing, notarization, two-version updates and restart for each channel before public distribution.

### 8. Validate upgrades, rollback and performance before opening the Next preview ([#327](https://github.com/ahmedelgabri/MyCal/issues/327))

Make the preview decision from release-build evidence. Do not switch Stable users to Tauri as part of this work.

Depends on #322, #323, #324, #325, #326.

**Acceptance criteria**

- [ ] Upgrade an existing Electron 0.5.1 install to the guard-capable Stable version through the existing feed. Confirm access to the original accounts, settings, CLI, notifications and login item without installing Next.
- [ ] On a clean Mac and an upgraded Mac, install both builds. Verify mutual exclusion, import, channel-specific links and commands, offline restart, return to Stable and independent removal. Test the older Stable and downgrade cases explicitly.
- [ ] Use authorized test accounts for Google, iCloud, EventKit, Keychain, OAuth rotation, notifications, permissions, wake and calendar blocks. Check that no remote mutation or notification is duplicated across switches.
- [ ] Repeat the comparison with signed builds on the same hardware, empty and populated profiles, and a live-sync workload. Record first usable calendar, memory, CPU, build time, app size and DMG size. Keep results separate from the prototype measurements.
- [x] Document opt-in installation, switching, data limitations, rollback, reporting and how to pause a bad preview. Require an explicit release decision before publication. Keep any future replacement of Electron out of this rollout.
