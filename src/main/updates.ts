import { Effect } from 'effect'

import { ApiError, type Offline } from '../shared/errors'
import type { Update } from '../shared/types'
import { isNewer } from '../shared/versions'
import { fetchAnswer, textOf } from './providers/types'

/** MyCal's Homebrew cask in the public tap. CI writes each release's version there. */
export const CASK_URL = 'https://raw.githubusercontent.com/ahmedelgabri/homebrew-tap/HEAD/Casks/mycal.rb'
const RELEASES = 'https://github.com/ahmedelgabri/MyCal/releases/tag'
// The repository is private: without a token Homebrew cannot download the DMG.
const UPGRADE = 'HOMEBREW_GITHUB_API_TOKEN="$(gh auth token)" brew upgrade --cask ahmedelgabri/tap/mycal'

/** The version a cask file names. */
export const caskVersion = (cask: string): string | null =>
  /^\s*version "(?<version>[^"]+)"/mu.exec(cask)?.groups?.['version'] ?? null

/** Reads a cask file as text. */
export const fetchCask = Effect.fn('updates.fetchCask')(function* (
  url: string,
): Effect.fn.Return<string, ApiError | Offline> {
  const answer = yield* fetchAnswer(url, {})
  if (!answer.ok)
    return yield* new ApiError({ status: answer.status, message: `The cask could not be read (${answer.status})` })
  return yield* textOf(answer)
})

interface Deps {
  /** The version of the MyCal that runs. */
  current: string
  /** The cask file as text. */
  cask: Effect.Effect<string, ApiError | Offline>
  /** MyCal was installed with Homebrew, so Homebrew can upgrade it. */
  viaHomebrew: boolean
}

/**
 * The release that is newer than the MyCal that runs, if there is one. Null also when the cask cannot
 * be read: without a connection there is nothing to tell.
 */
export const findUpdate = ({ current, cask, viaHomebrew }: Deps): Effect.Effect<Update | null> =>
  cask.pipe(
    Effect.map((text): Update | null => {
      const version = caskVersion(text)
      if (version === null || !isNewer(version, current)) return null
      return { version, url: `${RELEASES}/v${version}`, ...(viaHomebrew ? { command: UPGRADE } : {}) }
    }),
    Effect.catchCause(() => Effect.succeed(null)),
  )
