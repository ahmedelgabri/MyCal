#!/usr/bin/env node
// Writes MyCal's Homebrew cask for a release. CI puts it in the tap, ahmedelgabri/homebrew-tap; MyCal
// reads the version from there to know that a newer release is out.
//
// Usage: node scripts/homebrew-cask.mjs <version> <sha256 of the DMG> <API address of the DMG>
import { pathToFileURL } from 'node:url'

const VERSION = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/u
const SHA256 = /^[0-9a-f]{64}$/u
const ASSET_URL = /^https:\/\/api\.github\.com\/[^\s"'#]+$/u

/**
 * @param {{ version: string, sha256: string, assetUrl: string }} release
 * @returns {string} The cask file
 */
export function cask({ version, sha256, assetUrl }) {
  if (!VERSION.test(version)) throw new Error(`Invalid cask version: ${version}`)
  if (!SHA256.test(sha256)) throw new Error(`Invalid cask sha256: ${sha256}`)
  if (!ASSET_URL.test(assetUrl)) throw new Error(`Invalid cask asset URL: ${assetUrl}`)
  // The repository is private, so the DMG is fetched through the API as the person who installs it:
  // Homebrew passes its own GitHub token along. The asset's address has no version in it, so it is
  // written out for each release.
  return `cask "mycal" do
  version "${version}"
  sha256 "${sha256}"

  url "${assetUrl}",
      header: [
        "Accept: application/octet-stream",
        "Authorization: Bearer #{ENV.fetch("HOMEBREW_GITHUB_API_TOKEN", "")}",
      ]
  name "MyCal"
  desc "Calendar for several Google accounts and the calendars on this Mac"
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

  caveats <<~EOS
    MyCal's repository is private. To install or upgrade it, give Homebrew a GitHub token
    that can read ahmedelgabri/MyCal:
      HOMEBREW_GITHUB_API_TOKEN="$(gh auth token)" brew upgrade --cask ahmedelgabri/tap/mycal
  EOS
end
`
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [version, sha256, assetUrl] = process.argv.slice(2)
  if (version === undefined || sha256 === undefined || assetUrl === undefined) {
    process.stderr.write('Usage: homebrew-cask.mjs <version> <sha256> <asset API address>\n')
    process.exit(2)
  }
  process.stdout.write(cask({ version, sha256, assetUrl }))
}
