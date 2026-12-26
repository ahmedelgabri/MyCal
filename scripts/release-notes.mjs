#!/usr/bin/env node
// Writes the notes of a release from the commits since the release before it.
//
// Usage: node scripts/release-notes.mjs <commits.json> <repository> [previous tag] [this tag]
//   commits.json: [{ "sha": "...", "message": "feat: ..." }, ...], oldest first, as GitHub's compare API lists them.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

import { appOf } from './app-version.mjs'

/** @param {string | undefined} text */
const hasText = (text) => text !== undefined && text !== ''

const SECTIONS = [
  { type: 'feat', title: 'New' },
  { type: 'fix', title: 'Fixed' },
]

/**
 * @param {{ sha: string, message: string }[]} commits
 * @param {{ repository: string, previous?: string, current?: string }} release
 * @returns {string} Markdown. MyCal's own notes leave out the commits with the scope `next`: they change only MyCal Next.
 */
export function releaseNotes(commits, { repository, previous, current }) {
  const next = current !== undefined && appOf(current.replace(/^v/u, '')) === 'next'
  const shown = commits.filter(({ message }) => next || !/^[a-z]+\(next\)!?: /u.test(message))
  const entries = shown.map(({ sha, message }) => {
    const subject = (message.split(/\r?\n/u)[0] ?? '').trim()
    // Conventional Commits: "type(scope): text"; anything else has no type.
    const match = /^(?<type>[a-z]+)(?:\([^)]*\))?!?: (?<text>.+)$/u.exec(subject)
    const text = (match?.groups?.text ?? subject).trim()
    const titled = text.replace(/^\p{L}/u, (letter) => letter.toUpperCase())
    return {
      type: match?.groups?.type ?? '',
      line: `- ${titled} ([\`${sha.slice(0, 7)}\`](https://github.com/${repository}/commit/${sha}))`,
    }
  })
  const known = new Set(SECTIONS.map((section) => section.type))
  // Every commit is listed in the open: a change to the build or the docs can matter to a tester too.
  const groups = [
    ...SECTIONS.map(({ type, title }) => ({ title, lines: entries.filter((entry) => entry.type === type) })),
    { title: 'Other changes', lines: entries.filter((entry) => !known.has(entry.type)) },
  ]
  const parts = groups
    .filter(({ lines }) => lines.length > 0)
    .map(({ title, lines }) => `## ${title}\n\n${lines.map((entry) => entry.line).join('\n')}`)
  if (parts.length === 0) parts.push('No changes in this build.')
  if (hasText(previous) && hasText(current)) {
    parts.push(`**All changes:** https://github.com/${repository}/compare/${previous}...${current}`)
  }
  parts.push(
    next
      ? `New to MyCal Next? Start with the [guide for testers](https://github.com/${repository}/blob/main/docs/NEXT.md).`
      : `New to MyCal? Start with the [installation guide](https://github.com/${repository}#install).`,
  )
  return `${parts.join('\n\n')}\n`
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [file, repository, previous, current] = process.argv.slice(2)
  if (file === undefined || repository === undefined) {
    process.stderr.write('Usage: release-notes.mjs <commits.json> <repository> [previous tag] [this tag]\n')
    process.exit(2)
  }
  /** @type {{ sha: string, message: string }[]} */
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- the workflow step before this one writes the file in this shape.
  const commits = JSON.parse(readFileSync(file, 'utf8'))
  process.stdout.write(releaseNotes(commits, { repository, previous, current }))
}
