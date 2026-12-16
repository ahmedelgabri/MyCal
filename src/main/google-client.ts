import fs from 'node:fs/promises'
import path from 'node:path'

import { Effect, Option, Schema } from 'effect'

import { InvalidInput, StoreFailed, type KeychainFailed } from '../shared/errors'
import { hasText } from '../shared/text'
import { GoogleClientSchema, type GoogleClient, type GoogleClientStatus } from '../shared/types'
import type { Codec } from './accounts/store'
import { readJson } from './json-file'
import { errorMessage } from './settle'
import { makeValueCache } from './value-cache'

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

const SecretFileSchema = Schema.Struct({ secret: Schema.String })
const decodeGoogleClient = Schema.decodeUnknownEffect(Schema.fromJsonString(GoogleClientSchema))

export function createGoogleClientStore(
  file: string,
  { encrypt, decrypt }: Codec,
  builtIn: GoogleClient | null,
): GoogleClientStore {
  const failed = (error: unknown): StoreFailed => new StoreFailed({ file, message: errorMessage(error) })
  // Cached after first Keychain decrypt so token refreshes do not re-read disk and Keychain each time.
  const cache = makeValueCache(
    Effect.gen(function* () {
      const stored = yield* readJson(file, SecretFileSchema)
      if (Option.isNone(stored)) return null
      const { plain } = yield* decrypt(stored.value.secret)
      return yield* decodeGoogleClient(plain).pipe(Effect.mapError((error) => failed(error)))
    }).pipe(Effect.withSpan('googleclient.saved')),
  )

  return {
    current: () => cache.get.pipe(Effect.map((own) => own ?? builtIn)),

    status: () =>
      cache.get.pipe(
        Effect.map((own): GoogleClientStatus => {
          if (own) return { source: 'saved', clientId: own.id }
          return builtIn ? { source: 'built-in', clientId: '' } : { source: 'none', clientId: '' }
        }),
      ),

    save: Effect.fn('googleclient.save')(function* (client) {
      if (client === null) {
        yield* Effect.tryPromise({ try: async () => fs.rm(file, { force: true }), catch: failed })
        yield* cache.set(null)
        return
      }
      if (!hasText(client.id) || !hasText(client.secret))
        return yield* new InvalidInput({ message: 'Enter both the client ID and the secret.' })
      const trimmed: GoogleClient = { id: client.id.trim(), secret: client.secret.trim() }
      const secret = yield* encrypt(JSON.stringify(trimmed))
      yield* Effect.tryPromise({
        try: async () => {
          await fs.mkdir(path.dirname(file), { recursive: true })
          await fs.writeFile(file, JSON.stringify({ secret }), { mode: 0o600 })
        },
        catch: failed,
      })
      yield* cache.set(trimmed)
    }),
  }
}
