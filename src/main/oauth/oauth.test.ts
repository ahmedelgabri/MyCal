import { afterEach, describe, expect, it, vi } from '@effect/vitest'
import { Effect } from 'effect'

import { SignInExpiredError } from '../../shared/errors'
import { refreshTokens } from './oauth'

const client = { authorizeUrl: '', tokenUrl: 'https://token.invalid', clientId: 'id', scopes: [] }

describe('a token request that fails', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.effect('says the sign-in is gone when Google refuses the refresh token', () =>
    Effect.gen(function* () {
      vi.stubGlobal('fetch', async () => Response.json({ error: 'invalid_grant' }, { status: 400 }))
      expect(yield* Effect.flip(refreshTokens(client, 'old'))).toBeInstanceOf(SignInExpiredError)
    }),
  )
})
