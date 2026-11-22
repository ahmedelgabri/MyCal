import { Effect } from 'effect'

import type { Account } from '../../shared/types'
import { KeychainFailed, UnknownAccount, type StoreFailed } from '../errors'
import { makeJsonFile } from '../json-file'
import { errorMessage } from '../settle'

export interface Codec {
  encrypt(plain: string): Promise<string>
  /** `stale` means the key changed since encrypting; the value should be encrypted again. */
  decrypt(cipher: string): Promise<{ plain: string; stale: boolean }>
}

const keychainFailed = (error: unknown): KeychainFailed => new KeychainFailed({ message: errorMessage(error) })

/** The codec's work as effects, with a Keychain failure typed. */
export const codecEffects = (
  codec: Codec,
): {
  encrypt: (plain: string) => Effect.Effect<string, KeychainFailed>
  decrypt: (cipher: string) => Effect.Effect<{ plain: string; stale: boolean }, KeychainFailed>
} => ({
  encrypt: (plain) => Effect.tryPromise({ try: async () => codec.encrypt(plain), catch: keychainFailed }),
  decrypt: (cipher) => Effect.tryPromise({ try: async () => codec.decrypt(cipher), catch: keychainFailed }),
})

interface StoredAccount extends Account {
  /** Encrypted refresh token. */
  secret: string
}

export interface AccountStore {
  list: () => Effect.Effect<Account[], StoreFailed>
  getRefreshToken: (id: string) => Effect.Effect<string, StoreFailed | KeychainFailed | UnknownAccount>
  save: (account: Account, refreshToken: string) => Effect.Effect<void, StoreFailed | KeychainFailed>
  remove: (id: string) => Effect.Effect<void, StoreFailed>
}

export function createAccountStore(file: string, codec: Codec): AccountStore {
  const accounts = makeJsonFile<StoredAccount[]>(file, [], 0o600)
  const { encrypt, decrypt } = codecEffects(codec)

  const save = (account: Account, refreshToken: string): Effect.Effect<void, StoreFailed | KeychainFailed> =>
    encrypt(refreshToken).pipe(
      Effect.flatMap((secret) =>
        accounts.update((list) => [...list.filter((a) => a.id !== account.id), { ...account, secret }]),
      ),
    )

  return {
    list: () => accounts.read.pipe(Effect.map((list) => list.map(({ secret: _secret, ...account }) => account))),

    getRefreshToken: (id) =>
      Effect.gen(function* () {
        const stored = (yield* accounts.read).find((a) => a.id === id)
        if (!stored) return yield* new UnknownAccount({ id, message: `Unknown account: ${id}` })
        const { plain, stale } = yield* decrypt(stored.secret)
        if (stale) {
          const { secret: _secret, ...account } = stored
          yield* save(account, plain)
        }
        return plain
      }),

    save,

    remove: (id) => accounts.update((list) => list.filter((a) => a.id !== id)),
  }
}
