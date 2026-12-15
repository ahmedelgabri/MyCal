const RELEASE = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/u

function parts(version: string): number[] | null {
  if (!RELEASE.test(version)) return null
  const numbers = version.split('.').map(Number)
  return numbers.every(Number.isSafeInteger) ? numbers : null
}

/** Only stable major.minor.patch releases can trigger an update. */
export function isNewer(candidate: string, current: string): boolean {
  const [theirs, mine] = [parts(candidate), parts(current)]
  if (!theirs || !mine) return false
  const first = theirs.findIndex((part, i) => part !== mine[i])
  return first !== -1 && (theirs[first] ?? 0) > (mine[first] ?? 0)
}
