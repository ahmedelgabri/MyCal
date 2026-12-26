import { expect, it } from 'vitest'

import { nextRelease } from './next-version.mjs'

it('releases a Next version once, and compares it with other Next versions only', () => {
  expect(nextRelease(['v0.7.0', 'v0.5.1'], '0.6.0-next.1')).toEqual({ version: '0.6.0-next.1', previous: undefined })
  expect(nextRelease(['v0.6.0-next.9', 'v0.7.0', 'v0.6.0-next.10'], '0.6.0-next.11')).toEqual({
    version: '0.6.0-next.11',
    previous: 'v0.6.0-next.10',
  })
  expect(nextRelease(['v0.6.0-next.10'], '0.6.0-next.10')).toBeNull()
})

it('releases nothing for a plain version, and stops a downgrade or a typing mistake', () => {
  expect(nextRelease(['v0.5.1'], '0.6.0')).toBeNull()
  expect(() => nextRelease(['v0.6.0-next.10'], '0.6.0-next.9')).toThrow('higher than v0.6.0-next.10')
  expect(() => nextRelease([], '0.6.0-nxt.1')).toThrow('Expected a version such as')
  expect(() => nextRelease([], '')).toThrow('Expected a version such as')
  // The cask refuses this one, and it runs after the release is public.
  expect(() => nextRelease([], '0.6.0-next.0')).toThrow('Expected a version such as')
})
