#!/usr/bin/env node
// Says whether src-tauri/Cargo.toml holds a version of MyCal Next that is not released yet.
//
// Usage: node scripts/next-version.mjs <tag of a release>...
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const VERSION = /^\d+\.\d+\.\d+(?<next>-next\.\d+)?$/u
const inOrder = new Intl.Collator('en', { numeric: true })

/**
 * @param {string[]} tags Every release of the repository, MyCal's own too.
 * @param {string} current
 * @returns {{ version: string, previous: string | undefined } | null}
 */
export function nextRelease(tags, current) {
  const match = VERSION.exec(current)
  if (match === null) throw new Error(`Expected a version such as 0.6.0-next.1, got ${current}`)
  // A plain version releases nothing, so the code can be on main before the first release.
  if (match.groups?.next === undefined) return null
  const previous = tags
    .filter((tag) => VERSION.exec(tag.replace(/^v/u, ''))?.groups?.next !== undefined)
    .find((tag, _, all) => all.every((other) => inOrder.compare(tag, other) >= 0))
  const order = previous === undefined ? 1 : inOrder.compare(`v${current}`, previous)
  if (order < 0) throw new Error(`Expected a version higher than ${previous}, got ${current}`)
  return order === 0 ? null : { version: current, previous }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const manifest = readFileSync('src-tauri/Cargo.toml', 'utf8')
  const current = /^version = "(?<version>.+)"$/mu.exec(manifest)?.groups?.version ?? ''
  const release = nextRelease(process.argv.slice(2), current)
  if (release !== null) process.stdout.write(`version=${release.version}\nprevious=${release.previous ?? ''}\n`)
}
