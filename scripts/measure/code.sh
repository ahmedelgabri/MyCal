#!/usr/bin/env bash
# Code and build measures for one workspace. Run from its root, inside the dev shell.
set -uo pipefail
src() { fd -e ts -e tsx . "$1" -E '*.test.ts' -E '*.test.tsx' -E '*.stories.tsx'; }
lines() { src "$1" | xargs cat | wc -l | tr -d ' '; }
files() { src "$1" | wc -l | tr -d ' '; }
count() { src "$2" | xargs rg -c "$1" 2>/dev/null | awk -F: '{s+=$2} END {print s+0}'; }
now() { python3 -c 'import time;print(time.time())'; }
secs() { local t0 t1 rc; t0=$(now); "$@" >/dev/null 2>&1; rc=$?; t1=$(now); python3 -c "print(round($t1-$t0,1))"; [ $rc -eq 0 ] || echo "  (failed: $*)"; }
echo "main: $(files src/main) files, $(lines src/main) lines; try $(count '\btry \{' src/main), catch( $(count '\.catch\(' src/main), setTimeout $(count 'setTimeout\(' src/main)"
echo "renderer: $(files src/renderer) files, $(lines src/renderer) lines; try $(count '\btry \{' src/renderer), catch( $(count '\.catch\(' src/renderer)"
echo "typecheck s: $(secs pnpm typecheck)"
echo "lint s: $(secs pnpm lint)"
echo "unit s: $(secs pnpm test)"
pnpm build >/dev/null 2>&1
echo "bundle KB: main $(du -sk out/main | cut -f1), preload $(du -sk out/preload | cut -f1), renderer $(du -sk out/renderer | cut -f1)"
