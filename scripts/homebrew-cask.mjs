#!/usr/bin/env node
// Writes the Homebrew cask of the app that a version belongs to: see app-version.mjs. CI puts it in the tap,
// ahmedelgabri/homebrew-tap.
//
// Usage: node scripts/homebrew-cask.mjs <version> <sha256 of the DMG> <download URL of the DMG>
import { pathToFileURL } from 'node:url'

import { appOf } from './app-version.mjs'

const SHA256 = /^[0-9a-f]{64}$/u
const DOWNLOADS = 'https://github.com/ahmedelgabri/MyCal/releases/download'

const APPS = {
  stable: { token: 'mycal', app: 'MyCal', id: 'com.ahmedelgabri.mycal', data: ['Application Support/MyCal'] },
  next: {
    token: 'mycal-next',
    app: 'MyCal Next',
    id: 'com.ahmedelgabri.mycal-next',
    data: ['Application Support', 'Caches', 'WebKit'].map((dir) => `${dir}/com.ahmedelgabri.mycal-next`),
  },
  alpha: {
    token: 'mycal-alpha',
    app: 'MyCal Alpha',
    id: 'com.ahmedelgabri.mycal-alpha',
    data: ['Application Support', 'Caches'].map((dir) => `${dir}/com.ahmedelgabri.mycal-alpha`),
  },
}

/**
 * @param {{ version: string, sha256: string, assetUrl: string }} release
 * @returns {string} The cask file
 */
export function cask({ version, sha256, assetUrl }) {
  const kind = appOf(version)
  if (kind === null) throw new Error(`Invalid cask version: ${version}`)
  const { token, app, id, data } = APPS[kind]
  if (!SHA256.test(sha256)) throw new Error(`Invalid cask sha256: ${sha256}`)
  if (assetUrl !== `${DOWNLOADS}/v${version}/${app.replace(' ', '-')}-${version}-arm64.dmg`)
    throw new Error(`Invalid cask asset URL: ${assetUrl}`)
  return `cask "${token}" do
  version "${version}"
  sha256 "${sha256}"

  url "${assetUrl}"
  name "${app}"
  desc "Calendar for Google and iCloud accounts"
  homepage "https://github.com/ahmedelgabri/MyCal"

  auto_updates true
  depends_on arch: :arm64
  depends_on macos: :sonoma

  app "${app}.app"
  binary "#{appdir}/${app}.app/Contents/Resources/bin/${token}"

  zap trash: [
${data.map((folder) => `    "~/Library/${folder}",`).join('\n')}
    "~/Library/Preferences/${id}.plist",
    "~/Library/Saved Application State/${id}.savedState",
  ]
end
`
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [version, sha256, assetUrl] = process.argv.slice(2)
  if (version === undefined || sha256 === undefined || assetUrl === undefined) {
    process.stderr.write('Usage: homebrew-cask.mjs <version> <sha256> <asset download URL>\n')
    process.exit(2)
  }
  process.stdout.write(cask({ version, sha256, assetUrl }))
}
