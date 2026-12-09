import { Effect, Schema } from 'effect'

import { UnknownAccount, type KeychainFailed, type StoreFailed } from '../../shared/errors'
import { AccountSchema, type Account } from '../../shared/types'
import { makeJsonFile } from '../json-file'

/** Encrypts the secrets MyCal keeps on disk: with the Keychain, or as plain text in tests. */
export interface Codec {
  encrypt: (plain: string) => Effect.Effect<string, KeychainFailed>
  /** `stale` means the key changed since encrypting; the value should be encrypted again. */
  decrypt: (cipher: string) => Effect.Effect<{ plain: string; stale: boolean }, KeychainFailed>
}

const StoredAccounts = Schema.mutable(
  Schema.Array(
    Schema.Struct({
      ...AccountSchema.fields,
      /** Encrypted OAuth refresh token or iCloud app-specific password. */
      secret: Schema.String,
    }),
  ),
)

export interface AccountStore {
  list: () => Effect.Effect<Account[], StoreFailed>
  getSecret: (id: string) => Effect.Effect<string, StoreFailed | KeychainFailed | UnknownAccount>
  /** Adds the account, or replaces it and its secret, as a sign-in does. */
  save: (account: Account, plain: string) => Effect.Effect<void, StoreFailed | KeychainFailed>
  /** A newer secret for an account that is kept; one removed meanwhile stays removed. */
  keepSecret: (id: string, plain: string) => Effect.Effect<void, StoreFailed | KeychainFailed>
  remove: (id: string) => Effect.Effect<void, StoreFailed>
}

export function createAccountStore(file: string, { encrypt, decrypt }: Codec): AccountStore {
  const onDisk = makeJsonFile(file, StoredAccounts, [], 0o600)
  // The list as last read. Only this store writes the file, and each write bumps `version` so an in-flight
  // read started before an update never caches stale accounts after the update finishes.
  let known: typeof StoredAccounts.Type | undefined
  let version = 0
  const accounts: typeof onDisk = {
    read: Effect.suspend(() => {
      if (known !== undefined) return Effect.succeed(known)
      const started = version
      return onDisk.read.pipe(
        Effect.tap((list) =>
          Effect.sync(() => {
            if (version === started) known = list
          }),
        ),
      )
    }),
    update: (change) =>
      onDisk.update(change).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            version += 1
            known = undefined
          }),
        ),
      ),
  }

  const save = (account: Account, plain: string): Effect.Effect<void, StoreFailed | KeychainFailed> =>
    encrypt(plain).pipe(
      Effect.flatMap((secret) =>
        accounts.update((list) => [...list.filter((a) => a.id !== account.id), { ...account, secret }]),
      ),
    )

  const keepSecret = (id: string, plain: string): Effect.Effect<void, StoreFailed | KeychainFailed> =>
    encrypt(plain).pipe(
      Effect.flatMap((secret) => accounts.update((list) => list.map((a) => (a.id === id ? { ...a, secret } : a)))),
    )

  return {
    list: () => accounts.read.pipe(Effect.map((list) => list.map(({ secret: _secret, ...account }) => account))),

    getSecret: Effect.fn('accountstore.getSecret')(function* (id) {
      const stored = (yield* accounts.read).find((a) => a.id === id)
      if (!stored) return yield* new UnknownAccount({ id, message: `Unknown account: ${id}` })
      const { plain, stale } = yield* decrypt(stored.secret)
      if (stale) yield* keepSecret(id, plain)
      return plain
    }),

    save,
    keepSecret,

    remove: (id) => accounts.update((list) => list.filter((a) => a.id !== id)),
  }
}
