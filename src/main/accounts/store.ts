import { Effect } from 'effect'

import { UnknownAccount, type KeychainFailed, type StoreFailed } from '../../shared/errors'
import type { Account } from '../../shared/types'
import { makeJsonFile } from '../json-file'

/** Encrypts the secrets MyCal keeps on disk: with the Keychain, or as plain text in tests. */
export interface Codec {
  encrypt: (plain: string) => Effect.Effect<string, KeychainFailed>
  /** `stale` means the key changed since encrypting; the value should be encrypted again. */
  decrypt: (cipher: string) => Effect.Effect<{ plain: string; stale: boolean }, KeychainFailed>
}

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

export function createAccountStore(file: string, { encrypt, decrypt }: Codec): AccountStore {
  const accounts = makeJsonFile<StoredAccount[]>(file, [], 0o600)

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
