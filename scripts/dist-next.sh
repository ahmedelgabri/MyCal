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
key="$(jq -r .plugins.updater.pubkey src-tauri/release.json)"
: "${key:?Missing the public key for updates in src-tauri/release.json}"

bundle=src-tauri/target/release/bundle
app="$bundle/macos/MyCal Next.app"
dist=src-tauri/target/dist
name="MyCal-Next-$version-arm64"
archive="$name.app.tar.gz"
rm -rf "$bundle" "$dist"
mkdir -p "$dist"

pnpm tauri build --config src-tauri/release.json

xcrun stapler validate "$app"
spctl --assess --type execute --verbose=2 "$app"
# With another identity, macOS would refuse this helper the key to MyCal's sign-ins, and the import would lose them.
codesign --verify --strict -R='identifier "com.ahmedelgabri.mycal" and anchor apple generic' "$app/Contents/MacOS/profile-key"

cp "$bundle/dmg/MyCal Next_${version}_aarch64.dmg" "$dist/$name.dmg"
cp "$app.tar.gz" "$dist/$archive"

# Tauri only warns when the private key does not belong to the public key in the app. Every installed copy
# would then refuse the update.
base64 -d <<<"$key" >"$bundle/key.pub"
base64 -d <"$app.tar.gz.sig" >"$bundle/update.minisig"
minisign -V -p "$bundle/key.pub" -x "$bundle/update.minisig" -m "$dist/$archive"

jq -n --arg version "$version" --rawfile signature "$app.tar.gz.sig" \
	--arg url "https://github.com/ahmedelgabri/MyCal/releases/download/v$version/$archive" \
	'{version: $version, platforms: {"darwin-aarch64": {url: $url, signature: $signature}}}' >"$dist/mycal-next.json"
