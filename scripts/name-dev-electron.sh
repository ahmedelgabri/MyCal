#!/usr/bin/env bash
# Gives the Electron that `pnpm dev` runs MyCal's name, so the app switcher (Cmd-Tab) and the menu bar
# say "MyCal" and not "Electron". macOS takes that name from the Info.plist of the program that runs,
# which in development is the stock Electron.app in node_modules. A packaged build has its own.
#
# The stock Electron.app is only signed by the linker, with no seal over its files, so the change does
# not break its signature. `install-electron` puts the stock file back, so this runs after it each time.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
plist="$root/node_modules/electron/dist/Electron.app/Contents/Info.plist"

[[ "$(uname)" == "Darwin" && -f "$plist" ]] || exit 0
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleName' "$plist")" == "MyCal" ]] && exit 0

/usr/libexec/PlistBuddy -c 'Set :CFBundleName MyCal' -c 'Set :CFBundleDisplayName MyCal' "$plist"
# macOS remembers a program's name by its folder's date.
touch "$root/node_modules/electron/dist/Electron.app"
