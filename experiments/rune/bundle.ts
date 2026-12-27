// Makes "MyCal Alpha.app" in target/, for this Mac only: it is not notarized.
//
// macOS gives the key of MyCal's sign-ins only to a program of the same Apple team. Without its certificate
// the first start would lose every sign-in, so this fails then. APPLE_SIGNING_IDENTITY names another one.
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
run(process.execPath, ['scripts/tauri-assets.mjs', 'alpha'])
run('cargo', ['build', '--release', '--locked'], here)

const app = path.join(here, 'target/MyCal Alpha.app')
const contents = path.join(app, 'Contents')
rmSync(app, { recursive: true, force: true })
mkdirSync(path.join(contents, 'MacOS'), { recursive: true })
mkdirSync(path.join(contents, 'Resources/bin'), { recursive: true })
const put = (from: string, to: string): void => {
  copyFileSync(from, path.join(contents, to))
}
put(path.join(here, 'target/release/mycal-alpha'), 'MacOS/mycal-alpha')
const helpers = ['eventkit-helper', 'profile-key'].map((name) => `MacOS/${name}`)
for (const helper of helpers) put(path.join(assets, path.basename(helper)), helper)
put(path.join(assets, 'Assets.car'), 'Resources/Assets.car')
put(path.join(assets, 'icon.icns'), 'Resources/icon.icns')
put(path.join(here, 'Info.plist'), 'Info.plist')
const about = execFileSync('cargo', ['metadata', '--no-deps', '--format-version', '1'], { cwd: here, encoding: 'utf8' })
const { packages } = JSON.parse(about) as { packages: { name: string; version: string }[] }
const own = packages.find(({ name }) => name === 'mycal-alpha')
if (own === undefined) throw new Error('Cargo.toml has no version.')
for (const key of ['CFBundleShortVersionString', 'CFBundleVersion'])
  run('plutil', ['-replace', key, '-string', own.version, path.join(contents, 'Info.plist')])

const command = path.join(contents, 'Resources/bin/mycal-alpha')
writeFileSync(
  command,
  `#!/bin/sh
set -eu
bin=$(dirname "$(readlink -f "$0")")
MYCAL_ALPHA_APP="$(dirname "$(dirname "$(dirname "$bin")")")"
export MYCAL_ALPHA_APP
exec "$MYCAL_ALPHA_APP/Contents/MacOS/mycal-alpha" --cli "$@"
`,
)
chmodSync(command, 0o755)

const entitlements = path.join(root, 'src-tauri/entitlements.plist')
const identity = process.env.APPLE_SIGNING_IDENTITY ?? 'Developer ID Application'
for (const signed of [...helpers.map((helper) => path.join(contents, helper)), app])
  run('codesign', ['--force', '--options', 'runtime', '--sign', identity, '--entitlements', entitlements, signed])
process.stdout.write(`${app}\n`)
