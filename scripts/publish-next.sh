#!/usr/bin/env bash
# Only the manual Next workflow may call this. Never replace a published binary on retry.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${GITHUB_EVENT_NAME:-} == workflow_dispatch && ${GITHUB_REF:-} == refs/heads/main ]]
[[ ${GITHUB_REPOSITORY:-} == ahmedelgabri/MyCal ]]
: "${HOMEBREW_TAP_TOKEN:?Missing tap token}" "${MYCAL_TAURI_UPDATE_KEY:?Missing Next public key}"
node scripts/next-version.mjs '' "$VERSION" >/dev/null
test "$VERSION" = "$(cargo pkgid --locked --manifest-path src-tauri/Cargo.toml | cut -d@ -f2)"
dir=src-tauri/target/next-dist
base="MyCal-Next-$VERSION-arm64"
tag="v$VERSION"
if [[ $MODE == new ]]; then
  gh release create "$tag" "$dir/$base.dmg" "$dir/$base.app.tar.gz" "$dir/mycal-next.json" \
    --target "$GITHUB_SHA" --title "MyCal Next $VERSION" --prerelease --latest=false \
    --notes "Opt-in preview. Read the [installation and rollback guide](https://github.com/$GITHUB_REPOSITORY/blob/$GITHUB_SHA/docs/NEXT.md) before installing."
else
  test "$MODE" = resume
  pnpm tauri:assets
fi
test "$(gh release view "$tag" --json isPrerelease,isDraft --jq '.isPrerelease and (.isDraft|not)')" = true
url="https://github.com/$GITHUB_REPOSITORY/releases/download/$tag"
mkdir -p "$dir"
for file in "$base.dmg" "$base.app.tar.gz" mycal-next.json; do
  curl -fsSL --retry 3 "$url/$file" -o "$dir/$file"
done
jq -e --arg url "$url/$base.app.tar.gz" '.platforms["darwin-aarch64"].url == $url' "$dir/mycal-next.json" >/dev/null
cargo run --locked --manifest-path src-tauri/Cargo.toml --example check-update
checksum=$(shasum -a 256 "$dir/$base.dmg" | cut -d' ' -f1)
node scripts/homebrew-cask.mjs "$VERSION" "$checksum" "$url/$base.dmg" --next > "$dir/mycal-next.rb"
for file in Casks/mycal-next.rb updates/mycal-next.json; do
  endpoint="repos/ahmedelgabri/homebrew-tap/contents/$file"
  content=$(base64 < "$dir/${file##*/}" | tr -d '\n')
  existing=$(GH_TOKEN="$HOMEBREW_TAP_TOKEN" gh api "$endpoint" 2>/dev/null || true)
  args=()
  if [[ -n "$existing" ]]; then
    if [[ $(jq -r .content <<< "$existing" | tr -d '\n') == "$content" ]]; then continue; fi
    args+=(-f "sha=$(jq -r .sha <<< "$existing")")
  fi
  for role in author committer; do
    args+=(-f "${role}[name]=$GITHUB_REPOSITORY_OWNER" -f "${role}[email]=${GITHUB_REPOSITORY_OWNER_ID}+${GITHUB_REPOSITORY_OWNER}@users.noreply.github.com")
  done
  GH_TOKEN="$HOMEBREW_TAP_TOKEN" gh api --method PUT "$endpoint" -f "message=mycal-next $VERSION" -f "content=$content" "${args[@]}" >/dev/null
done
