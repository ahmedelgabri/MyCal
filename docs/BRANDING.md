# Branding

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/mark-dark.svg">
  <img src="brand/mark-light.svg" alt="The MyCal mark" width="64" height="64">
</picture>

The mark is a half sun with three rays on a horizon, and two shorter lines under it: a new day on the calendar. On a rounded tile it is the app icon. Each theme colors the icon its own way, for a light and for a dark Mac. Classic, the default, is all in ink.

| Theme    | Light: tile, drawing | Dark: tile, drawing  |
| -------- | -------------------- | -------------------- |
| Classic  | `#f7f7f5`, `#1f1f1f` | `#191919`, `#f2f2f2` |
| Daylight | `#9fcbf5`, `#1e3f9e` | `#14224f`, `#ffc98a` |
| Pebble   | `#ece8f2`, `#6a4bd8` | `#15121c`, `#a58cff` |
| Dial     | `#ece6d6`, `#1f5c4a` | `#0c1b17`, `#73c2a3` |

The shapes and these colors have one home: `ICONS` and the paths in `src/renderer/app-icon.ts`. Everything else is drawn from it.

| Where | File | Made by |
| --- | --- | --- |
| The shapes and each theme's colors | `src/renderer/app-icon.ts` | Hand |
| App icon on macOS 26 and later, in every icon style | `build/icon.icon`, a layered Icon Composer file with the same shapes as two SVG layers | Hand or Icon Composer |
| App icon on older macOS, and the DMG | `build/icon.icns`, in Classic's colors | `scripts/draw-icon-files.sh` |
| Dock icon while MyCal runs | Drawn by the window for the theme in use, or the one picked in Settings. In the Clear and Tinted icon styles of macOS 26, macOS draws it from `build/icon.icon` instead | The window, from `app-icon.ts` |
| Dock icon for the first moment of a start in development | `resources/brand/dock-icon-light.png`, `dock-icon-dark.png` | `scripts/draw-icon-files.sh` |
| Badge of MyCal Next and MyCal Alpha | `build/badges/next.svg`, `alpha.svg`, with letters from Inter. `scripts/tauri-assets.mjs` adds it to the app icon as a layer, and `src-tauri/desktop.m` draws it over the Dock icon | Hand |
| Menu bar | `resources/brand/trayTemplate.png`, `trayTemplate@2x.png`; macOS colors it | `scripts/draw-icon-files.sh` |
| Menu bar of MyCal Next and MyCal Alpha, with an "N" or an "A" | `build/badges/menu-bar-next.png`, `menu-bar-alpha.png`, each with a file at `@2x` | `scripts/draw-icon-files.sh` |
| Logo in the sidebar | `Mark` in `src/renderer/kit/AppIcon.tsx`, in the theme's `--logo-sun` and `--logo-land` | The window |
| Icons in Settings and the first run | `AppIcon` and `IconPicker` in `src/renderer/kit/AppIcon.tsx` | The window |
| The mark and each theme's icon as SVG, for the README and these docs | `docs/brand/` | `scripts/draw-icon-files.sh` |

After a change to the shapes or to a theme's icon colors, run `scripts/draw-icon-files.sh`, and change `build/icon.icon` to match. The script runs Electron and macOS's `iconutil`, so it works on a Mac in the dev shell only.
