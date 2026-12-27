import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { tzlib_get_ical_block, tzlib_get_timezones } from 'timezones-ical-library'

// The shared actool service can still have another project's working directory.
const dir = path.resolve('src-tauri/target/assets')
mkdirSync(dir, { recursive: true })
// Embed the same VTIMEZONE definitions the Electron app uses, including IANA aliases.
const zones = new Map()
for (const id of tzlib_get_timezones()) {
  const [block] = tzlib_get_ical_block(id)
  if (block) zones.set(id, block.replace(/^TZID:.*$/mu, `TZID:${id}`))
}
writeFileSync(path.join(dir, 'zones.json'), JSON.stringify(Object.fromEntries(zones)))
// Tint both appearances and add the badge, without changing the icon that Electron packages. MyCal Next is blue,
// and MyCal Alpha (`node scripts/tauri-assets.mjs alpha`) is orange.
const edition = process.argv[2] === 'alpha' ? 'alpha' : 'next'
const [light, dark] =
  edition === 'alpha'
    ? ['1.00000,0.80000,0.45000', '0.45000,0.22000,0.03000']
    : ['0.50000,0.87000,1.00000', '0.04000,0.26000,0.43000']
const icon = path.join(dir, 'icon.icon')
cpSync('build/icon.icon', icon, { recursive: true })
const spec = path.join(icon, 'icon.json')
copyFileSync(`build/badges/${edition}.svg`, path.join(icon, 'Assets/badge.svg'))
// The first group lies over the others. It is not of glass, which would show the drawing under it.
const badge = {
  name: 'Badge',
  layers: [{ name: 'Badge', 'image-name': 'badge.svg', glass: false }],
  shadow: { kind: 'none', opacity: 0.5 },
  specular: false,
  translucency: { enabled: false, value: 0.5 },
}
writeFileSync(
  spec,
  readFileSync(spec, 'utf8')
    .replace('0.97000,0.97000,0.97000', light)
    .replace('0.12000,0.12000,0.12000', dark)
    .replace('"groups": [', `"groups": [${JSON.stringify(badge)},`),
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
for (const name of ['/eventkit-helper', '/profile-key']) copyFileSync(dir + name, dir + name + suffix)
