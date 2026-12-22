#!/usr/bin/env bash
# Check the actual release layout, not the binaries next to the development executable.
set -euo pipefail
app="src-tauri/target/release/bundle/macos/MyCal Next.app"
code="$app/Contents/MacOS"
resources="$app/Contents/Resources"
version=$(cargo pkgid --manifest-path src-tauri/Cargo.toml | cut -d@ -f2)
codesign --verify --deep --strict --verbose=2 "$app"
for executable in mycal eventkit-helper; do
  test -x "$code/$executable"
  codesign --verify --strict "$code/$executable"
done
test -s "$resources/Assets.car"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIconName' "$app/Contents/Info.plist")" = icon
test ! -e "$code/node"
test ! -e "$resources/service"
test ! -e "$resources/bin/node-LICENSE"
test "$("$resources/bin/mycal-next" --version)" = "mycal-next $version"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist")" = "$version"
