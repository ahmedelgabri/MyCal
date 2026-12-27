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

`MYCAL_ROUNDS=3 MYCAL_ELECTRON_REFERENCE=$PWD pnpm measure:start` in the root of the repository measures the three apps with the same 677 events. It needs a build that drives its own window:

```sh
nix develop ../.. --command cargo build --release --features measure \
  --config 'profile.release.package.mycal.debug-assertions=true'
```

Leave the Mac alone while it runs: a covered window draws nothing.

Medians of three rounds on an M4 Max, 27 December 2026:

|                           | MyCal   | MyCal Next | MyCal Alpha |
| ------------------------- | ------- | ---------- | ----------- |
| Start to window           | 236 ms  | 180 ms     | 164 ms      |
| Start to first event      | 351 ms  | 464 ms     | 296 ms      |
| Go to the next week       | 161 ms  | 248 ms     | 51 ms       |
| Scroll across the days    | 87 fps  | 90 fps     | 111 fps     |
| Longest frame of it       | 100 ms  | 95 ms      | 25 ms       |
| Scroll down the hours     | 120 fps | 116 fps    | 119 fps     |
| Longest frame of it       | 10 ms   | 94 ms      | 17 ms       |
| Memory after the start    | 469 MiB | 276 MiB    | 150 MiB     |
| Memory after scrolling    | 937 MiB | 703 MiB    | 422 MiB     |
| Memory after 12 s of rest | 321 MiB | 355 MiB    | 159 MiB     |
| CPU time of the scrolling | 5.5 s   | 8.7 s      | 2.8 s       |
| Energy of the scrolling   | 14 J    | 63 J       | 10 J        |

## What is different from MyCal

Left out:

- Calendars on this Mac, which MyCal loses in January 2027 (#233).
- An update by a user who is not an administrator of the Mac. MyCal asks for a password then; MyCal Alpha says that it could not install the update.

Not the same:

- Dates in other languages than English come from macOS, and MyCal's from Chromium. About one in six differs a little, such as a point after a short month.
- Settings names the command `mycal-alpha`.
- A blurred window behind a dialog differs by 1 to 9 of 255 color levels.
- The month and the clock of the date fields stay inside the window, and have no layout from right to left. Chromium's can go over its edge.
- The picture of what you drag stays inside the window. After a drop that nothing takes, it slides back only from there, in 0.3 seconds, which was not measured against macOS.
- Text fields have a menu for the right mouse button. MyCal has none.
- "Speech" in the Edit menu works only with selected text. macOS adds its own lines to this menu, such as Writing Tools and AutoFill.

Rune is a pre-release: its API changes, and this copy is fixed at one commit.
