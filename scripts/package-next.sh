#!/usr/bin/env bash
set -euo pipefail

version=$(cargo pkgid --locked --manifest-path src-tauri/Cargo.toml | cut -d@ -f2)
node scripts/next-version.mjs '' "$version" >/dev/null
: "${MYCAL_TAURI_UPDATE_KEY:?Missing Next updater public key}"
: "${TAURI_SIGNING_PRIVATE_KEY:?Missing Next updater signing key}"
config=$(jq -cn --arg key "$MYCAL_TAURI_UPDATE_KEY" \
  '{plugins:{updater:{pubkey:$key}},bundle:{createUpdaterArtifacts:true}}')
args=()
if [[ ${1:-} == --fixture ]]; then
  args+=(--config src-tauri/adhoc.json)
else
  : "${APPLE_SIGNING_IDENTITY:?Missing Developer ID}" "${APPLE_API_KEY_PATH:?Missing notarization key}"
fi
pnpm exec tauri build --ci --config "$config" "${args[@]}"
pnpm test:packaged:next
pnpm bundle-budget:next
bundle=src-tauri/target/release/bundle
if [[ ${1:-} != --fixture ]]; then
  xcrun stapler validate "$bundle/macos/MyCal Next.app"
  spctl --assess --type execute "$bundle/macos/MyCal Next.app"
fi
dir=src-tauri/target/next-dist
mkdir -p "$dir"
name="MyCal-Next-$version-arm64"
archive="$name.app.tar.gz"
cp "$bundle/dmg/MyCal Next_${version}_aarch64.dmg" "$dir/$name.dmg"
cp "$bundle/macos/MyCal Next.app.tar.gz" "$dir/$archive"
jq -n --arg version "$version" --rawfile signature "$bundle/macos/MyCal Next.app.tar.gz.sig" \
  --arg url "https://github.com/ahmedelgabri/MyCal/releases/download/v$version/$archive" \
  '{version:$version,platforms:{"darwin-aarch64":{url:$url,signature:($signature | rtrimstr("\n"))}}}' > "$dir/mycal-next.json"
cargo run --locked --manifest-path src-tauri/Cargo.toml --example check-update
