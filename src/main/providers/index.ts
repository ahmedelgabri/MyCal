import type { Effect } from 'effect'

import type { GoogleClient, Provider } from '../../shared/types'
import type { KeychainFailed, StoreFailed } from '../errors'
import { createGoogle, GOOGLE_ENDPOINTS, type GoogleEndpoints } from './google'
import type { ProviderAdapter } from './types'

export type Providers = Record<Provider, ProviderAdapter>

export function createProviders(
  googleClient: () => Effect.Effect<GoogleClient | null, StoreFailed | KeychainFailed>,
  google: GoogleEndpoints = GOOGLE_ENDPOINTS,
): Providers {
  return { google: createGoogle(google, googleClient) }
}
