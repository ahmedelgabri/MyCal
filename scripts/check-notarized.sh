#!/usr/bin/env bash
# Checks that macOS accepts a preview of MyCal as a download, and that it can copy MyCal's sign-ins.
#
# Usage: scripts/check-notarized.sh <app>
set -euo pipefail

xcrun stapler validate "$1"
spctl --assess --type execute --verbose=2 "$1"
# With another identity, macOS would refuse this helper the key to MyCal's sign-ins, and the import would lose them.
codesign --verify --strict -R='identifier "com.ahmedelgabri.mycal" and anchor apple generic' "$1/Contents/MacOS/profile-key"
