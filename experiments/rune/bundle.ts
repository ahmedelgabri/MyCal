// Makes "MyCal Rune.app" in target/, for this Mac only: signed with no identity, and not notarized.
//
// Usage, in this folder: nix develop ../.. --command node bundle.ts
//
// For a sign-in with Google it takes the client from MAIN_VITE_GOOGLE_CLIENT_ID and _SECRET, as MyCal's own
// build does. `node --env-file=../../.env.local bundle.ts` reads them from there.
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const here = import.meta.dirname
const root = path.resolve(here, '../..')
const assets = path.join(root, 'src-tauri/target/assets')
const run = (program: string, args: string[], cwd = root): void => {
  execFileSync(program, args, { cwd, stdio: 'inherit' })
}

run('scripts/build-helper.sh', ['tauri'])
run(process.execPath, ['scripts/tauri-assets.mjs'])
run('cargo', ['build', '--release', '--locked'], here)

const app = path.join(here, 'target/MyCal Rune.app')
const contents = path.join(app, 'Contents')
rmSync(app, { recursive: true, force: true })
mkdirSync(path.join(contents, 'MacOS'), { recursive: true })
mkdirSync(path.join(contents, 'Resources/bin'), { recursive: true })
const put = (from: string, to: string): void => {
  copyFileSync(from, path.join(contents, to))
}
put(path.join(here, 'target/release/mycal-rune'), 'MacOS/mycal-rune')
put(path.join(assets, 'eventkit-helper'), 'MacOS/eventkit-helper')
put(path.join(assets, 'Assets.car'), 'Resources/Assets.car')
put(path.join(assets, 'icon.icns'), 'Resources/icon.icns')
put(path.join(here, 'Info.plist'), 'Info.plist')

const command = path.join(contents, 'Resources/bin/mycal-rune')
writeFileSync(
  command,
  `#!/bin/sh
set -eu
bin=$(dirname "$(readlink -f "$0")")
MYCAL_RUNE_APP="$(dirname "$(dirname "$(dirname "$bin")")")"
export MYCAL_RUNE_APP
exec "$MYCAL_RUNE_APP/Contents/MacOS/mycal-rune" --cli "$@"
`,
)
chmodSync(command, 0o755)

const entitlements = path.join(root, 'src-tauri/entitlements.plist')
for (const signed of [path.join(contents, 'MacOS/eventkit-helper'), app])
  run('codesign', ['--force', '--sign', '-', '--entitlements', entitlements, signed])
process.stdout.write(`${app}\n`)
