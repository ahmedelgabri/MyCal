import { createHash, randomBytes } from 'node:crypto'

import { Effect, Option } from 'effect'

import {
  ApiError,
  BadAnswer,
  SignInExpiredError,
  SignInFailed,
  type DesktopFailed,
  type Offline,
} from '../../shared/errors'
import { hasText } from '../../shared/types'
import { fetchAnswer, textOf } from '../providers/types'
import { loopbackReceiver } from './loopback'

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

/** What a request for tokens can fail with. */
export type TokenError = ApiError | SignInExpiredError | Offline | BadAnswer

/**
 * `openBrowser` shows the provider's sign-in page; the provider then redirects to a local receiver.
 * `loginHint` is the address the sign-in page starts with, for signing in to a known account again.
 */
export const signIn = (
  client: OAuthClient,
  openBrowser: (url: string) => Effect.Effect<void, DesktopFailed>,
  loginHint?: string,
): Effect.Effect<TokenSet, TokenError | SignInFailed> =>
  Effect.scoped(
    Effect.gen(function* () {
      const pkce = createPkce()
      const state = randomState()
      const receiver = yield* loopbackReceiver(state)
      const redirectUri = `http://127.0.0.1:${receiver.port}/`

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

      yield* openBrowser(url.toString()).pipe(Effect.mapError((error) => new SignInFailed({ message: error.message })))
      const code = yield* receiver.code

      return yield* requestToken(client, {
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        code_verifier: pkce.verifier,
      })
    }),
  )

export const refreshTokens = (client: OAuthClient, refreshToken: string): Effect.Effect<TokenSet, TokenError> =>
  requestToken(client, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  })

const parseJson = Option.liftThrowable((text: string): unknown => JSON.parse(text))

/** The value of a JSON text, or null when it is none, such as an error page from a proxy. */
const readJson = (text: string): unknown => Option.getOrNull(parseJson(text))

const requestToken = (client: OAuthClient, params: Record<string, string>): Effect.Effect<TokenSet, TokenError> =>
  Effect.gen(function* () {
    const body = new URLSearchParams({ client_id: client.clientId, ...params })
    if (client.clientSecret !== undefined) body.set('client_secret', client.clientSecret)

    const res = yield* fetchAnswer(client.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    })
    const json = readJson(yield* textOf(res)) as (TokenResponse & { error?: string; error_description?: string }) | null
    if (!res.ok) {
      const message = `Token request failed: ${json?.error_description ?? json?.error ?? res.status}`
      // With its status, so a write that waits for a token can tell a passing failure from a refusal.
      return yield* json?.error === 'invalid_grant'
        ? new SignInExpiredError({ message })
        : new ApiError({ status: res.status, message })
    }
    if (!json) return yield* new BadAnswer({ message: 'Token request failed: the answer was not JSON' })

    return {
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      idToken: json.id_token,
      expiresAt: Date.now() + json.expires_in * 1000,
      ...(json.scope === undefined ? {} : { scope: json.scope }),
    }
  })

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

interface Pkce {
  verifier: string
  challenge: string
}

function createPkce(): Pkce {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

function randomState(): string {
  return randomBytes(16).toString('base64url')
}
