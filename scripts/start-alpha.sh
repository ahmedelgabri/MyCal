#!/usr/bin/env bash
# Starts the bundled MyCal Alpha with an empty profile, and asks it for the calendars through its command.
set -euo pipefail

binary="experiments/rune/target/MyCal Alpha.app/Contents/MacOS/mycal-alpha"
MYCAL_ALPHA_PROFILE="$(mktemp -d)"
MYCAL_ALPHA_SOCKET="$MYCAL_ALPHA_PROFILE/mycal-alpha.sock"
export MYCAL_ALPHA_PROFILE MYCAL_ALPHA_SOCKET
"$binary" &
app=$!
trap 'kill "$app" 2>/dev/null || true; wait "$app" 2>/dev/null || true; rm -rf "$MYCAL_ALPHA_PROFILE"' EXIT

for _ in {1..60}; do
	if [[ -S "$MYCAL_ALPHA_SOCKET" ]]; then break; fi
	sleep 0.5
done
"$binary" --cli calendars --json
# It must still be there after the window has drawn.
sleep 3
kill -0 "$app"
