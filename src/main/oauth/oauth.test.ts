import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '../providers/types'
import { refreshTokens, SignInExpiredError } from './oauth'

const client = { authorizeUrl: '', tokenUrl: 'https://token.invalid', clientId: 'id', scopes: [] }

describe('a token request that fails', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('says the sign-in is gone when Google refuses the refresh token', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ error: 'invalid_grant' }, { status: 400 }))
    await expect(refreshTokens(client, 'old')).rejects.toBeInstanceOf(SignInExpiredError)
  })

  it('keeps the status of an answer that is no JSON, such as an error page from a proxy', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html>Bad Gateway</html>', { status: 502 }))
    const failure = refreshTokens(client, 'token')
    await expect(failure).rejects.toBeInstanceOf(ApiError)
    await expect(failure).rejects.toMatchObject({ status: 502 })
  })
})
