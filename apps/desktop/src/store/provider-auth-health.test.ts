// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { notifyModelSwitchError } from '@/lib/model-switch-error'

import {
  $providerAuthHealth,
  handleProviderAuthChanged,
  hydrateProviderAuthHealth,
  refreshProviderAuth,
  resetProviderAuthHealthForTests
} from './provider-auth-health'

const { native, notify, request } = vi.hoisted(() => ({ native: vi.fn(), notify: vi.fn(), request: vi.fn() }))

vi.mock('@/store/gateway', () => ({ activeGateway: () => ({ request }), gatewayRouteState: vi.fn() }))
vi.mock('@/store/notifications', () => ({ dismissNotification: vi.fn(), notify, notifyError: vi.fn() }))
vi.mock('@/store/native-notifications', () => ({ dispatchNativeNotification: native }))
vi.mock('@/store/onboarding', () => ({ startManualProviderOAuth: vi.fn() }))
vi.mock('@/i18n', () => ({ translateNow: (key: string) => key }))

const stale = { checked_at: 1, cli_command: '', provider: 'nous', provider_label: 'Nous Portal', status: 'stale' }

beforeEach(() => {
  vi.stubGlobal('hermesDesktop', { nousAccountEnabled: false })
})

afterEach(() => {
  resetProviderAuthHealthForTests()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('ignores account events and refresh requests but projects other stale providers on reconnect', async () => {
  handleProviderAuthChanged(stale)
  await refreshProviderAuth('nous')
  expect(request).not.toHaveBeenCalled()
  expect(notify).not.toHaveBeenCalled()
  expect($providerAuthHealth.get().entries).toEqual({})

  request.mockResolvedValueOnce({
    providers: [stale, { ...stale, provider: 'anthropic', provider_label: 'Anthropic' }]
  })
  await hydrateProviderAuthHealth()
  expect(native).not.toHaveBeenCalled()
  expect(notify).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: 'provider-auth:primary:default:anthropic' })
  )
  expect(Object.values($providerAuthHealth.get().entries).map(entry => entry.provider)).toEqual(['anthropic'])
})

it('reports a failed switch without offering an unavailable login and keeps third-party recovery', () => {
  const refused = (field: string) => ({ data: { reason: 'provider_reauth_required', field, detail: 'Expired' } })
  notifyModelSwitchError(refused('nous'), 'Could not switch models')
  expect(notify).toHaveBeenCalledExactlyOnceWith({ kind: 'error', message: 'Could not switch models' })
  notifyModelSwitchError(refused('anthropic'), 'Could not switch models')
  expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ action: expect.any(Object), message: 'Expired' }))
})
