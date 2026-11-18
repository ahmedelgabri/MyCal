import { expect, it } from 'vitest'

import { releaseNotes } from './release-notes.mjs'

/**
 * @param {string} sha One letter, repeated to the length of a real commit ID.
 * @param {string} message
 */
const commit = (sha, message) => ({ sha: sha.repeat(40).slice(0, 40), message })

it('groups features and fixes, folds the rest away, and links what it can', () => {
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

<details>
<summary>Other changes (2)</summary>

- Move the backlog ([\`bbbbbbb\`](https://github.com/me/app/commit/${'b'.repeat(40)}))
- Merge something without a type ([\`ddddddd\`](https://github.com/me/app/commit/${'d'.repeat(40)}))

</details>

**All changes:** https://github.com/me/app/compare/v1...v2

New to MyCal? Start with the [guide for testers](https://github.com/me/app/issues/62).
`)
})

it('says so when a build has no feature or fix, and leaves out the comparison for a first release', () => {
  const notes = releaseNotes([commit('a', 'test: cover the year view')], { repository: 'me/app' })
  expect(notes).toContain('No new features or fixes in this build.')
  expect(notes).not.toContain('All changes')
})
