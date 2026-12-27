#!/usr/bin/env node
// Says whether the Cargo.toml of MyCal Next or MyCal Alpha holds a version that is not released yet.
//
// Usage: node scripts/next-version.mjs <next | alpha> <tag of a release>...
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

import { appOf } from './app-version.mjs'

const MANIFESTS = { next: 'src-tauri/Cargo.toml', alpha: 'experiments/rune/Cargo.toml' }

const inOrder = new Intl.Collator('en', { numeric: true })

/**
 * @param {'next' | 'alpha'} name
 * @param {string[]} tags Every release of the repository, MyCal's own too.
 * @param {string} current
 * @returns {{ version: string, previous: string | undefined } | null}
 */
export function nextRelease(name, tags, current) {
  const app = appOf(current)
  // A plain version releases nothing, so the code can be on main before the first release.
  if (app === 'stable') return null
  if (app !== name) throw new Error(`Expected a version such as 0.6.0-${name}.1, got ${current}`)
  const previous = tags
    .filter((tag) => appOf(tag.replace(/^v/u, '')) === name)
    .find((tag, _, all) => all.every((other) => inOrder.compare(tag, other) >= 0))
  const order = previous === undefined ? 1 : inOrder.compare(`v${current}`, previous)
  if (order < 0) throw new Error(`Expected a version higher than ${previous}, got ${current}`)
  return order === 0 ? null : { version: current, previous }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [name, ...tags] = process.argv.slice(2)
  if (name !== 'next' && name !== 'alpha') throw new Error('Usage: next-version.mjs <next | alpha> <tag>...')
  const manifest = readFileSync(MANIFESTS[name], 'utf8')
  const current = /^version = "(?<version>.+)"$/mu.exec(manifest)?.groups?.version ?? ''
  const release = nextRelease(name, tags, current)
  if (release !== null) process.stdout.write(`version=${release.version}\nprevious=${release.previous ?? ''}\n`)
}
