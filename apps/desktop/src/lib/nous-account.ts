import type { ModelOptionsResult } from '@hermes/shared'

/** Native preload owns the product identity. Older clients and the Webapp keep their own account flows. */
export function nousAccountEnabled(): boolean {
  return typeof window === 'undefined' || window.hermesDesktop?.nousAccountEnabled !== false
}

export function isNousProvider(id: string | null | undefined): boolean {
  return /^(?:nous|nous[-_ ]portal)$/i.test(id?.trim() ?? '')
}

export function providerAvailable(id: string | null | undefined): boolean {
  return nousAccountEnabled() || !isNousProvider(id)
}

/** Apply the same policy to the REST catalog, the live gateway and per-bot catalogs. */
export function availableModelOptions(result: ModelOptionsResult): ModelOptionsResult {
  if (nousAccountEnabled()) {
    return result
  }

  return {
    ...result,
    providers: result.providers.filter(row => !isNousProvider(row.slug) && !row.free_tier_row),
    ...(isNousProvider(result.provider) ? { model: undefined, provider: undefined } : {}),
    ...(isNousProvider(result.serving_fallback?.provider) ? { serving_fallback: null } : {})
  }
}
