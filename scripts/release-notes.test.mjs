import { expect, it } from 'vitest'

import { releaseNotes } from './release-notes.mjs'

/**
 * @param {string} sha One letter, repeated to the length of a real commit ID.
 * @param {string} message
 */
const commit = (sha, message) => ({ sha: sha.repeat(40).slice(0, 40), message })

it('lists every change under New, Fixed or Other changes, and links what it can', () => {
  const notes = releaseNotes(
    [
      commit('a', 'feat: add a year view\n\nA long body that stays out of the notes.'),
      commit('b', 'docs: move the backlog'),
      commit('c', 'fix(sync): fetch a calendar again when its token is too old'),
      commit('d', 'Merge something without a type'),
    ],
    { repository: 'me/app', previous: 'v1', current: 'v2' },
  )
  expect(notes).toBe(`## New

- Add a year view ([\`aaaaaaa\`](https://github.com/me/app/commit/${'a'.repeat(40)}))

## Fixed

- Fetch a calendar again when its token is too old ([\`ccccccc\`](https://github.com/me/app/commit/${'c'.repeat(40)}))

## Other changes

- Move the backlog ([\`bbbbbbb\`](https://github.com/me/app/commit/${'b'.repeat(40)}))
- Merge something without a type ([\`ddddddd\`](https://github.com/me/app/commit/${'d'.repeat(40)}))

**All changes:** https://github.com/me/app/compare/v1...v2

New to MyCal? Start with the [installation guide](https://github.com/me/app#install).
`)
})

it('says so when a build has no change, and leaves out the comparison for a first release', () => {
  const notes = releaseNotes([], { repository: 'me/app' })
  expect(notes).toContain('No changes in this build.')
  expect(notes).not.toContain('All changes')
})

it('leaves out what changed only another app, and names the guide of its own', () => {
  const commits = [
    commit('a', 'feat(next): copy the data of MyCal'),
    commit('b', 'fix: keep the scroll position'),
    commit('c', 'fix(alpha): draw the hours again'),
  ]
  const repository = 'me/app'
  const stable = releaseNotes(commits, { repository, previous: 'v0.5.1', current: 'v0.5.2' })
  expect(stable).not.toContain('Copy the data of MyCal')
  expect(stable).not.toContain('Draw the hours again')
  expect(stable).toContain('Keep the scroll position')
  const next = releaseNotes(commits, { repository, previous: 'v0.5.1', current: 'v0.6.0-next.1' })
  expect(next).toContain('Copy the data of MyCal')
  expect(next).toContain('Keep the scroll position')
  expect(next).not.toContain('Draw the hours again')
  expect(next).toContain('docs/NEXT.md')
  // It has the backend of MyCal Next.
  const alpha = releaseNotes(commits, { repository, previous: 'v0.5.1', current: 'v0.6.0-alpha.1' })
  expect(alpha).toContain('Copy the data of MyCal')
  expect(alpha).toContain('Keep the scroll position')
  expect(alpha).toContain('Draw the hours again')
  expect(alpha).toContain('docs/ALPHA.md')
})
