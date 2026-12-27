# MyCal Alpha

The whole of MyCal in [Rune](https://github.com/anomalyco/rune), a UI framework for Rust that draws with Metal and has no web view. The window is written again in Rust after MyCal's own. Everything behind it (accounts, sync, blocks, notifications, the command for the terminal) is the backend of MyCal Next in `src-tauri`, built without Tauri.

"MyCal Alpha" is an app of its own, with its own data, menu bar item, command (`mycal-alpha`), links (`mycal-alpha:`) and version (in `Cargo.toml`). It runs next to MyCal and MyCal Next. [For testers](../../docs/ALPHA.md) · [How it is released](../../docs/RELEASING.md#mycal-alpha). At its first start it copies the data, settings and sign-ins of MyCal, as MyCal Next does.

## Run it

Rune is not on crates.io, and MyCal needs a few changes to it (`rune.patch`). `vendor.sh` fetches the right version and applies them.

```sh
cd experiments/rune
./vendor.sh
nix develop ../.. --command node bundle.ts     # makes "target/MyCal Alpha.app"
nix develop ../.. --command cargo test
```

The bundle is signed with your Developer ID certificate. macOS gives the key of MyCal's sign-ins only to a program of the same team, so without the certificate `bundle.ts` stops.

For a sign-in with Google the bundle needs the client that MyCal is built with: `node --env-file=../../.env.local bundle.ts`.

A build made on a Mac does not update itself: "Check for Updates…" says so. The builds take several GB. `target` and `vendor` can be deleted at any time.

## Compare it with MyCal

`compare/compare.ts` draws MyCal and MyCal Alpha with the same data, clock and size, and counts the pixels that differ. `compare/shots.ts` has the list of pictures: every view, dialog, menu and Settings tab, in the four themes, light and dark, and what moves, halfway.

```sh
pnpm build                                                       # MyCal's window
nix develop ../.. --command cargo build --features tooling
nix develop ../.. --command node compare/compare.ts              # all, or names: week form
```

`target/compare/<name>.diff.png` shows where a picture differs. It needs a Retina screen.

Result on 27 December 2026, as the part of the pixels that differ by more than 3 of 255 color levels ("by a lot" is 64 levels or more):

| Pictures                 | Count | Median | Most  | Most that differs by a lot |
| ------------------------ | ----- | ------ | ----- | -------------------------- |
| At rest                  | 180   | 0.13 % | 2.6 % | 0.18 %                     |
| Halfway through a motion | 76    | 0.19 % | 7.8 % | 0.24 %                     |

The usual rest is the soft edge of letters, where Rune and Chromium round a little differently. The high numbers are mostly blurred windows behind a dialog.

## Speed

27 December 2026, M4 Max with a 120 Hz screen, on AC power. Release builds, a copy of the same profile with 3,000 events, a window of 1280 × 820, medians in alternating order. Window: five starts. Background: three runs of ten seconds. Sync: two runs of 65 seconds with one scheduled sync.

| Measure                                     | MyCal     | MyCal Next | MyCal Alpha |
| ------------------------------------------- | --------- | ---------- | ----------- |
| App size                                    | 263 MB    | 26 MB      | 43 MB       |
| Start to window                             | 249 ms    | 193 ms     | 190 ms      |
| Start to first event visible                | 363 ms    | 489 ms     | 314 ms      |
| Next week                                   | 232 ms    | 254 ms     | 83 ms       |
| Open the event form                         | 22 ms     | 64 ms      | 42 ms       |
| Frame rate                                  | 122 fps   | 121 fps    | 116 fps     |
| Memory, window open                         | 472 MiB   | 273 MiB    | 155 MiB     |
| Memory after navigation and the form        | 1,081 MiB | 607 MiB    | 435 MiB     |
| CPU time for navigation and the form        | 601 ms    | 622 ms     | 262 ms      |
| Energy for navigation and the form          | 1.6 J     | 2.1 J      | 0.8 J       |
| Memory in the background                    | 77 MiB    | 14 MiB     | 27 MiB      |
| CPU time in the background, a minute's sync | 171 ms    | 19 ms      | 73 ms       |
| Energy in the background, a minute's sync   | 122 mJ    | 27 mJ      | 35 mJ       |

Three rounds of scrolling, 360 frames each way:

| Measure                   | MyCal   | MyCal Next | MyCal Alpha |
| ------------------------- | ------- | ---------- | ----------- |
| Across the days           | 87 fps  | 83 fps     | 109 fps     |
| Longest frame of it       | 100 ms  | 97 ms      | 33 ms       |
| Frames of it over 12.5 ms | 17      | 20         | 29          |
| Down the hours            | 120 fps | 116 fps    | 119 fps     |
| Longest frame of it       | 9 ms    | 86 ms      | 17 ms       |
| Memory after scrolling    | 936 MiB | 694 MiB    | 420 MiB     |
| Memory after 12 s of rest | 321 MiB | 357 MiB    | 158 MiB     |
| CPU time of the scrolling | 5.8 s   | 9.3 s      | 2.5 s       |
| Energy of the scrolling   | 14 J    | 52 J       | 6 J         |

The frame rate of MyCal Alpha comes from the scrolling rounds, where each frame moves the calendar by a point: Rune shows a frame only when it changes something.

To measure again, build MyCal Next as [TAURI.md](../../docs/TAURI.md#measured-against-main) says, and here a build that drives its own window:

```sh
nix develop ../.. --command cargo build --release --features measure \
  --config 'profile.release.package.mycal.debug-assertions=true'
```

Then run `MYCAL_ELECTRON_REFERENCE=$PWD pnpm measure:start` in the root of the repository, with `MYCAL_MODE` set to `window`, `scroll`, `background` or `sync`, and `MYCAL_ROUNDS` to the number of rounds. Leave the Mac alone while `window` and `scroll` run, on a Space without a full-screen app: a window that does not show draws nothing.

## What is different from MyCal

Left out:

- Calendars on this Mac, which MyCal loses in January 2027 (#233).

Not the same:

- Dates in other languages than English come from macOS, and MyCal's from Chromium. About one in six differs a little, such as a point after a short month.
- Settings names the command `mycal-alpha`.
- A blurred window behind a dialog differs by 1 to 9 of 255 color levels.
- The month and the clock of the date fields stay inside the window, and have no layout from right to left. Chromium's can go over its edge.
- The picture of what you drag stays inside the window. After a drop that nothing takes, it slides back only from there, in 0.3 seconds, which was not measured against macOS.
- Text fields have a menu for the right mouse button. MyCal has none.
- "Speech" in the Edit menu works only with selected text. macOS adds its own lines to this menu, such as Writing Tools and AutoFill.

Rune is a pre-release: its API changes, and this copy is fixed at one commit.
