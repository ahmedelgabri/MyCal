#!/usr/bin/env bash
# Points Homebrew and the installed copies of MyCal Next or MyCal Alpha to the release of the files in dist/. For
# GitHub Actions: it needs GH_REPO and a GH_TOKEN that can write to the tap.
#
# Usage: scripts/release-preview-tap.sh <command of the app> <version>
set -euo pipefail

name="$1" version="$2"
downloads="https://github.com/$GH_REPO/releases/download/v$version"
# Never point Homebrew or an installed app to a file that cannot be fetched anonymously.
for file in dist/*; do
	curl --fail --silent --show-error --location --retry 3 "$downloads/${file##*/}" | cmp - "$file"
done
mkdir tap
dmg="$(basename dist/*.dmg)"
node scripts/homebrew-cask.mjs "$version" "$(sha256sum "dist/$dmg" | cut -d' ' -f1)" "$downloads/$dmg" >"tap/$name.rb"
cp "dist/$name.json" tap/
# Otherwise the Contents API publishes the tap token owner's email.
email="${GITHUB_REPOSITORY_OWNER_ID}+${GITHUB_REPOSITORY_OWNER}@users.noreply.github.com"
for file in "Casks/$name.rb" "updates/$name.json"; do
	target="repos/ahmedelgabri/homebrew-tap/contents/$file"
	args=(-f "message=$name $version" -f "content=$(base64 -w0 "tap/${file##*/}")")
	for role in author committer; do
		args+=(-f "${role}[name]=$GITHUB_REPOSITORY_OWNER" -f "${role}[email]=$email")
	done
	# Replacing a file needs the ID of the one that is there; the first release has none.
	existing="$(gh api "$target" --jq .sha 2>/dev/null || true)"
	if [[ -n "$existing" ]]; then args+=(-f "sha=$existing"); fi
	gh api --method PUT "$target" "${args[@]}" >/dev/null
done
