import { hasText } from '../../shared/text'
import { ApiError } from '../providers/types'
import { startLoopbackReceiver } from './loopback'
import { createPkce, randomState } from './pkce'

export interface OAuthClient {
  authorizeUrl: string
  tokenUrl: string
  clientId: string
  /** Google requires the secret even for desktop clients; it is not confidential there. */
  clientSecret?: string
  scopes: string[]
  extraAuthorizeParams?: Record<string, string>
}

export interface TokenSet {
  accessToken: string
  refreshToken?: string
  idToken?: string
  expiresAt: number
  /** What the user allowed, as the provider lists it: scopes with spaces between. */
  scope?: string
}

interface TokenResponse {
  access_token: string
  refresh_token?: string
  id_token?: string
  expires_in: number
  scope?: string
}

/**
 * The provider no longer accepts a refresh token: the user took MyCal's access away, changed the
 * password, or the sign-in ran out. Only a new sign-in helps.
 */
export class SignInExpiredError extends Error {}

/**
 * `openBrowser` shows the provider's sign-in page; the provider then redirects to a local receiver.
 * `loginHint` is the address the sign-in page starts with, for signing in to a known account again.
 */
export async function signIn(
  client: OAuthClient,
  openBrowser: (url: string) => Promise<void>,
  loginHint?: string,
): Promise<TokenSet> {
  const pkce = createPkce()
  const state = randomState()
  const receiver = await startLoopbackReceiver(state)
  const redirectUri = `http://127.0.0.1:${receiver.port}/`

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
      ...(loginHint === undefined ? {} : { login_hint: loginHint }),
    }).toString()

    await openBrowser(url.toString())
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
  })
}

/** The value of a JSON text, or null when it is none, such as an error page from a proxy. */
function readJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function requestToken(client: OAuthClient, params: Record<string, string>): Promise<TokenSet> {
  const body = new URLSearchParams({ client_id: client.clientId, ...params })
  if (client.clientSecret !== undefined) body.set('client_secret', client.clientSecret)

  const res = await fetch(client.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  const text = await res.text()
  const json = readJson(text) as (TokenResponse & { error?: string; error_description?: string }) | null
  if (!res.ok) {
    const message = `Token request failed: ${json?.error_description ?? json?.error ?? res.status}`
    // With its status, so a write that waits for a token can tell a passing failure from a refusal.
    throw json?.error === 'invalid_grant' ? new SignInExpiredError(message) : new ApiError(res.status, message)
  }
  if (!json) throw new Error('Token request failed: the answer was not JSON')

  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    idToken: json.id_token,
    expiresAt: Date.now() + json.expires_in * 1000,
    ...(json.scope === undefined ? {} : { scope: json.scope }),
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
