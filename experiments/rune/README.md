# Week view in Rune

An experiment: MyCal's week view in [Rune](https://github.com/anomalyco/rune), a UI framework for Rust that draws with Metal and has no web view. It shows events, overlaps and the all-day row, scrolls in both directions, and moves an event when you drag it. A move changes only the screen. It has no sign-in, sync, editor, sidebar or other views.

Measured on 26 December 2026 with `pnpm measure:start`: the same 3,000 events, 677 of them drawn, a 1280×820 window, and the median of three rounds. The Rune window holds only the week view, so its lead over the complete apps would shrink in a full port.

|                                  | MyCal (Electron) | MyCal Next (Tauri) | Rune, week view only |
| -------------------------------- | ---------------: | -----------------: | -------------------: |
| Start to window                  |           245 ms |             189 ms |               129 ms |
| Start to first visible event     |           359 ms |             473 ms |               162 ms |
| Next week                        |           161 ms |             246 ms |                25 ms |
| Scroll across, average           |           87 fps |             94 fps |              116 fps |
| Scroll across, longest frame     |            92 ms |              92 ms |                42 ms |
| Scroll down, average             |          120 fps |            116 fps |              120 fps |
| Memory 3 s after the first event |          468 MiB |            272 MiB |               96 MiB |
| Memory just after scrolling      |          936 MiB |            699 MiB |              368 MiB |
| Memory after 12 s at rest        |          311 MiB |            354 MiB |              113 MiB |

The Rune program is 27.8 MB, and 43.6 MB with Rune's default features. The complete MyCal Next app is 27.5 MB.

To run it, put a copy of `events.db` and `calendars.json` in a folder, then:

```sh
MYCAL_RUNE_DATA=/path/to/the/folder nix develop ../.. --command cargo run --release
```

To compare all three, build this and MyCal Next first, then run `pnpm measure:start` with `MYCAL_ELECTRON_REFERENCE` set to a checkout of `main`.
