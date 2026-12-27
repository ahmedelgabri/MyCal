#!/usr/bin/env bash
# Draws the icon files that are kept in the repo, from the shapes and colors in src/renderer/app-icon.ts:
# in Classic's colors, the Dock pictures for the first moment in development, the menu bar pictures and
# build/icon.icns for macOS before 26; and the SVGs in docs/brand, which the README shows. Run it after the
# drawing or a theme's icon colors change.
#
# build/icon.icon (the layered file for macOS 26) is not drawn here: its two SVG layers hold the same
# shapes and are changed by hand or in Icon Composer.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

"$root/node_modules/.bin/electron" "$root/scripts/draw-icon-files.mjs" "$root" "$tmp"

cp "$tmp"/dock-icon-light.png "$tmp"/dock-icon-dark.png "$tmp"/trayTemplate.png "$tmp"/trayTemplate@2x.png "$root/resources/brand/"
cp "$tmp"/menu-bar-*.png "$root/build/badges/"
cp "$tmp"/mark-*.svg "$tmp"/icon-*.svg "$root/docs/brand/"

set="$tmp/MyCal.iconset"
mkdir "$set"
for size in 16 32 128 256 512; do
  cp "$tmp/icns-$size.png" "$set/icon_${size}x${size}.png"
  cp "$tmp/icns-$((size * 2)).png" "$set/icon_${size}x${size}@2x.png"
done
iconutil -c icns "$set" -o "$root/build/icon.icns"
echo "Drew the icon files."
