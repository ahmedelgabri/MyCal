import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createAccountStore, type Codec } from './store'

const reverse = (text: string): string => Array.from(text).toReversed().join('')

const reversingCodec: Codec = {
  encrypt: async (plain) => reverse(plain),
  decrypt: async (cipher) => ({ plain: reverse(cipher), stale: false }),
}

/** A codec whose key rotated: it still decrypts old values but marks them stale. */
const rotatedCodec: Codec = {
  encrypt: async (plain) => `v2:${reverse(plain)}`,
  decrypt: async (cipher) =>
    cipher.startsWith('v2:')
      ? { plain: reverse(cipher.slice(3)), stale: false }
      : { plain: reverse(cipher), stale: true },
}

const work = { id: 'google:me@work.com', provider: 'google', email: 'me@work.com' } as const
const personal = { id: 'google:me@gmail.com', provider: 'google', email: 'me@gmail.com' } as const

describe('account store', () => {
  let dir: string
  let file: string

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'calendar-store-'))
    file = path.join(dir, 'accounts.json')
  })

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('starts empty when no file exists', async () => {
    expect(await createAccountStore(file, reversingCodec).list()).toEqual([])
  })

  it('persists accounts across instances and never writes tokens in plain text', async () => {
    await createAccountStore(file, reversingCodec).save(personal, 'refresh-123')

    const reopened = createAccountStore(file, reversingCodec)
    expect(await reopened.list()).toEqual([personal])
    expect(await reopened.getRefreshToken(personal.id)).toBe('refresh-123')
    expect(await fs.readFile(file, 'utf8')).not.toContain('refresh-123')
  })

  it('replaces the token when the same account signs in again', async () => {
    const store = createAccountStore(file, reversingCodec)
    await store.save(work, 'old')
    await store.save(work, 'new')

    expect(await store.list()).toEqual([work])
    expect(await store.getRefreshToken(work.id)).toBe('new')
  })

  it('encrypts a token again when the key has changed', async () => {
    await createAccountStore(file, reversingCodec).save(personal, 'refresh-123')

    const store = createAccountStore(file, rotatedCodec)

    expect(await store.getRefreshToken(personal.id)).toBe('refresh-123')
    expect(await fs.readFile(file, 'utf8')).toContain('v2:')
    expect(await store.list()).toEqual([personal])
  })

  it('keeps every change when several come at once', async () => {
    await createAccountStore(file, reversingCodec).save(personal, 'a')
    const store = createAccountStore(file, rotatedCodec)

    // Each read of the old token saves it again, while another account signs in.
    await Promise.all([
      ...Array.from({ length: 5 }, async () => store.getRefreshToken(personal.id)),
      store.save(work, 'b'),
    ])

    expect(await store.list()).toEqual(expect.arrayContaining([personal, work]))
    expect(await store.getRefreshToken(work.id)).toBe('b')
  })

  it('removes only the given account', async () => {
    const store = createAccountStore(file, reversingCodec)
    await store.save(personal, 'a')
    await store.save(work, 'b')
    await store.remove(work.id)

    expect(await store.list()).toEqual([personal])
    await expect(store.getRefreshToken(work.id)).rejects.toThrow('Unknown account')
  })
})
