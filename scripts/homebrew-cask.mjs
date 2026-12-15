#!/usr/bin/env node
// Writes MyCal's Homebrew cask for a release. CI puts it in the tap, ahmedelgabri/homebrew-tap; MyCal
// reads the version from there to know that a newer release is out.
//
// Usage: node scripts/homebrew-cask.mjs <version> <sha256 of the DMG> <download URL of the DMG>
import { pathToFileURL } from 'node:url'

const VERSION = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/u
const SHA256 = /^[0-9a-f]{64}$/u
const DOWNLOADS = 'https://github.com/ahmedelgabri/MyCal/releases/download'

/**
 * @param {{ version: string, sha256: string, assetUrl: string }} release
 * @returns {string} The cask file
 */
export function cask({ version, sha256, assetUrl }) {
  if (!VERSION.test(version)) throw new Error(`Invalid cask version: ${version}`)
  if (!SHA256.test(sha256)) throw new Error(`Invalid cask sha256: ${sha256}`)
  if (assetUrl !== `${DOWNLOADS}/v${version}/MyCal-${version}-arm64.dmg`)
    throw new Error(`Invalid cask asset URL: ${assetUrl}`)
  return `cask "mycal" do
  version "${version}"
  sha256 "${sha256}"

  url "${assetUrl}"
  name "MyCal"
  desc "Calendar for Google and iCloud accounts"
  homepage "https://github.com/ahmedelgabri/MyCal"

  depends_on arch: :arm64
  depends_on macos: :sonoma

  app "MyCal.app"
  binary "#{appdir}/MyCal.app/Contents/Resources/bin/mycal"

  zap trash: [
    "~/Library/Application Support/MyCal",
    "~/Library/Preferences/com.ahmedelgabri.mycal.plist",
    "~/Library/Saved Application State/com.ahmedelgabri.mycal.savedState",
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
