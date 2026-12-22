import { pathToFileURL } from 'node:url'

const next = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-next\.([1-9]\d*)$/u

/** @param {string} version */
function parts(version) {
  const match = next.exec(version)
  if (match === null) throw new Error('Expected a Next version, for example 0.6.0-next.1')
  return match.slice(1).map(BigInt)
}

/** @param {string} previous @param {string} candidate */
export function nextRelease(previous, candidate) {
  const wanted = parts(candidate)
  if (previous === '') return true
  const last = parts(previous)
  const changed = wanted.findIndex((value, i) => value !== last[i])
  if (changed < 0) return false
  if (wanted[changed] < last[changed]) throw new Error('Refusing to downgrade Next')
  return true
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [, , previous = '', candidate = ''] = process.argv
  process.stdout.write(nextRelease(previous, candidate) ? 'new' : 'resume')
}
