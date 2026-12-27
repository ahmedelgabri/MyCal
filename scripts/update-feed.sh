#!/usr/bin/env bash
# Checks the signature of an update, and writes the feed that installed copies of MyCal Next or MyCal Alpha read.
#
# Usage: scripts/update-feed.sh <version> <archive> <signature file> > <feed>
set -euo pipefail

version="$1" archive="$2" signature="$3"
key="$(jq -r .plugins.updater.pubkey src-tauri/release.json)"
: "${key:?Missing the public key for updates in src-tauri/release.json}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Signing does not check that the private key belongs to the public key in the app. Every installed copy would
# then refuse the update.
base64 -d <<<"$key" >"$work/key.pub"
base64 -d <"$signature" >"$work/update.minisig"
minisign -V -p "$work/key.pub" -x "$work/update.minisig" -m "$archive" >&2

jq -n --arg version "$version" --rawfile signature "$signature" \
	--arg url "https://github.com/ahmedelgabri/MyCal/releases/download/v$version/${archive##*/}" \
	'{version: $version, platforms: {"darwin-aarch64": {url: $url, signature: $signature}}}'
