#!/usr/bin/env bash
# Builds, signs and notarizes MyCal Next, checks the result, and puts the files of a release in
# src-tauri/target/dist. CI runs it; docs/RELEASING.md names the variables it needs.
#
# Usage: scripts/dist-next.sh <version>
set -euo pipefail

version="$1"
: "${TAURI_SIGNING_PRIVATE_KEY:?Missing the key that signs updates}"
# Tauri skips notarization with only a warning when one of these is missing.
: "${APPLE_API_ISSUER:?Missing issuer}" "${APPLE_API_KEY:?Missing key ID}" "${APPLE_API_KEY_PATH:?Missing Apple API key}"

bundle=src-tauri/target/release/bundle
app="$bundle/macos/MyCal Next.app"
dist=src-tauri/target/dist
name="MyCal-Next-$version-arm64"
archive="$name.app.tar.gz"
rm -rf "$bundle" "$dist"
mkdir -p "$dist"

pnpm tauri build --config src-tauri/release.json

scripts/check-notarized.sh "$app"

cp "$bundle/dmg/MyCal Next_${version}_aarch64.dmg" "$dist/$name.dmg"
cp "$app.tar.gz" "$dist/$archive"

scripts/update-feed.sh "$version" "$dist/$archive" "$app.tar.gz.sig" >"$dist/mycal-next.json"
