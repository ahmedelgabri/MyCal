import type { Account, AccountError, CalendarEvent, EventsResult, Provider } from '../../shared/types'
import { readIdTokenClaims, refreshTokens, signIn } from '../oauth/oauth'
import { providers } from '../providers'
import type { TimeRange } from '../providers/types'
import type { AccountStore } from './store'

interface CachedAccessToken {
  token: string
  expiresAt: number
}

/** Refresh a little early so a token never expires mid-request. */
const EXPIRY_MARGIN_MS = 60_000

export function createAccountService(store: AccountStore) {
  const accessTokens = new Map<string, CachedAccessToken>()

  async function accessTokenFor(account: Account): Promise<string> {
    const cached = accessTokens.get(account.id)
    if (cached && cached.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return cached.token

    const client = providers[account.provider].oauthClient()
    const tokens = await refreshTokens(client, await store.getRefreshToken(account.id))
    // Microsoft rotates refresh tokens on every refresh; keep the newest one.
    if (tokens.refreshToken) await store.save(account, tokens.refreshToken)

    accessTokens.set(account.id, { token: tokens.accessToken, expiresAt: tokens.expiresAt })
    return tokens.accessToken
  }

  return {
    list: () => store.list(),

    async add(provider: Provider): Promise<Account> {
      const adapter = providers[provider]
      const tokens = await signIn(adapter.oauthClient())
      if (!tokens.idToken || !tokens.refreshToken) {
        throw new Error('The provider did not return an ID token and a refresh token')
      }

      const email = adapter.emailFromClaims(readIdTokenClaims(tokens.idToken))
      const account: Account = { id: `${provider}:${email}`, provider, email }
      await store.save(account, tokens.refreshToken)
      accessTokens.set(account.id, { token: tokens.accessToken, expiresAt: tokens.expiresAt })
      return account
    },

    async remove(id: string): Promise<void> {
      accessTokens.delete(id)
      await store.remove(id)
    },

    /** One failing account must not hide the others' events, so errors are returned per account. */
    async events(range: TimeRange): Promise<EventsResult> {
      const accounts = await store.list()
      const results = await Promise.allSettled(
        accounts.map(async (account) =>
          providers[account.provider].fetchEvents(await accessTokenFor(account), account.id, range),
        ),
      )

      const events: CalendarEvent[] = []
      const errors: AccountError[] = []
      results.forEach((result, i) => {
        if (result.status === 'fulfilled') events.push(...result.value)
        else errors.push({ accountId: accounts[i]!.id, message: String(result.reason?.message ?? result.reason) })
      })
      return { events, errors }
    },
  }
}
