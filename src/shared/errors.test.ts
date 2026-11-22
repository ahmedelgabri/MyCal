import { expect, it } from 'vitest'

import { ApiError, ImportFailed, received, sendable } from './errors'

// The answer crosses Electron's structured clone, which keeps plain data only.
const across = (error: unknown): Error => received(structuredClone(sendable(error)))

it('rebuilds a typed failure from the main process as the same class, with its fields and message', () => {
  const refused = across(new ApiError({ status: 401, message: 'Sign in again' }))
  expect(refused).toBeInstanceOf(ApiError)
  expect(refused).toMatchObject({ status: 401, message: 'Sign in again' })
  expect(across(new ImportFailed({ file: 'a.ics', message: 'Not a calendar' }))).toMatchObject({ file: 'a.ics' })
})

it('rebuilds any other failure as a plain Error with its message', () => {
  const plain = across(new Error('Disk full'))
  expect(plain.constructor).toBe(Error)
  expect(plain.message).toBe('Disk full')
  expect(across('gone').message).toBe('gone')
})
