import type { Update } from '../shared/types'
import { isNewer } from '../shared/versions'

/** MyCal's Homebrew cask in the public tap. CI writes each release's version there. */
export const CASK_URL = 'https://raw.githubusercontent.com/ahmedelgabri/homebrew-tap/HEAD/Casks/mycal.rb'
const RELEASES = 'https://github.com/ahmedelgabri/MyCal/releases/tag'
const UPGRADE = 'brew upgrade --cask ahmedelgabri/tap/mycal'

/** The version a cask file names. */
export const caskVersion = (cask: string): string | null =>
  /^\s*version "(?<version>[^"]+)"/mu.exec(cask)?.groups?.['version'] ?? null

interface Deps {
  /** The version of the MyCal that runs. */
  current: string
  /** Fetches the cask file as text. */
  fetchCask: () => Promise<string>
  /** MyCal was installed with Homebrew, so Homebrew can upgrade it. */
  viaHomebrew: boolean
}

/**
 * The release that is newer than the MyCal that runs, if there is one. Null also when the cask cannot
 * be read: without a connection there is nothing to tell.
 */
export async function findUpdate({ current, fetchCask, viaHomebrew }: Deps): Promise<Update | null> {
  try {
    const version = caskVersion(await fetchCask())
    if (version === null || !isNewer(version, current)) return null
    return { version, url: `${RELEASES}/v${version}`, ...(viaHomebrew ? { command: UPGRADE } : {}) }
  } catch {
    return null
  }
}
