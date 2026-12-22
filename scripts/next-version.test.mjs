import { expect, it } from 'vitest'

import { nextRelease } from './next-version.mjs'
import { releaseVersion } from './release-version.mjs'

it('selects independently and resumes an interrupted Next publication without rebuilding', () => {
  const stable = '0.5.1'
  const next = '0.6.0-next.9'
  const plan = (/** @type {string} */ a, /** @type {string} */ b) => [
    releaseVersion('v' + stable, a),
    nextRelease(next, b),
  ]
  expect(plan(stable, next)).toEqual([null, false])
  expect(plan('0.5.2', next)).toEqual(['0.5.2', false])
  expect(plan(stable, '0.6.0-next.10')).toEqual([null, true])
  expect(plan('0.5.2', '0.6.0-next.10')).toEqual(['0.5.2', true])
  expect(nextRelease('', next)).toBe(true)
  expect(() => nextRelease(next, '0.6.0-next.8')).toThrow('downgrade')
  expect(() => nextRelease(next, '0.6.0')).toThrow('Next version')
})
