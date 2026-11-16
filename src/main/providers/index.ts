import type { Provider } from '../../shared/types'
import { google } from './google'
import { microsoft } from './microsoft'
import type { ProviderAdapter } from './types'

export const providers: Record<Provider, ProviderAdapter> = { google, microsoft }
