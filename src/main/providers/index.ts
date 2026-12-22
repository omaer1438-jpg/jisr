import type { Provider } from '../../shared/types'
import type { ProviderImpl } from './types'

/** المكتبة تتحمّل أول ما يحتاجها حساب بمفتاح، مو مع فتح جسر. */
export const providerOf = async (provider: Provider): Promise<ProviderImpl> =>
  provider === 'anthropic' ? (await import('./anthropic')).anthropic : provider === 'google' ? (await import('./google')).google : provider === 'meta' ? (await import('./meta')).meta : (await import('./openai')).openai
