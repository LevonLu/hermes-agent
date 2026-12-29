// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'

import { listOAuthProviders } from '@/api/config'
import { getGlobalModelOptions } from '@/api/models'
import { ackFreeTierNotice, provisionFreeTier, refreshFreeTierStatus } from '@/store/free-tier'
import { runFreeTierChallenge } from '@/store/free-tier-challenge'
import { $freeTierSignIn, openFreeTierSignIn } from '@/store/free-tier-sign-in'

import { isDesktopSlashSuggestion } from './desktop-slash-commands'
import { errorCardActions } from './error-surface'
import { requestModelOptions } from './model-options'
import { interpretRuntimeReadiness } from './runtime-readiness'

afterEach(() => vi.unstubAllGlobals())

it('keeps self-hosted and third-party models visible on every catalog route', async () => {
  const local = { slug: 'custom:local', name: 'Local', models: ['nousresearch/hermes'] }
  const catalog = {
    provider: 'nous',
    model: 'nous/welcome',
    providers: [local, { slug: 'nous', name: 'Nous Portal' }, { slug: 'trial', free_tier_row: true }]
  }
  const api = vi.fn().mockResolvedValue(catalog)
  vi.stubGlobal('hermesDesktop', { api, nousAccountEnabled: false })
  const request = vi.fn().mockResolvedValue(catalog)
  for (const answer of [await getGlobalModelOptions(), await requestModelOptions({ request })]) {
    expect(answer.providers).toEqual([local])
    expect(answer.provider).toBeUndefined()
    expect(answer.model).toBeUndefined()
  }
  api.mockResolvedValueOnce({ providers: [{ id: 'nous' }, { id: 'openai-codex' }] })
  expect((await listOAuthProviders()).providers).toEqual([{ id: 'openai-codex' }])
  vi.stubGlobal('hermesDesktop', { api })
  expect(await getGlobalModelOptions()).toBe(catalog)
})

it('never starts an account challenge or offers billing when a gateway reports a Nous route', async () => {
  const request = vi.fn()
  vi.stubGlobal('hermesDesktop', { nousAccountEnabled: false })
  expect(await refreshFreeTierStatus(request)).toBeNull()
  expect(await provisionFreeTier(request)).toBeNull()
  expect(await ackFreeTierNotice(request)).toBe(false)
  expect(runFreeTierChallenge({ type: 'browser', url: 'https://example.org' }, request)).toBeNull()
  expect(request).not.toHaveBeenCalled()
  openFreeTierSignIn()
  expect($freeTierSignIn.get().status).toBe('closed')
  expect(isDesktopSlashSuggestion('/billing')).toBe(false)
  expect(errorCardActions({ code: 'billing', layer: 'billing', provider: 'nous', retryable: false }).primary).toBe('switch_provider')
  const signals = { runtimeError: null, setup: null, setupError: null }
  expect(interpretRuntimeReadiness({ ...signals, runtime: { ok: true, provider: 'nous' } }).ready).toBe(false)
  expect(interpretRuntimeReadiness({ ...signals, runtime: { ok: true, provider: 'ollama' } }).ready).toBe(true)
})
