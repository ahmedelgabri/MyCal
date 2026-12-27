#!/usr/bin/env bash
# Publishes the files in dist/ as a prerelease of MyCal Next or MyCal Alpha. For GitHub Actions: it needs GH_REPO,
# GITHUB_SHA and a GH_TOKEN that can write to the repository.
#
# Usage: scripts/release-preview.sh <app><version>[tag of its release before this one]
set -euo pipefail

app="$1" version="$2"
latest() { gh api "repos/$GH_REPO/releases/latest" --jq .tag_name; }
# The first one lists what changed since the release of MyCal that it stands next to.
previous="${3:-$(latest)}"
gh api "repos/$GH_REPO/compare/$previous...$GITHUB_SHA" \
	--jq '[.commits[] | {sha, message: .commit.message}]' >commits.json
node scripts/release-notes.mjs commits.json "$GH_REPO" "$previous" "v$version" >notes.md
# MyCal updates itself from the release that GitHub calls the latest. That must never be this one.
gh release create "v$version" dist/* --prerelease --latest=false \
	--target "$GITHUB_SHA" --title "$app $version" --notes-file notes.md
if [[ "$(latest)" == "v$version" ]]; then
	gh release edit "v$version" --draft
	echo "::error::GitHub calls this prerelease the latest release. It is a draft now."
	exit 1
fi
