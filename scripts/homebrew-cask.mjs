#!/usr/bin/env node
// Writes MyCal's Homebrew cask for a release. CI puts it in the tap, ahmedelgabri/homebrew-tap.
//
// Usage: node scripts/homebrew-cask.mjs <version> <sha256 of the DMG> <download URL of the DMG>
import { pathToFileURL } from 'node:url'

import { nextRelease } from './next-version.mjs'

const VERSION = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/u
const SHA256 = /^[0-9a-f]{64}$/u
const DOWNLOADS = 'https://github.com/ahmedelgabri/MyCal/releases/download'

// Homebrew can overwrite dangling links on install and unlink a replacement on removal.
export const checkLink = `if [ -L "$1" ] && [ "$(/usr/bin/readlink "$1")" != "$2" ]; then
  echo "Another command uses $1. Move that link before retrying." >&2
  exit 1
fi`

/**
 * @param {{ version: string, sha256: string, assetUrl: string }} release
 * @param {boolean} [preview]
 * @returns {string} The cask file
 */
export function cask({ version, sha256, assetUrl }, preview = false) {
  const name = preview ? 'MyCal Next' : 'MyCal'
  const command = preview ? 'mycal-next' : 'mycal'
  const binary = `${name}.app/Contents/Resources/bin/${command}`
  const id = preview ? 'com.ahmedelgabri.mycal.tauri' : 'com.ahmedelgabri.mycal'
  if (preview) nextRelease('', version)
  if (!preview && !VERSION.test(version)) throw new Error(`Invalid cask version: ${version}`)
  if (!SHA256.test(sha256)) throw new Error(`Invalid cask sha256: ${sha256}`)
  if (assetUrl !== `${DOWNLOADS}/v${version}/${preview ? 'MyCal-Next' : 'MyCal'}-${version}-arm64.dmg`)
    throw new Error(`Invalid cask asset URL: ${assetUrl}`)
  return `cask "${command}" do
  version "${version}"
  sha256 "${sha256}"

  url "${assetUrl}"
  name "${name}"
  desc "Calendar for Google and iCloud accounts"
  homepage "https://github.com/ahmedelgabri/MyCal"

  auto_updates true
  depends_on arch: :arm64
  depends_on macos: :sonoma

  check_link = [
    "-c", '${checkLink}', "check-link",
    "{{HOMEBREW_PREFIX}}/bin/${command}", "{{appdir}}/${binary}"
  ]

  preflight_steps do
    run "/bin/sh", args: check_link
  end

  uninstall_preflight_steps do
    run "/bin/sh", args: check_link
  end

  app "${name}.app"
  binary "#{appdir}/${binary}"

  zap trash: [
    "~/Library/Application Support/${preview ? id : name}",${preview ? '\n    "~/Library/WebKit/com.ahmedelgabri.mycal.tauri",' : ''}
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
  process.stdout.write(cask({ version, sha256, assetUrl }, process.argv[5] === '--next'))
}
