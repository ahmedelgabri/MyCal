// One pattern for all release scripts, so that a release cannot start with a version that a later step refuses.
const VERSION = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}(?:-(?<preview>next|alpha)\.[1-9]\d*)?$/u

/**
 * @param {string} version Such as 0.6.0 for MyCal, 0.6.0-next.1 for MyCal Next, or 0.6.0-alpha.1 for MyCal Alpha
 * @returns {'stable' | 'next' | 'alpha' | null} Null for a version that no app can have
 */
export function appOf(version) {
  const match = VERSION.exec(version)
  if (match === null) return null
  const preview = match.groups?.preview
  return preview === 'next' || preview === 'alpha' ? preview : 'stable'
}
