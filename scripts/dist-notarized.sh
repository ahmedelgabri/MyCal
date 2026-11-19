#!/usr/bin/env bash
# Builds, signs and notarizes MyCal on this Mac, like the release build in CI.
#
# The Developer ID certificate comes from the login keychain. The App Store Connect API key comes from
# 1Password, for this one build: it is not kept in the shell's environment, and the key file is removed
# when the build ends. The README, "Build, sign and release", says how the 1Password item looks.
#
# Usage: MYCAL_NOTARY_ITEM="op://<vault>/<item>" scripts/dist-notarized.sh [electron-builder options]
set -euo pipefail

item="${MYCAL_NOTARY_ITEM:-}"
if [[ "$item" != op://*/* ]]; then
	echo "Set MYCAL_NOTARY_ITEM to the 1Password item with the notarization key, as op://<vault>/<item>." >&2
	exit 2
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# electron-builder wants the key as a file.
op read --out-file "$work/AuthKey.p8" "$item/AuthKey.p8" >/dev/null
APPLE_API_KEY="$work/AuthKey.p8"
APPLE_API_KEY_ID="$(op read "$item/APPLE_API_KEY_ID")"
APPLE_API_ISSUER="$(op read "$item/APPLE_API_ISSUER")"
export APPLE_API_KEY APPLE_API_KEY_ID APPLE_API_ISSUER

pnpm dist "$@"

# electron-builder skips notarization without an error when something is missing.
xcrun stapler validate dist/mac-arm64/MyCal.app
spctl --assess --type execute --verbose=2 dist/mac-arm64/MyCal.app
