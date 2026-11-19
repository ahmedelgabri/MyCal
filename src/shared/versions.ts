/**
 * A release's version: the version in package.json, how many commits the build has, and its commit,
 * such as `0.2.0-412.g1a2b3c4`. The count gives two releases an order.
 */
const RELEASE = /^(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)-(?<count>\d+)\.g[0-9a-f]+$/u

function parts(version: string): number[] | null {
  const found = RELEASE.exec(version)?.groups
  return found ? [found['major'], found['minor'], found['patch'], found['count']].map(Number) : null
}

/**
 * True when `candidate` is a later release than `current`. False when either is not a release version:
 * a build made from source has no count, and is never told to update.
 */
export function isNewer(candidate: string, current: string): boolean {
  const [theirs, mine] = [parts(candidate), parts(current)]
  if (!theirs || !mine) return false
  const first = theirs.findIndex((part, i) => part !== mine[i])
  return first !== -1 && (theirs[first] ?? 0) > (mine[first] ?? 0)
}
