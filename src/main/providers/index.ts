import type { GoogleClient, Provider } from '../../shared/types'
import { createGoogle, GOOGLE_ENDPOINTS, type GoogleEndpoints } from './google'
import type { ProviderAdapter } from './types'

export type Providers = Record<Provider, ProviderAdapter>

export function createProviders(
  googleClient: () => Promise<GoogleClient | null>,
  google: GoogleEndpoints = GOOGLE_ENDPOINTS,
): Providers {
  return { google: createGoogle(google, googleClient) }
}
