# MyCal in Rune

An experiment: the whole of MyCal in [Rune](https://github.com/anomalyco/rune), a UI framework for Rust that draws with Metal and has no web view. The window is written again in Rust after MyCal's own. Everything behind it (accounts, sync, blocks, notifications, the `mycal` command) is the backend of MyCal Next in `src-tauri`, built without Tauri.

"MyCal Rune" is an app of its own, with its own data, menu bar item and links (`mycal-rune:`). Its command is `mycal`, as in MyCal: only one of the two can be on your PATH. At its first start it copies the data, settings and sign-ins of MyCal, as MyCal Next does.

## Run it

Rune is not on crates.io, and MyCal needs a few changes to it (`rune.patch`). `vendor.sh` fetches the right version and applies them.

```sh
cd experiments/rune
./vendor.sh
nix develop ../.. --command node bundle.ts     # makes "target/MyCal Rune.app"
nix develop ../.. --command cargo test
```

The bundle is signed with your Developer ID certificate. macOS gives the key of MyCal's sign-ins only to a program of the same team, so without the certificate `bundle.ts` stops.

For a sign-in with Google the bundle needs the client that MyCal is built with: `node --env-file=../../.env.local bundle.ts`.

The builds take several GB. `target` and `vendor` can be deleted at any time.

## Compare it with MyCal

`compare/compare.ts` draws MyCal and MyCal Rune with the same data, clock and size, and counts the pixels that differ. `compare/shots.ts` has the list of pictures: every view, dialog, menu and Settings tab, in the four themes, light and dark, and what moves, halfway.

```sh
pnpm build                                                       # MyCal's window
nix develop ../.. --command cargo build --features tooling
nix develop ../.. --command node compare/compare.ts              # all, or names: week form
```

`target/compare/<name>.diff.png` shows where a picture differs. It needs a Retina screen.

Result on 27 December 2026, as the part of the pixels that differ by more than 3 of 255 color levels ("by a lot" is 64 levels or more):

| Pictures                 | Count | Median | Most  | Most that differs by a lot |
| ------------------------ | ----- | ------ | ----- | -------------------------- |
| At rest                  | 170   | 0.13 % | 2.6 % | 0.18 %                     |
| Halfway through a motion | 76    | 0.18 % | 7.8 % | 0.24 %                     |

The usual rest is the soft edge of letters, where Rune and Chromium round a little differently. The high numbers are mostly blurred windows behind a dialog.

## Speed

`MYCAL_ROUNDS=3 MYCAL_ELECTRON_REFERENCE=$PWD pnpm measure:start` in the root of the repository measures the three apps with the same 677 events. It needs a build that drives its own window:

```sh
nix develop ../.. --command cargo build --release --features measure \
  --config 'profile.release.package.mycal.debug-assertions=true'
```

Leave the Mac alone while it runs: a covered window draws nothing.

Medians of three rounds on an M4 Max, 27 December 2026:

|                           | MyCal   | MyCal Next | MyCal Rune |
| ------------------------- | ------- | ---------- | ---------- |
| Start to window           | 236 ms  | 180 ms     | 164 ms     |
| Start to first event      | 351 ms  | 464 ms     | 296 ms     |
| Go to the next week       | 161 ms  | 248 ms     | 51 ms      |
| Scroll across the days    | 87 fps  | 90 fps     | 111 fps    |
| Longest frame of it       | 100 ms  | 95 ms      | 25 ms      |
| Scroll down the hours     | 120 fps | 116 fps    | 119 fps    |
| Longest frame of it       | 10 ms   | 94 ms      | 17 ms      |
| Memory after the start    | 469 MiB | 276 MiB    | 150 MiB    |
| Memory after scrolling    | 937 MiB | 703 MiB    | 422 MiB    |
| Memory after 12 s of rest | 321 MiB | 355 MiB    | 159 MiB    |
| CPU time of the scrolling | 5.5 s   | 8.7 s      | 2.8 s      |
| Energy of the scrolling   | 14 J    | 63 J       | 10 J       |

## What is different from MyCal

Left out:

- Calendars on this Mac, which MyCal loses in January 2027 (#233).
- Updates. "Check for Updates…" says that this build has none.

Not the same yet:

- Dates that you type or read are in English only. MyCal follows the language of the Mac.
- A change of the Mac's time zone does nothing to a form that is open.
- Descriptions with HTML know the 20 most common named characters, such as `&nbsp;`.
- The pop-up calendar and time list of the date fields are drawn by MyCal Rune. In MyCal they are Chromium's.
- Number fields have no small arrows, and take any text until you save.
- Tooltips, and the picture under the pointer while you drag a calendar or a time zone, are Rune's own.
- The Edit menu has no "Paste and Match Style", "Delete" and "Speech". "Zoom In" shows ⌘= in place of ⌘+.
- What is behind an open menu or card does not light up under the pointer.
- A blurred window behind a dialog differs by 1 to 9 of 255 color levels.
- Rune is a pre-release: its API changes, and this copy is fixed at one commit.
