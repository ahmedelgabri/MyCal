// One pattern for all release scripts, so that a release cannot start with a version that a later step refuses.
const VERSION = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}(?<next>-next\.[1-9]\d*)?$/u

/**
 * @param {string} version Such as 0.6.0 for MyCal, or 0.6.0-next.1 for MyCal Next
 * @returns {'stable' | 'next' | null} Null for a version that neither app can have
 */
export function appOf(version) {
  const match = VERSION.exec(version)
  if (match === null) return null
  return match.groups?.next === undefined ? 'stable' : 'next'
}
