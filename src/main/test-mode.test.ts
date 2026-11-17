import { describe, expect, it } from 'vitest'

import { isLoopback, readTestMode } from './test-mode'

const options = { packaged: false, tmpdir: '/tmp' }
const env = {
  MYCAL_E2E: '1',
  MYCAL_E2E_USER_DATA: '/tmp/mycal-e2e-1',
  MYCAL_E2E_GOOGLE_URL: 'http://127.0.0.1:4100',
  MYCAL_E2E_HELPER: '/repo/e2e/fake-helper.mjs',
}

describe('readTestMode', () => {
  it('is off unless asked for', () => {
    expect(readTestMode({}, options)).toBeNull()
  })

  it('points Google and the helper at the test stand-ins', () => {
    expect(readTestMode(env, options)).toMatchObject({
      userData: '/tmp/mycal-e2e-1',
      helper: '/repo/e2e/fake-helper.mjs',
      google: { api: 'http://127.0.0.1:4100/calendar/v3', token: 'http://127.0.0.1:4100/token' },
    })
  })

  it('refuses to run in the packaged app', () => {
    expect(() => readTestMode(env, { ...options, packaged: true })).toThrow(/development builds/u)
  })

  it('refuses a profile outside the temp folder, such as the real one', () => {
    const real = { ...env, MYCAL_E2E_USER_DATA: '/Users/me/Library/Application Support/MyCal' }
    expect(() => readTestMode(real, options)).toThrow(/MYCAL_E2E_USER_DATA/u)
    expect(() => readTestMode({ ...env, MYCAL_E2E_USER_DATA: '/tmp' }, options)).toThrow(/MYCAL_E2E_USER_DATA/u)
  })

  it('refuses a Google address that is not local', () => {
    const remote = { ...env, MYCAL_E2E_GOOGLE_URL: 'https://www.googleapis.com' }
    expect(() => readTestMode(remote, options)).toThrow(/local address/u)
  })

  it('refuses a half set up environment', () => {
    expect(() => readTestMode({ MYCAL_E2E: '1' }, options)).toThrow(/MYCAL_E2E_USER_DATA/u)
  })
})

describe('isLoopback', () => {
  it('accepts only local addresses', () => {
    expect(isLoopback('http://127.0.0.1:9/x')).toBe(true)
    expect(isLoopback('https://oauth2.googleapis.com/token')).toBe(false)
    expect(isLoopback('not a url')).toBe(false)
  })
})
