import path from 'node:path'

import { Effect } from 'effect'

import { DesktopFailed } from '../shared/errors'
import type { GoogleClient } from '../shared/types'
import type { GoogleEndpoints } from './providers/google'
import { errorMessage } from './settle'

/**
 * End-to-end tests run the built app with a throwaway profile, a local stand-in for Google and a fake
 * EventKit helper, so they never touch real calendars. See AGENTS.md.
 */
export interface TestMode {
  userData: string
  google: GoogleEndpoints
  icloudUrl?: string
  googleClient: GoogleClient | null
  helper: string
  /** Where the stand-in publishes MyCal's Homebrew cask, and the version this run claims to be. */
  updates: { caskUrl: string; version?: string }
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

export const isLoopback = (url: string): boolean => URL.canParse(url) && LOOPBACK_HOSTS.has(new URL(url).hostname)

const isInside = (child: string, parent: string): boolean => {
  const relative = path.relative(parent, child)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * Returns null unless `MYCAL_E2E=1`. Throws rather than fall back to real data when test mode is asked
 * for in the packaged app or any of its settings points somewhere real.
 */
export function readTestMode(
  env: Record<string, string | undefined>,
  options: { packaged: boolean; tmpdir: string },
): TestMode | null {
  if (env['MYCAL_E2E'] !== '1') return null
  if (options.packaged) throw new Error('Test mode only runs in development builds')

  const userData = env['MYCAL_E2E_USER_DATA'] ?? ''
  const googleUrl = env['MYCAL_E2E_GOOGLE_URL'] ?? ''
  const icloudUrl = env['MYCAL_E2E_ICLOUD_URL']
  const helper = env['MYCAL_E2E_HELPER'] ?? ''
  if (!path.isAbsolute(userData) || !isInside(userData, options.tmpdir)) {
    throw new Error(`MYCAL_E2E_USER_DATA must be a folder inside ${options.tmpdir}`)
  }
  if (!isLoopback(googleUrl)) throw new Error('MYCAL_E2E_GOOGLE_URL must be a local address')
  if (icloudUrl !== undefined && !isLoopback(icloudUrl)) throw new Error('MYCAL_E2E_ICLOUD_URL must be a local address')
  if (!path.isAbsolute(helper)) throw new Error('MYCAL_E2E_HELPER must be an absolute path')

  return {
    userData,
    helper,
    icloudUrl,
    google: {
      api: `${googleUrl}/calendar/v3`,
      people: `${googleUrl}/people/v1`,
      admin: `${googleUrl}/admin/directory/v1`,
      authorize: `${googleUrl}/o/oauth2/v2/auth`,
      token: `${googleUrl}/token`,
    },
    updates: {
      caskUrl: `${googleUrl}/homebrew/mycal.rb`,
      ...(env['MYCAL_E2E_VERSION'] === undefined ? {} : { version: env['MYCAL_E2E_VERSION'] }),
    },
    // A test of the first-run setup starts without a client; the others get the stand-in's.
    googleClient: env['MYCAL_E2E_GOOGLE_CLIENT'] === 'none' ? null : { id: 'mycal-e2e', secret: 'mycal-e2e' },
  }
}

/** Makes every main-process request to a non-local address fail, so a wiring mistake cannot reach Google. */
export function blockRemoteFetch(): void {
  const { fetch } = globalThis
  globalThis.fetch = async (input, init): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input)
    if (!isLoopback(url)) throw new Error(`Test mode blocked a request to ${url}`)
    return fetch(input, init)
  }
}

/** Sign-in in test mode: follow the stand-in's redirect to MyCal's local receiver instead of opening a browser. */
export const followSignInRedirect = (url: string): Effect.Effect<void, DesktopFailed> =>
  Effect.tryPromise({
    try: async () => fetch(url),
    catch: (error) => new DesktopFailed({ message: errorMessage(error) }),
  }).pipe(Effect.asVoid)
