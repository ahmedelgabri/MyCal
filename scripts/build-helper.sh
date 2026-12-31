#!/usr/bin/env bash
# Builds the Contacts helper and the location module for Apple Silicon. Skips
# each one when it is newer than its sources, so dev startup stays fast.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
bin="$root/resources/bin"
if [[ ${1:-} == tauri ]]; then bin="$root/src-tauri/target/assets"; fi
mkdir -p "$bin"

src="$root/native/eventkit-helper"
out="$bin/eventkit-helper"
if [[ ! -f "$out" || "$src/main.swift" -nt "$out" || "$src/Info.plist" -nt "$out" ]]; then
  # The embedded Info.plist carries the Contacts usage text when the helper
  # runs on its own, for example from a terminal.
  xcrun swiftc -O \
    -target arm64-apple-macos14.0 \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker "$src/Info.plist" \
    -o "$out" \
    "$src/main.swift"
  echo "Built $out"
fi

if [[ ${1:-} == tauri ]]; then
  src="$root/native/profile-key"
  out="$bin/profile-key"
  if [[ ! -f "$out" || "$src/main.m" -nt "$out" || "$src/Info.plist" -nt "$out" ]]; then
    # codesign takes the identifier that the Keychain knows from the embedded Info.plist.
    xcrun clang -O2 -fobjc-arc -Wno-deprecated-declarations \
      -target arm64-apple-macos14.0 \
      -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker "$src/Info.plist" \
      -framework Foundation -framework Security \
      -o "$out" \
      "$src/main.m"
    echo "Built $out"
  fi
  exit 0
fi

# A Node-API module, so one build loads in any Electron version. Its headers come with Node.
src="$root/native/location/location.m"
out="$bin/location.node"
if [[ ! -f "$out" || "$src" -nt "$out" || "$root/native/secondary-dates.h" -nt "$out" ]]; then
  headers="$(node -p "require('node:path').join(process.execPath, '..', '..', 'include', 'node')")"
  xcrun clang -O2 -fobjc-arc \
    -target arm64-apple-macos14.0 \
    -bundle -undefined dynamic_lookup \
    -I "$headers" \
    -framework Foundation -framework CoreLocation -framework MapKit \
    -o "$out" \
    "$src"
  echo "Built $out"
fi
