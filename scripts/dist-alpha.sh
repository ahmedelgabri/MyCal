#!/usr/bin/env bash
# Builds, signs and notarizes MyCal Alpha, checks the result, and puts the files of a release in
# experiments/rune/target/dist. CI runs it; docs/RELEASING.md names the variables it needs. The Developer ID
# certificate comes from the keychain.
#
# Usage: scripts/dist-alpha.sh <version>
set -euo pipefail

version="$1"
: "${TAURI_SIGNING_PRIVATE_KEY:?Missing the key that signs updates}"
: "${APPLE_API_ISSUER:?Missing issuer}" "${APPLE_API_KEY:?Missing key ID}" "${APPLE_API_KEY_PATH:?Missing Apple API key}"

target=experiments/rune/target
app="$target/MyCal Alpha.app"
dist="$target/dist"
name="MyCal-Alpha-$version-arm64"
archive="$dist/$name.app.tar.gz"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
rm -rf "$dist"
mkdir -p "$dist" "$work/dmg"

MYCAL_ALPHA_RELEASE=true node experiments/rune/bundle.ts

ditto -c -k --keepParent "$app" "$work/app.zip"
xcrun notarytool submit "$work/app.zip" --wait --timeout 30m \
	--key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER"
# This fails when Apple did not accept the app, which notarytool only prints.
xcrun stapler staple "$app"
scripts/check-notarized.sh "$app"

ditto "$app" "$work/dmg/MyCal Alpha.app"
ln -s /Applications "$work/dmg/Applications"
hdiutil create -quiet -volname "MyCal Alpha" -srcfolder "$work/dmg" -format ULMO "$dist/$name.dmg"
codesign --sign "${APPLE_SIGNING_IDENTITY:-Developer ID Application}" --timestamp "$dist/$name.dmg"

# Without the variable, macOS adds a file of its own for each file with extended attributes.
COPYFILE_DISABLE=1 /usr/bin/tar -czf "$archive" -C "$target" "MyCal Alpha.app"
# The updater checks that the signature is for the version that the feed names.
pnpm tauri signer sign --app-version "$version" "$archive" >/dev/null
mv "$archive.sig" "$work/"
scripts/update-feed.sh "$version" "$archive" "$work/${archive##*/}.sig" >"$dist/mycal-alpha.json"
