#!/usr/bin/env bash
# Gets Rune at the revision of this experiment and changes it where MyCal could not match pixel by pixel:
# - letters stand on the quarter pixels of Chromium, not on the wider steps of CoreGraphics;
# - the line under a link leaves room for the letters that reach through it;
# - the color of an element can change on a curve of its own, and not only on a spring.
set -euo pipefail
cd "$(dirname "$0")"
revision=fe9b5cfd5409a32d66958d3ecad4645197ae2c75

rm -rf vendor/rune
git init -q vendor/rune
cd vendor/rune
git remote add origin https://github.com/anomalyco/rune
git sparse-checkout set --no-cone '/*' '!/changelog' '!/demo' '!/ios' '!/research' '!/site' '!/www'
git fetch -q --depth 1 --filter=blob:none origin "$revision"
git checkout -q FETCH_HEAD
git apply ../../rune.patch
