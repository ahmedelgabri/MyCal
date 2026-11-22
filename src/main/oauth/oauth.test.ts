import { afterEach, describe, expect, it, vi } from '@effect/vitest'
import { Effect } from 'effect'

import { ApiError, SignInExpiredError } from '../../shared/errors'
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

  it.effect('keeps the status of an answer that is no JSON, such as an error page from a proxy', () =>
    Effect.gen(function* () {
      vi.stubGlobal('fetch', async () => new Response('<html>Bad Gateway</html>', { status: 502 }))
      const failure = yield* Effect.flip(refreshTokens(client, 'token'))
      expect(failure).toBeInstanceOf(ApiError)
      expect(failure).toMatchObject({ status: 502 })
    }),
  )
})
