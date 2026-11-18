#!/usr/bin/env node
// Writes the notes of a release from the commits since the release before it.
//
// Usage: node scripts/release-notes.mjs <commits.json> <repository> [previous tag] [this tag]
//   commits.json: [{ "sha": "...", "message": "feat: ..." }, ...], oldest first, as GitHub's compare API lists them.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** @param {string | undefined} text */
const hasText = (text) => text !== undefined && text !== ''

const SECTIONS = [
  { type: 'feat', title: 'New' },
  { type: 'fix', title: 'Fixed' },
]

/**
 * @param {{ sha: string, message: string }[]} commits
 * @param {{ repository: string, previous?: string, current?: string }} release
 * @returns {string} Markdown
 */
export function releaseNotes(commits, { repository, previous, current }) {
  const entries = commits.map(({ sha, message }) => {
    const subject = message.split('\n')[0] ?? ''
    // Conventional Commits: "type(scope): text"; anything else has no type.
    const match = /^(?<type>[a-z]+)(?:\([^)]*\))?!?: (?<text>.+)$/u.exec(subject)
    const text = match?.groups?.text ?? subject
    return {
      type: match?.groups?.type ?? '',
      line: `- ${text.charAt(0).toUpperCase()}${text.slice(1)} ([\`${sha.slice(0, 7)}\`](https://github.com/${repository}/commit/${sha}))`,
    }
  })
  const known = new Set(SECTIONS.map((section) => section.type))
  const other = entries.filter((entry) => !known.has(entry.type))
  const parts = SECTIONS.flatMap(({ type, title }) => {
    const lines = entries.filter((entry) => entry.type === type).map((entry) => entry.line)
    return lines.length === 0 ? [] : [`## ${title}\n\n${lines.join('\n')}`]
  })
  if (parts.length === 0) parts.push('No new features or fixes in this build.')
  if (other.length > 0) {
    parts.push(
      `<details>\n<summary>Other changes (${other.length})</summary>\n\n${other.map((entry) => entry.line).join('\n')}\n\n</details>`,
    )
  }
  if (hasText(previous) && hasText(current)) {
    parts.push(`**All changes:** https://github.com/${repository}/compare/${previous}...${current}`)
  }
  parts.push(`New to MyCal? Start with the [guide for testers](https://github.com/${repository}/issues/62).`)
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
