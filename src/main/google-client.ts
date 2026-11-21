import fs from 'node:fs/promises'
import path from 'node:path'

import { hasText } from '../shared/text'
import type { GoogleClient, GoogleClientStatus } from '../shared/types'
import type { Codec } from './accounts/store'

/**
 * The OAuth client MyCal signs in to Google with. A build can carry one (from `.env.local`), and anyone
 * can enter their own, from their own Google Cloud project; the one entered wins. It is stored encrypted,
 * like refresh tokens.
 */
export interface GoogleClientStore {
  /** The client to sign in with, or null when there is none yet. */
  current: () => Promise<GoogleClient | null>
  status: () => Promise<GoogleClientStatus>
  /** Saves the user's own client; null removes it, which goes back to the built-in one if there is one. */
  save: (client: GoogleClient | null) => Promise<void>
}

/** Reads the file Google Cloud's "Download JSON" gives for an OAuth client of type Desktop app. */
export function readClientFile(text: string): GoogleClient {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('This file is not JSON. Pick the file from "Download JSON" on a Desktop app client.')
  }
  const installed = (parsed as { installed?: { client_id?: unknown; client_secret?: unknown } } | null)?.installed
  if (typeof installed?.client_id !== 'string' || typeof installed.client_secret !== 'string') {
    const web = (parsed as { web?: unknown } | null)?.web !== undefined
    throw new Error(
      web
        ? 'This is a client of type Web application. MyCal needs one of type Desktop app.'
        : 'This is not a Google OAuth client file. Pick the file from "Download JSON" on a Desktop app client.',
    )
  }
  return { id: installed.client_id, secret: installed.client_secret }
}

export function createGoogleClientStore(file: string, codec: Codec, builtIn: GoogleClient | null): GoogleClientStore {
  async function saved(): Promise<GoogleClient | null> {
    try {
      const { secret } = JSON.parse(await fs.readFile(file, 'utf8')) as { secret: string }
      return JSON.parse((await codec.decrypt(secret)).plain) as GoogleClient
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  return {
    current: async () => (await saved()) ?? builtIn,

    async status() {
      const own = await saved()
      if (own) return { source: 'saved', clientId: own.id }
      return builtIn ? { source: 'built-in', clientId: '' } : { source: 'none', clientId: '' }
    },

    async save(client) {
      if (client === null) {
        await fs.rm(file, { force: true })
        return
      }
      if (!hasText(client.id) || !hasText(client.secret)) throw new Error('Enter both the client ID and the secret.')
      await fs.mkdir(path.dirname(file), { recursive: true })
      const secret = await codec.encrypt(JSON.stringify({ id: client.id.trim(), secret: client.secret.trim() }))
      await fs.writeFile(file, JSON.stringify({ secret }), { mode: 0o600 })
    },
  }
}
