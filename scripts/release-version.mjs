// Only a deliberate increase in package.json authorizes a release. The macOS job also runs on
// ordinary app changes, which still need end-to-end tests and a packaged launch.
import { pathToFileURL } from 'node:url'

import pkg from '../package.json' with { type: 'json' }
import { isNewer } from '../src/shared/versions.ts'

/**
 * @param {string} previous
 * @param {string} current
 */
export function releaseVersion(previous, current) {
  if (current === previous) return null
  if (!isNewer(current, previous)) throw new Error(`Expected a stable version higher than ${previous}, got ${current}`)
  return current
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const version = releaseVersion(process.argv[2] ?? '', pkg.version)
  if (version !== null) process.stdout.write(`version=${version}\n`)
}
