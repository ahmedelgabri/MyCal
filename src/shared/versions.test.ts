import { expect, it } from 'vitest'

import { isNewer } from './versions'

it('orders stable releases by major, minor and patch numbers', () => {
  expect(isNewer('0.4.1', '0.4.0')).toBe(true)
  expect(isNewer('0.4.0', '0.4.0')).toBe(false)
  expect(isNewer('0.4.0', '0.4.1')).toBe(false)
  expect(isNewer('0.10.0', '0.9.12')).toBe(true)
  expect(isNewer('1.0.0', '0.10.12')).toBe(true)
})

it('does not advertise a malformed version, a beta or a development build', () => {
  for (const version of ['0.5', '0.05.0', '0.5.0-611.gd670fd0', '0.5.0-beta.1', '0.5.0/notes', '']) {
    expect(isNewer(version, '0.4.0')).toBe(false)
    expect(isNewer('1.0.0', version)).toBe(false)
  }
})
