import fs from 'node:fs/promises'
import path from 'node:path'

import { Effect } from 'effect'

import { hasText } from '../shared/text'
import type { GoogleClient, GoogleClientStatus } from '../shared/types'
import { codecEffects, type Codec } from './accounts/store'
import { InvalidInput, StoreFailed, type KeychainFailed } from './errors'
import { errorMessage } from './settle'

/**
 * The OAuth client MyCal signs in to Google with. A build can carry one (from `.env.local`), and anyone
 * can enter their own, from their own Google Cloud project; the one entered wins. It is stored encrypted,
 * like refresh tokens.
 */
export interface GoogleClientStore {
  /** The client to sign in with, or null when there is none yet. */
  current: () => Effect.Effect<GoogleClient | null, StoreFailed | KeychainFailed>
  status: () => Effect.Effect<GoogleClientStatus, StoreFailed | KeychainFailed>
  /** Saves the user's own client; null removes it, which goes back to the built-in one if there is one. */
  save: (client: GoogleClient | null) => Effect.Effect<void, StoreFailed | KeychainFailed | InvalidInput>
}

export function createGoogleClientStore(file: string, codec: Codec, builtIn: GoogleClient | null): GoogleClientStore {
  const { encrypt, decrypt } = codecEffects(codec)
  const failed = (error: unknown): StoreFailed => new StoreFailed({ file, message: errorMessage(error) })

  const saved: Effect.Effect<GoogleClient | null, StoreFailed | KeychainFailed> = Effect.gen(function* () {
    const stored = yield* Effect.tryPromise({
      try: async (): Promise<{ secret: string } | null> => {
        try {
          return JSON.parse(await fs.readFile(file, 'utf8')) as { secret: string }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
          throw error
        }
      },
      catch: failed,
    })
    if (!stored) return null
    return JSON.parse((yield* decrypt(stored.secret)).plain) as GoogleClient
  })

  return {
    current: () => saved.pipe(Effect.map((own) => own ?? builtIn)),

    status: () =>
      saved.pipe(
        Effect.map((own): GoogleClientStatus => {
          if (own) return { source: 'saved', clientId: own.id }
          return builtIn ? { source: 'built-in', clientId: '' } : { source: 'none', clientId: '' }
        }),
      ),

    save: (client) =>
      Effect.gen(function* () {
        if (client === null)
          return yield* Effect.tryPromise({ try: async () => fs.rm(file, { force: true }), catch: failed })
        if (!hasText(client.id) || !hasText(client.secret))
          return yield* new InvalidInput({ message: 'Enter both the client ID and the secret.' })
        const secret = yield* encrypt(JSON.stringify({ id: client.id.trim(), secret: client.secret.trim() }))
        return yield* Effect.tryPromise({
          try: async () => {
            await fs.mkdir(path.dirname(file), { recursive: true })
            await fs.writeFile(file, JSON.stringify({ secret }), { mode: 0o600 })
          },
          catch: failed,
        })
      }),
  }
}
