import { expect, it } from 'vitest'

import { isNewer } from './versions'

it('orders releases by version, then by how many commits they have', () => {
  expect(isNewer('0.2.0-413.gabcdef1', '0.2.0-412.g1a2b3c4')).toBe(true)
  expect(isNewer('0.2.0-412.g1a2b3c4', '0.2.0-412.g1a2b3c4')).toBe(false)
  expect(isNewer('0.2.0-411.gabcdef1', '0.2.0-412.g1a2b3c4')).toBe(false)
  expect(isNewer('0.3.0-2.gabcdef1', '0.2.0-412.g1a2b3c4')).toBe(true)
  expect(isNewer('0.2.0-9.gabcdef1', '0.10.0-1.g1a2b3c4')).toBe(false)
})

it('never calls a build from source, or a release from before the count, out of date', () => {
  expect(isNewer('0.2.0-413.gabcdef1', '0.2.0')).toBe(false)
  expect(isNewer('0.2.0-413.gabcdef1', '0.1.0-g1a2b3c4')).toBe(false)
  expect(isNewer('not a version', '0.2.0-412.g1a2b3c4')).toBe(false)
})
