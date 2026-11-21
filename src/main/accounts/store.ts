import type { Account } from '../../shared/types'
import { createJsonFile } from '../json-file'

export interface Codec {
  encrypt(plain: string): Promise<string>
  /** `stale` means the key changed since encrypting; the value should be encrypted again. */
  decrypt(cipher: string): Promise<{ plain: string; stale: boolean }>
}

interface StoredAccount extends Account {
  /** Encrypted refresh token. */
  secret: string
}

export interface AccountStore {
  list(): Promise<Account[]>
  getRefreshToken(id: string): Promise<string>
  save(account: Account, refreshToken: string): Promise<void>
  remove(id: string): Promise<void>
}

export function createAccountStore(file: string, codec: Codec): AccountStore {
  const { read, update } = createJsonFile<StoredAccount[]>(file, [], 0o600)

  async function save(account: Account, refreshToken: string): Promise<void> {
    const secret = await codec.encrypt(refreshToken)
    await update((accounts) => [...accounts.filter((a) => a.id !== account.id), { ...account, secret }])
  }

  return {
    async list() {
      return (await read()).map(({ secret: _secret, ...account }) => account)
    },

    async getRefreshToken(id) {
      const stored = (await read()).find((a) => a.id === id)
      if (!stored) throw new Error(`Unknown account: ${id}`)
      const { plain, stale } = await codec.decrypt(stored.secret)
      if (stale) {
        const { secret: _secret, ...account } = stored
        await save(account, plain)
      }
      return plain
    },

    save,

    async remove(id) {
      await update((accounts) => accounts.filter((a) => a.id !== id))
    },
  }
}
