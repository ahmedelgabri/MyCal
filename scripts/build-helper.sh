#!/usr/bin/env bash
# Builds the EventKit helper for Apple Silicon. Skips the build when the
# binary is newer than its sources, so dev startup stays fast.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/native/eventkit-helper"
out="$root/resources/bin/eventkit-helper"

if [[ -f "$out" && "$out" -nt "$src/main.swift" && "$out" -nt "$src/Info.plist" ]]; then
  exit 0
fi

mkdir -p "$(dirname "$out")"
# The embedded Info.plist carries the calendar usage text when the helper
# runs on its own, for example from a terminal.
xcrun swiftc -O \
  -target arm64-apple-macos14.0 \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker "$src/Info.plist" \
  -o "$out" \
  "$src/main.swift"
echo "Built $out"
