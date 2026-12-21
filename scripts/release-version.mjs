import { pathToFileURL } from 'node:url'

import pkg from '../package.json' with { type: 'json' }
import { isNewer } from '../src/shared/versions.ts'

/**
 * @param {string} previousTag
 * @param {string} current
 */
export function releaseVersion(previousTag, current) {
  // The last private beta included a commit count and hash. Never strip a suffix from the new version.
  const previous = /^v(?<version>\d+\.\d+\.\d+)(?:-\d+\.g[\da-f]+)?$/u.exec(previousTag)?.groups?.version
  if (current === previous) return null
  if (previous === undefined || !isNewer(current, previous))
    throw new Error(`Expected a stable version higher than ${previousTag}, got ${current}`)
  return current
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const version = releaseVersion(process.argv[2] ?? '', pkg.version)
  if (version !== null) process.stdout.write(`version=${version}\n`)
}
