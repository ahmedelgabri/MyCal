import { expect, it } from 'vitest'

import { releaseVersion } from './release-version.mjs'

it('keeps an unpublished version eligible until its release is live', () => {
  expect(releaseVersion('v0.3.0-703.g071ea60', '0.4.0')).toBe('0.4.0')
  expect(releaseVersion('v0.4.0', '0.4.0')).toBeNull()
  expect(releaseVersion('v0.4.0', '0.4.1')).toBe('0.4.1')
})

it('stops a downgrade, prerelease or missing baseline before signing', () => {
  expect(() => releaseVersion('v0.4.0', '0.3.9')).toThrow('Expected a stable version')
  expect(() => releaseVersion('v0.4.0', '0.5.0-beta.1')).toThrow('Expected a stable version')
  expect(() => releaseVersion('v0.4.0-beta.1', '0.5.0')).toThrow('Expected a stable version')
  expect(() => releaseVersion('', '0.4.0')).toThrow('Expected a stable version')
})
