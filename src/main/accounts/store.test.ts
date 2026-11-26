import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { UnknownAccount } from '../../shared/errors'
import { createAccountStore, type Codec } from './store'

const reverse = (text: string): string => Array.from(text).toReversed().join('')

const reversingCodec: Codec = {
  encrypt: (plain) => Effect.succeed(reverse(plain)),
  decrypt: (cipher) => Effect.succeed({ plain: reverse(cipher), stale: false }),
}

/** A codec whose key rotated: it still decrypts old values but marks them stale. */
const rotatedCodec: Codec = {
  encrypt: (plain) => Effect.succeed(`v2:${reverse(plain)}`),
  decrypt: (cipher) =>
    Effect.succeed(
      cipher.startsWith('v2:')
        ? { plain: reverse(cipher.slice(3)), stale: false }
        : { plain: reverse(cipher), stale: true },
    ),
}

const work = { id: 'google:me@work.com', provider: 'google', email: 'me@work.com' } as const
const personal = { id: 'google:me@gmail.com', provider: 'google', email: 'me@gmail.com' } as const

describe('account store', () => {
  let dir: string
  let file: string
  const fileText = Effect.promise(async () => fs.readFile(file, 'utf8'))

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'calendar-store-'))
    file = path.join(dir, 'accounts.json')
  })

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it.effect('starts empty when no file exists', () =>
    Effect.gen(function* () {
      expect(yield* createAccountStore(file, reversingCodec).list()).toEqual([])
    }),
  )

  it.effect('keeps a newer secret only for an account that is still there', () =>
    Effect.gen(function* () {
      const store = createAccountStore(file, reversingCodec)
      yield* store.save(work, 'old')
      yield* store.keepSecret(work.id, 'new')
      expect(yield* store.getSecret(work.id)).toBe('new')

      yield* store.remove(work.id)
      yield* store.keepSecret(work.id, 'newer')
      expect(yield* store.list()).toEqual([])
    }),
  )

  it.effect('persists accounts across instances and never writes tokens in plain text', () =>
    Effect.gen(function* () {
      yield* createAccountStore(file, reversingCodec).save(personal, 'refresh-123')

      const reopened = createAccountStore(file, reversingCodec)
      expect(yield* reopened.list()).toEqual([personal])
      expect(yield* reopened.getSecret(personal.id)).toBe('refresh-123')
      expect(yield* fileText).not.toContain('refresh-123')
    }),
  )

  it.effect('replaces the token when the same account signs in again', () =>
    Effect.gen(function* () {
      const store = createAccountStore(file, reversingCodec)
      yield* store.save(work, 'old')
      yield* store.save(work, 'new')

      expect(yield* store.list()).toEqual([work])
      expect(yield* store.getSecret(work.id)).toBe('new')
    }),
  )

  it.effect('encrypts a token again when the key has changed', () =>
    Effect.gen(function* () {
      yield* createAccountStore(file, reversingCodec).save(personal, 'refresh-123')

      const store = createAccountStore(file, rotatedCodec)

      expect(yield* store.getSecret(personal.id)).toBe('refresh-123')
      expect(yield* fileText).toContain('v2:')
      expect(yield* store.list()).toEqual([personal])
    }),
  )

  it.effect('keeps every change when several come at once', () =>
    Effect.gen(function* () {
      yield* createAccountStore(file, reversingCodec).save(personal, 'a')
      const store = createAccountStore(file, rotatedCodec)

      // Each read of the old token saves it again, while another account signs in.
      yield* Effect.all([...Array.from({ length: 5 }, () => store.getSecret(personal.id)), store.save(work, 'b')], {
        concurrency: 'unbounded',
      })

      expect(yield* store.list()).toEqual(expect.arrayContaining([personal, work]))
      expect(yield* store.getSecret(work.id)).toBe('b')
    }),
  )

  it.effect('removes only the given account', () =>
    Effect.gen(function* () {
      const store = createAccountStore(file, reversingCodec)
      yield* store.save(personal, 'a')
      yield* store.save(work, 'b')
      yield* store.remove(work.id)

      expect(yield* store.list()).toEqual([personal])
      expect(yield* Effect.flip(store.getSecret(work.id))).toBeInstanceOf(UnknownAccount)
    }),
  )
})
