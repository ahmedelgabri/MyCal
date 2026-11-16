import { shell } from 'electron'

import { hasText } from '../../shared/text'
import { startLoopbackReceiver } from './loopback'
import { createPkce, randomState } from './pkce'

export interface OAuthClient {
  authorizeUrl: string
  tokenUrl: string
  clientId: string
  /** Google requires the secret even for desktop clients; it is not confidential there. */
  clientSecret?: string
  scopes: string[]
  /** Host in the redirect URI. Must match what is registered with the provider. */
  redirectHost: '127.0.0.1' | 'localhost'
  /** Microsoft expects the scopes again when refreshing; Google does not. */
  scopeOnRefresh?: boolean
  extraAuthorizeParams?: Record<string, string>
}

export interface TokenSet {
  accessToken: string
  refreshToken?: string
  idToken?: string
  expiresAt: number
}

interface TokenResponse {
  access_token: string
  refresh_token?: string
  id_token?: string
  expires_in: number
}

export async function signIn(client: OAuthClient): Promise<TokenSet> {
  const pkce = createPkce()
  const state = randomState()
  const receiver = await startLoopbackReceiver(state)
  const redirectUri = `http://${client.redirectHost}:${receiver.port}/`

  try {
    const url = new URL(client.authorizeUrl)
    url.search = new URLSearchParams({
      client_id: client.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: client.scopes.join(' '),
      state,
      code_challenge: pkce.challenge,
      code_challenge_method: 'S256',
      ...client.extraAuthorizeParams,
    }).toString()

    await shell.openExternal(url.toString())
    const code = await receiver.code

    return await requestToken(client, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: pkce.verifier,
    })
  } finally {
    receiver.close()
  }
}

export async function refreshTokens(client: OAuthClient, refreshToken: string): Promise<TokenSet> {
  return requestToken(client, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    ...(client.scopeOnRefresh === true ? { scope: client.scopes.join(' ') } : {}),
  })
}

async function requestToken(client: OAuthClient, params: Record<string, string>): Promise<TokenSet> {
  const body = new URLSearchParams({ client_id: client.clientId, ...params })
  if (client.clientSecret !== undefined) body.set('client_secret', client.clientSecret)

  const res = await fetch(client.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  const json = (await res.json()) as TokenResponse & { error?: string; error_description?: string }
  if (!res.ok) {
    throw new Error(`Token request failed: ${json.error_description ?? json.error ?? res.status}`)
  }

  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    idToken: json.id_token,
    expiresAt: Date.now() + json.expires_in * 1000,
  }
}

/**
 * Reads the claims without verifying the signature. This is safe only for
 * ID tokens received directly from the token endpoint over TLS (OpenID
 * Connect Core 3.1.3.7), which is the only way this app gets them.
 */
export function readIdTokenClaims(idToken: string): Record<string, unknown> {
  const [, payload] = idToken.split('.')
  if (!hasText(payload)) throw new Error('Malformed ID token')
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>
}
