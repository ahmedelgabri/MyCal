import fs from 'node:fs/promises'
import path from 'node:path'
import type { Account } from '../../shared/types'

export interface Codec {
  encrypt(plain: string): string
  decrypt(cipher: string): string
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
  async function read(): Promise<StoredAccount[]> {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8')) as StoredAccount[]
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw err
    }
  }

  async function write(accounts: StoredAccount[]): Promise<void> {
    await fs.mkdir(path.dirname(file), { recursive: true })
    // Write then rename so a crash never leaves a half-written file.
    const tmp = `${file}.tmp`
    await fs.writeFile(tmp, JSON.stringify(accounts, null, 2), { mode: 0o600 })
    await fs.rename(tmp, file)
  }

  return {
    async list() {
      return (await read()).map(({ secret: _secret, ...account }) => account)
    },

    async getRefreshToken(id) {
      const account = (await read()).find((a) => a.id === id)
      if (!account) throw new Error(`Unknown account: ${id}`)
      return codec.decrypt(account.secret)
    },

    async save(account, refreshToken) {
      const others = (await read()).filter((a) => a.id !== account.id)
      await write([...others, { ...account, secret: codec.encrypt(refreshToken) }])
    },

    async remove(id) {
      await write((await read()).filter((a) => a.id !== id))
    },
  }
}
