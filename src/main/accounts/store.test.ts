import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAccountStore, type Codec } from './store'

const reversingCodec: Codec = {
  encrypt: (plain) => [...plain].reverse().join(''),
  decrypt: (cipher) => [...cipher].reverse().join(''),
}

const work = { id: 'microsoft:me@work.com', provider: 'microsoft', email: 'me@work.com' } as const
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

  it('removes only the given account', async () => {
    const store = createAccountStore(file, reversingCodec)
    await store.save(personal, 'a')
    await store.save(work, 'b')
    await store.remove(work.id)

    expect(await store.list()).toEqual([personal])
    await expect(store.getRefreshToken(work.id)).rejects.toThrow('Unknown account')
  })
})
