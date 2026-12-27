import { expect, it } from 'vitest'

import { nextRelease } from './next-version.mjs'

it('releases a Next version once, and compares it with other Next versions only', () => {
  expect(nextRelease('next', ['v0.7.0', 'v0.5.1'], '0.6.0-next.1')).toEqual({
    version: '0.6.0-next.1',
    previous: undefined,
  })
  expect(nextRelease('next', ['v0.6.0-next.9', 'v0.7.0', 'v0.6.0-next.10'], '0.6.0-next.11')).toEqual({
    version: '0.6.0-next.11',
    previous: 'v0.6.0-next.10',
  })
  expect(nextRelease('next', ['v0.6.0-next.10'], '0.6.0-next.10')).toBeNull()
})

it('keeps the versions of MyCal Next and MyCal Alpha apart', () => {
  const tags = ['v0.6.0-next.12', 'v0.6.0-alpha.2', 'v0.5.1']
  expect(nextRelease('alpha', tags, '0.6.0-alpha.3')).toEqual({ version: '0.6.0-alpha.3', previous: 'v0.6.0-alpha.2' })
  // Its release would replace MyCal Next.
  expect(() => nextRelease('alpha', tags, '0.6.0-next.13')).toThrow('Expected a version such as 0.6.0-alpha.1')
})

it('releases nothing for a plain version, and stops a downgrade or a typing mistake', () => {
  expect(nextRelease('next', ['v0.5.1'], '0.6.0')).toBeNull()
  expect(() => nextRelease('next', ['v0.6.0-next.10'], '0.6.0-next.9')).toThrow('higher than v0.6.0-next.10')
  expect(() => nextRelease('next', [], '0.6.0-nxt.1')).toThrow('Expected a version such as')
  expect(() => nextRelease('next', [], '')).toThrow('Expected a version such as')
  // The cask refuses this one, and it runs after the release is public.
  expect(() => nextRelease('next', [], '0.6.0-next.0')).toThrow('Expected a version such as')
})
