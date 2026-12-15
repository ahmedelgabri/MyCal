import { expect, it } from 'vitest'

import { releaseVersion } from './release-version.mjs'

it('publishes a version bump but not an ordinary push', () => {
  expect(releaseVersion('0.3.0', '0.4.0')).toBe('0.4.0')
  expect(releaseVersion('0.4.0', '0.4.0')).toBeNull()
})

it('stops a downgrade, prerelease or missing baseline before signing', () => {
  expect(() => releaseVersion('0.4.0', '0.3.9')).toThrow('Expected a stable version')
  expect(() => releaseVersion('0.4.0', '0.5.0-beta.1')).toThrow('Expected a stable version')
  expect(() => releaseVersion('', '0.4.0')).toThrow('Expected a stable version')
})
