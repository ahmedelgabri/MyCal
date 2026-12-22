import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

// The shared actool service can still have another project's working directory.
const dir = path.resolve('src-tauri/target/assets')
mkdirSync(dir, { recursive: true })
// Tint both appearances without changing the icon that Electron packages.
const icon = path.join(dir, 'icon.icon')
cpSync('build/icon.icon', icon, { recursive: true })
const spec = path.join(icon, 'icon.json')
writeFileSync(
  spec,
  readFileSync(spec, 'utf8')
    .replace('0.97000,0.97000,0.97000', '0.50000,0.87000,1.00000')
    .replace('0.12000,0.12000,0.12000', '0.04000,0.26000,0.43000'),
)
// macOS 26 renders the layered icon itself in Clear and Tinted modes.
execFileSync(
  'xcrun',
  [
    'actool',
    icon,
    '--compile',
    dir,
    '--output-partial-info-plist',
    dir + '/icon.plist',
    '--app-icon',
    'icon',
    '--target-device',
    'mac',
    '--minimum-deployment-target',
    '14.0',
    '--platform',
    'macosx',
    '--output-format',
    'human-readable-text',
    '--warnings',
    '--notices',
  ],
  { stdio: 'inherit' },
)
// Tauri signs external binaries as nested code. Resources would only be sealed as data.
const suffix = '-aarch64-apple-darwin'
copyFileSync(dir + '/eventkit-helper', dir + '/eventkit-helper' + suffix)
