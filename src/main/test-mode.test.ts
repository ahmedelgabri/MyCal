import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { readTestMode } from './test-mode'

const root = mkdtempSync(path.join(tmpdir(), 'mycal-test-mode-'))
afterAll(() => rmSync(root, { force: true, recursive: true }))
const options = { packaged: false, tmpdir: path.join(root, 'temp') }
const profile = path.join(options.tmpdir, 'profile')
mkdirSync(profile, { recursive: true })
const env = {
  MYCAL_E2E: '1',
  MYCAL_E2E_USER_DATA: profile,
  MYCAL_E2E_GOOGLE_URL: 'http://127.0.0.1:4100',
  MYCAL_E2E_HELPER: '/repo/e2e/fake-helper.mjs',
}

describe('readTestMode', () => {
  it('refuses to run in the packaged app', () => {
    expect(() => readTestMode(env, { ...options, packaged: true })).toThrow(/development builds/u)
  })

  it('refuses a profile outside the temp folder, such as the real one', () => {
    const real = { ...env, MYCAL_E2E_USER_DATA: '/Users/me/Library/Application Support/MyCal' }
    expect(() => readTestMode(real, options)).toThrow(/MYCAL_E2E_USER_DATA/u)
    expect(() => readTestMode({ ...env, MYCAL_E2E_USER_DATA: options.tmpdir }, options)).toThrow(/MYCAL_E2E_USER_DATA/u)
  })

  it('rejects a temporary path that resolves outside the test directory', () => {
    const link = path.join(options.tmpdir, 'link')
    symlinkSync(root, link)
    expect(() => readTestMode({ ...env, MYCAL_E2E_USER_DATA: link }, options)).toThrow(/MYCAL_E2E_USER_DATA/u)
    expect(readTestMode(env, options)).not.toBeNull()
  })

  it('refuses a Google address that is not local', () => {
    const remote = { ...env, MYCAL_E2E_GOOGLE_URL: 'https://www.googleapis.com' }
    expect(() => readTestMode(remote, options)).toThrow(/local address/u)
  })
})
