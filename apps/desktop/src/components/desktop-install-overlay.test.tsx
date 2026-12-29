// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DesktopBootstrapEvent, DesktopBootstrapState } from '@/global'

import { DesktopInstallOverlay } from './desktop-install-overlay'

function bootstrapState(overrides: Partial<DesktopBootstrapState> = {}): DesktopBootstrapState {
  return {
    active: false,
    manifest: null,
    stages: {},
    error: null,
    log: [],
    startedAt: null,
    completedAt: null,
    setupChoice: null,
    unsupportedPlatform: null,
    bundled: false,
    ...overrides
  }
}

function installDesktopMock(state: DesktopBootstrapState) {
  const bootstrapListeners = new Set<(event: DesktopBootstrapEvent) => void>()

  const desktop = {
    getBootstrapState: vi.fn().mockResolvedValue(state),
    onBootstrapEvent: vi.fn((listener: (event: DesktopBootstrapEvent) => void) => {
      bootstrapListeners.add(listener)

      return () => bootstrapListeners.delete(listener)
    }),
    continueBootstrapLocal: vi.fn().mockResolvedValue({ ok: true }),
    resetBootstrap: vi.fn().mockResolvedValue({ ok: true }),
    probeConnectionConfig: vi.fn(),
    testConnectionConfig: vi.fn(),
    applyConnectionConfig: vi.fn(),
    oauthLoginConnectionConfig: vi.fn(),
    openExternal: vi.fn(),
    emitBootstrapEvent: (event: DesktopBootstrapEvent) => {
      for (const listener of bootstrapListeners) {
        listener(event)
      }
    }
  }

  Object.defineProperty(window, 'hermesDesktop', {
    configurable: true,
    value: desktop
  })

  return desktop
}

// Resolve the instant a node commits, via MutationObserver rather than
// waitFor's polling timer. findBy* only settles on a timer tick, by which
// point React has already drained its passive effects — that hides any bug
// living in the window between paint and effect.
function whenPresent(text: string): Promise<HTMLElement> {
  return new Promise(resolve => {
    const existing = screen.queryByText(text)

    if (existing) {
      resolve(existing)

      return
    }

    const observer = new MutationObserver(() => {
      const node = screen.queryByText(text)

      if (node) {
        observer.disconnect()
        resolve(node)
      }
    })

    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
  })
}

beforeEach(() => {
  vi.restoreAllMocks()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  Reflect.deleteProperty(window, 'hermesDesktop')
})

describe('DesktopInstallOverlay first-run setup', () => {
  it('offers SSH and a gateway URL immediately without contacting the account service', async () => {
    const { desktop, cloud } = lightSetup()
    expect(await screen.findByRole('button', { name: 'Connect via SSH' })).toBeTruthy()
    expect(screen.queryByText(/Nous|Other ways to use Hermes|Run Hermes on this computer/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Connect via Gateway URL' }))
    expect(screen.getByLabelText('Hermes gateway URL')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Connect' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /back/i }))
    expect(screen.getByRole('button', { name: 'Connect via SSH' })).toBeTruthy()
    expect(desktop.openExternal).not.toHaveBeenCalled()
    expect(desktop.continueBootstrapLocal).not.toHaveBeenCalled()
    for (const method of Object.values(cloud)) expect(method).not.toHaveBeenCalled()
  })

  function lightSetup() {
    const desktop = installDesktopMock(bootstrapState({
      setupChoice: { platform: 'linux', activeRoot: '/lab/unused', local: 'none', bundled: false }
    }))
    const cloud = { status: vi.fn(), login: vi.fn(), discover: vi.fn() }
    Object.assign(desktop, { remoteOnlyBackend: true, nousAccountEnabled: false, cloud })
    const { container } = render(<DesktopInstallOverlay />)

    return { cloud, container, desktop }
  }

  async function openLightSsh(setupSshKey?: Window['hermesDesktop']['setupSshKey']) {
    const mocks = lightSetup()
    if (setupSshKey) Object.assign(mocks.desktop, { setupSshKey })
    fireEvent.click(await screen.findByRole('button', { name: 'Connect via SSH' }))

    return mocks
  }

  it('preflights the SSH destination before applying it, without Portal or local bootstrap', async () => {
    const { desktop, cloud } = await openLightSsh()
    expect(screen.queryByRole('button', { name: 'Set up a key with a password' })).toBeNull()
    const connect = screen.getByRole('button', { name: 'Connect' })
    expect(connect.hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByLabelText('Host'), { target: { value: ' server.example ' } })
    fireEvent.change(screen.getByLabelText('User'), { target: { value: 'alice' } })
    fireEvent.change(screen.getByLabelText('Port'), { target: { value: '2222' } })
    fireEvent.change(screen.getByLabelText('Identity file'), { target: { value: '/keys/lab' } })
    fireEvent.change(screen.getByLabelText('Hermes path (optional)'), { target: { value: '/opt/bin/hermes' } })
    desktop.testConnectionConfig.mockResolvedValueOnce({ reachable: false, sshError: 'timeout' })
    fireEvent.click(connect)
    expect((await screen.findByRole('alert')).textContent).toMatch(/timed out/i)
    expect(desktop.applyConnectionConfig).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Host')).toHaveProperty('value', ' server.example ')

    desktop.testConnectionConfig.mockResolvedValueOnce({ reachable: true, remotePlatform: 'Linux/x64' })
    fireEvent.click(connect)
    await waitFor(() => expect(desktop.applyConnectionConfig).toHaveBeenCalledOnce())
    expect(desktop.applyConnectionConfig).toHaveBeenCalledWith({
      mode: 'ssh', sshHost: 'server.example', sshUser: 'alice', sshPort: 2222,
      sshKeyPath: '/keys/lab', sshRemoteHermesPath: '/opt/bin/hermes'
    })
    expect(desktop.testConnectionConfig).toHaveBeenLastCalledWith(desktop.applyConnectionConfig.mock.calls[0][0])
    expect(desktop.continueBootstrapLocal).not.toHaveBeenCalled()
    expect(cloud.login).not.toHaveBeenCalled()
  })

  const enrollButton = () => screen.getByRole('button', { name: 'Set up a key with a password' })

  it('uses only the SSH target for enrollment and verifies the new identity even after a successful test', async () => {
    const setup = Promise.withResolvers<{ status: 'ready'; keyPath: string }>()
    const setupSshKey = vi.fn().mockReturnValue(setup.promise)
    const { desktop, container } = await openLightSsh(setupSshKey)
    desktop.testConnectionConfig.mockResolvedValue({ reachable: true, remotePlatform: 'Linux/x64' })
    expect(enrollButton().hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByLabelText('Host'), { target: { value: ' lab ' } })
    fireEvent.change(screen.getByLabelText('User'), { target: { value: 'alex' } })
    fireEvent.change(screen.getByLabelText('Port'), { target: { value: '2222' } })
    fireEvent.change(screen.getByLabelText('Hermes path (optional)'), { target: { value: '/opt/hermes' } })
    fireEvent.click(screen.getByRole('button', { name: 'Test SSH' }))
    expect(await screen.findByText(/Reachable: lab/)).toBeTruthy()
    fireEvent.click(enrollButton())
    expect(setupSshKey).toHaveBeenCalledExactlyOnceWith({ sshHost: 'lab', sshUser: 'alex', sshPort: 2222 })
    expect(container.querySelector('input[type=password]')).toBeNull()
    expect(screen.getByLabelText('Host').matches(':disabled')).toBe(true)
    expect(desktop.applyConnectionConfig).not.toHaveBeenCalled()
    setup.resolve({ status: 'ready', keyPath: '/keys/dedicated' })
    await waitFor(() => expect(desktop.applyConnectionConfig).toHaveBeenCalledOnce())
    expect(desktop.testConnectionConfig).toHaveBeenCalledTimes(2)
    expect(desktop.testConnectionConfig).toHaveBeenLastCalledWith({
      mode: 'ssh', sshHost: 'lab', sshUser: 'alex', sshPort: 2222,
      sshKeyPath: '/keys/dedicated', sshRemoteHermesPath: '/opt/hermes'
    })
    expect(desktop.applyConnectionConfig).toHaveBeenCalledWith(desktop.testConnectionConfig.mock.calls[1][0])
  })

  it('leaves SSH setup editable after cancellation or failure and never applies an unverified key', async () => {
    const setupSshKey = vi.fn()
      .mockResolvedValueOnce({ status: 'cancelled' })
      .mockResolvedValueOnce({ status: 'failed', message: 'Key check failed', keyPath: '/keys/recover' })
    const { desktop } = await openLightSsh(setupSshKey)
    fireEvent.change(screen.getByLabelText('Host'), { target: { value: 'lab' } })
    fireEvent.click(enrollButton())
    await waitFor(() => expect(screen.getByLabelText('Host').matches(':disabled')).toBe(false))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText('Identity file')).toHaveProperty('value', '')
    fireEvent.click(enrollButton())
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Key check failed')
    expect(screen.getByLabelText('Identity file')).toHaveProperty('value', '/keys/recover')
    expect(desktop.testConnectionConfig).not.toHaveBeenCalled()
    expect(desktop.applyConnectionConfig).not.toHaveBeenCalled()
  })

  it('reuses the enrolled key when correcting a failed Hermes probe without prompting for the password again', async () => {
    const setupSshKey = vi.fn().mockResolvedValue({ status: 'ready', keyPath: '/keys/dedicated' })
    const { desktop } = await openLightSsh(setupSshKey)
    desktop.testConnectionConfig
      .mockResolvedValueOnce({ reachable: false, sshError: 'hermes-not-found' })
      .mockResolvedValueOnce({ reachable: true, remotePlatform: 'Linux/x64' })
    fireEvent.change(screen.getByLabelText('Host'), { target: { value: 'lab' } })
    fireEvent.click(enrollButton())
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByLabelText('Identity file')).toHaveProperty('value', '/keys/dedicated')
    expect(desktop.applyConnectionConfig).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Hermes path (optional)'), { target: { value: '/opt/hermes' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(desktop.applyConnectionConfig).toHaveBeenCalledOnce())
    expect(setupSshKey).toHaveBeenCalledOnce()
    expect(desktop.applyConnectionConfig).toHaveBeenCalledWith(expect.objectContaining({
      sshHost: 'lab', sshRemoteHermesPath: '/opt/hermes', sshKeyPath: '/keys/dedicated'
    }))
  })

  it('tests an alias without saving, clears stale results on edit and keeps SSH errors recoverable', async () => {
    const { desktop } = await openLightSsh()
    desktop.testConnectionConfig.mockResolvedValue({ reachable: true, remotePlatform: 'Linux/x64' })
    fireEvent.change(screen.getByLabelText('Host'), { target: { value: 'lab' } })
    fireEvent.click(screen.getByRole('button', { name: 'Test SSH' }))
    expect(await screen.findByText(/Reachable: lab/)).toBeTruthy()
    expect(desktop.applyConnectionConfig).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Host'), { target: { value: 'office' } })
    expect(screen.queryByText(/Reachable: lab/)).toBeNull()
    desktop.applyConnectionConfig.mockRejectedValueOnce(new Error('Server offline'))
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Server offline')
    expect(desktop.testConnectionConfig).toHaveBeenCalledTimes(2)
    expect(desktop.applyConnectionConfig).toHaveBeenCalledWith(expect.objectContaining({ sshHost: 'office', sshPort: null }))
    fireEvent.click(screen.getByRole('button', { name: /back/i }))
    expect(screen.getByRole('button', { name: 'Connect via SSH' })).toBeTruthy()
  })

  it('shows the remote/local choice without installer progress', async () => {
    installDesktopMock(
      bootstrapState({
        setupChoice: {
          platform: 'win32',
          activeRoot: 'C:\\Users\\me\\AppData\\Local\\hermes\\hermes-agent',
          local: 'none',
          bundled: false
        }
      })
    )

    render(<DesktopInstallOverlay />)

    expect(await screen.findByText('Set up Hermes Desktop')).toBeTruthy()
    expect(screen.getByText('Connect to existing Hermes')).toBeTruthy()
    expect(screen.getByText('Install Hermes locally')).toBeTruthy()
    expect(screen.getByText(/Will install to/i)).toBeTruthy()
    expect(screen.queryByText(/steps complete/i)).toBeNull()
    expect(screen.queryByText(/Fetching installer manifest/i)).toBeNull()
  })

  it('continues local bootstrap only when Install Hermes locally is selected', async () => {
    const desktop = installDesktopMock(
      bootstrapState({
        setupChoice: {
          platform: 'win32',
          activeRoot: 'C:\\Users\\me\\AppData\\Local\\hermes\\hermes-agent',
          local: 'none',
          bundled: false
        }
      })
    )

    render(<DesktopInstallOverlay />)

    fireEvent.click(await screen.findByText('Install Hermes locally'))

    expect(desktop.continueBootstrapLocal).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Set up Hermes Desktop')).toBeTruthy()

    act(() => {
      desktop.emitBootstrapEvent({ type: 'manifest', protocolVersion: 1, stages: [] })
    })

    await waitFor(() => expect(screen.queryByText('Set up Hermes Desktop')).toBeNull())
    expect(screen.getByText(/Fetching installer manifest/i)).toBeTruthy()
  })

  it('surfaces a recoverable error when the local-bootstrap bridge is unavailable', async () => {
    const desktop = installDesktopMock(
      bootstrapState({
        setupChoice: {
          platform: 'win32',
          activeRoot: 'C:\\Users\\me\\AppData\\Local\\hermes\\hermes-agent',
          local: 'none',
          bundled: false
        }
      })
    )

    desktop.continueBootstrapLocal = undefined as never
    render(<DesktopInstallOverlay />)

    const install = (await screen.findByText('Install Hermes locally')).closest('button') as HTMLButtonElement
    fireEvent.click(install)

    expect(
      await screen.findByText('Local installation could not start. Restart Hermes Desktop and try again.')
    ).toBeTruthy()
    expect(install.disabled).toBe(false)
  })

  it('keeps the local-start error when the first snapshot commits under the click', async () => {
    const desktop = installDesktopMock(
      bootstrapState({
        setupChoice: {
          platform: 'win32',
          activeRoot: 'C:\\Users\\me\\AppData\\Local\\hermes\\hermes-agent',
          local: 'none',
          bundled: false
        }
      })
    )

    desktop.continueBootstrapLocal = undefined as never
    render(<DesktopInstallOverlay />)

    // Click the instant the choice paints, before React drains the passive
    // effect that reacts to the first snapshot. A loaded runner hits this
    // window by accident; observing the DOM directly hits it every time.
    const install = (await whenPresent('Install Hermes locally')).closest('button') as HTMLButtonElement
    fireEvent.click(install)

    await act(async () => {
      await Promise.resolve()
    })

    expect(screen.queryByText('Local installation could not start. Restart Hermes Desktop and try again.')).toBeTruthy()
  })

  it('clears a stale local-start error when a repair presents a different root', async () => {
    const desktop = installDesktopMock(
      bootstrapState({
        setupChoice: {
          platform: 'win32',
          activeRoot: 'C:\\Users\\me\\AppData\\Local\\hermes\\hermes-agent',
          local: 'none',
          bundled: false
        }
      })
    )

    desktop.continueBootstrapLocal = undefined as never
    render(<DesktopInstallOverlay />)

    fireEvent.click((await screen.findByText('Install Hermes locally')).closest('button') as HTMLButtonElement)
    expect(
      await screen.findByText('Local installation could not start. Restart Hermes Desktop and try again.')
    ).toBeTruthy()

    act(() => {
      desktop.emitBootstrapEvent({
        type: 'setup-choice',
        active: false,
        platform: 'win32',
        activeRoot: 'C:\\Users\\me\\AppData\\Local\\hermes\\hermes-agent-repaired'
      })
    })

    expect(screen.queryByText('Local installation could not start. Restart Hermes Desktop and try again.')).toBeNull()
  })

  it('returns from the remote connection form to the first-run choice', async () => {
    installDesktopMock(
      bootstrapState({
        setupChoice: { platform: 'linux', activeRoot: '/home/me/.hermes/hermes-agent', local: 'none', bundled: false }
      })
    )

    render(<DesktopInstallOverlay />)

    fireEvent.click(await screen.findByText('Connect to existing Hermes'))

    fireEvent.click(await screen.findByRole('button', { name: 'Back' }))

    expect(await screen.findByText('Set up Hermes Desktop')).toBeTruthy()
    expect(screen.getByText('Install Hermes locally')).toBeTruthy()
  })

  it('requires a successful token connection test before applying remote config', async () => {
    const desktop = installDesktopMock(
      bootstrapState({
        setupChoice: { platform: 'linux', activeRoot: '/home/me/.hermes/hermes-agent', local: 'none', bundled: false }
      })
    )

    desktop.probeConnectionConfig.mockResolvedValue({
      authMode: 'token',
      baseUrl: 'https://gateway.example.com/hermes',
      error: null,
      providers: [],
      reachable: true,
      version: '0.17.0'
    })
    desktop.testConnectionConfig.mockResolvedValue({
      baseUrl: 'https://gateway.example.com/hermes',
      ok: true,
      version: '0.17.0'
    })
    desktop.applyConnectionConfig.mockImplementation(async () => {
      desktop.emitBootstrapEvent({ type: 'dismissed' })

      return { mode: 'remote' }
    })

    render(<DesktopInstallOverlay />)

    fireEvent.click(await screen.findByText('Connect to existing Hermes'))
    fireEvent.change(await screen.findByPlaceholderText('https://gateway.example.com/hermes'), {
      target: { value: 'https://gateway.example.com/hermes' }
    })

    const apply = screen.getByText('Apply and reconnect').closest('button') as HTMLButtonElement
    expect(apply.disabled).toBe(true)

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 550))
    })

    fireEvent.change(await screen.findByPlaceholderText('Paste session token'), {
      target: { value: 'session-secret' }
    })
    fireEvent.click(screen.getByText('Test connection'))

    await waitFor(() => {
      expect(desktop.testConnectionConfig).toHaveBeenCalledWith({
        mode: 'remote',
        remoteAuthMode: 'token',
        remoteToken: 'session-secret',
        remoteUrl: 'https://gateway.example.com/hermes'
      })
    })

    await screen.findByText('Connected to https://gateway.example.com/hermes (0.17.0).')
    expect(apply.disabled).toBe(false)

    fireEvent.click(screen.getByText('Apply and reconnect'))

    await waitFor(() => {
      expect(desktop.applyConnectionConfig).toHaveBeenCalledWith({
        mode: 'remote',
        remoteAuthMode: 'token',
        remoteToken: 'session-secret',
        remoteUrl: 'https://gateway.example.com/hermes'
      })
    })
    await waitFor(() => expect(screen.queryByText('Gateway URL')).toBeNull())
  })

  it('restores remote apply controls when applying the tested connection fails', async () => {
    const desktop = installDesktopMock(
      bootstrapState({
        setupChoice: { platform: 'linux', activeRoot: '/home/me/.hermes/hermes-agent', local: 'none', bundled: false }
      })
    )

    desktop.probeConnectionConfig.mockResolvedValue({
      authMode: 'token',
      baseUrl: 'https://gateway.example.com/hermes',
      error: null,
      providers: [],
      reachable: true,
      version: '0.17.0'
    })
    desktop.testConnectionConfig.mockResolvedValue({
      baseUrl: 'https://gateway.example.com/hermes',
      ok: true,
      version: '0.17.0'
    })
    desktop.applyConnectionConfig.mockRejectedValue(new Error('remote apply failed'))

    render(<DesktopInstallOverlay />)

    fireEvent.click(await screen.findByText('Connect to existing Hermes'))
    fireEvent.change(await screen.findByPlaceholderText('https://gateway.example.com/hermes'), {
      target: { value: 'https://gateway.example.com/hermes' }
    })

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 550))
    })

    fireEvent.change(await screen.findByPlaceholderText('Paste session token'), {
      target: { value: 'session-secret' }
    })
    fireEvent.click(screen.getByText('Test connection'))
    await screen.findByText('Connected to https://gateway.example.com/hermes (0.17.0).')

    const apply = screen.getByText('Apply and reconnect').closest('button') as HTMLButtonElement
    fireEvent.click(apply)

    expect(await screen.findByText('remote apply failed')).toBeTruthy()
    expect(apply.disabled).toBe(false)
  })

  it('signs in, tests, and applies a password-style remote gateway', async () => {
    const desktop = installDesktopMock(
      bootstrapState({
        setupChoice: { platform: 'linux', activeRoot: '/home/me/.hermes/hermes-agent', local: 'none', bundled: false }
      })
    )

    desktop.probeConnectionConfig.mockResolvedValue({
      authMode: 'oauth',
      baseUrl: 'https://gateway.example.com/hermes',
      error: null,
      providers: [{ displayName: 'Username & Password', name: 'password', supportsPassword: true }],
      reachable: true,
      version: '0.17.0'
    })
    desktop.oauthLoginConnectionConfig.mockResolvedValue({
      baseUrl: 'https://gateway.example.com/hermes',
      connected: true,
      ok: true
    })
    desktop.testConnectionConfig.mockResolvedValue({
      baseUrl: 'https://gateway.example.com/hermes',
      ok: true,
      version: null
    })
    desktop.applyConnectionConfig.mockResolvedValue({ mode: 'remote' })

    render(<DesktopInstallOverlay />)

    fireEvent.click(await screen.findByText('Connect to existing Hermes'))
    fireEvent.change(await screen.findByPlaceholderText('https://gateway.example.com/hermes'), {
      target: { value: 'https://gateway.example.com/hermes' }
    })

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 550))
    })

    expect(screen.queryByText('Sign in with Username & Password')).toBeNull()
    fireEvent.click(await screen.findByText('Sign in'))

    await waitFor(() => {
      expect(desktop.oauthLoginConnectionConfig).toHaveBeenCalledWith('https://gateway.example.com/hermes')
    })

    fireEvent.click(screen.getByText('Test connection'))

    await waitFor(() => {
      expect(desktop.testConnectionConfig).toHaveBeenCalledWith({
        mode: 'remote',
        remoteAuthMode: 'oauth',
        remoteToken: undefined,
        remoteUrl: 'https://gateway.example.com/hermes'
      })
    })

    await screen.findByText('Connected to https://gateway.example.com/hermes.')
    const apply = screen.getByText('Apply and reconnect').closest('button') as HTMLButtonElement
    expect(apply.disabled).toBe(false)
    fireEvent.click(apply)

    await waitFor(() => {
      expect(desktop.applyConnectionConfig).toHaveBeenCalledWith({
        mode: 'remote',
        remoteAuthMode: 'oauth',
        remoteToken: undefined,
        remoteUrl: 'https://gateway.example.com/hermes'
      })
    })
  })

  it('does not authorize a new URL with an old login result or save before Apply', async () => {
    const desktop = installDesktopMock(
      bootstrapState({
        setupChoice: { platform: 'linux', activeRoot: '/tmp/hermes', local: 'none', bundled: false }
      })
    )

    const saveConnectionConfig = vi.fn()
    Object.assign(desktop, { saveConnectionConfig })
    desktop.probeConnectionConfig.mockResolvedValue({
      authMode: 'oauth',
      baseUrl: 'https://a.example',
      reachable: true,
      providers: [],
      error: null,
      version: null
    })
    let finishLogin!: (value: { connected: boolean }) => void
    desktop.oauthLoginConnectionConfig.mockReturnValueOnce(
      new Promise<{ connected: boolean }>(resolve => {
        finishLogin = resolve
      })
    )
    render(<DesktopInstallOverlay />)
    fireEvent.click(await screen.findByText('Connect to existing Hermes'))
    const url = screen.getByPlaceholderText('https://gateway.example.com/hermes')
    fireEvent.change(url, { target: { value: 'https://a.example' } })
    fireEvent.click(await screen.findByRole('button', { name: /Sign in with/ }))
    await waitFor(() => expect(desktop.oauthLoginConnectionConfig).toHaveBeenCalledWith('https://a.example'))
    fireEvent.change(url, { target: { value: 'https://b.example' } })
    await waitFor(() => expect(desktop.probeConnectionConfig).toHaveBeenCalledWith('https://b.example'))
    await act(async () => finishLogin({ connected: true }))
    fireEvent.click(screen.getByText('Test connection'))
    expect(desktop.testConnectionConfig).not.toHaveBeenCalled()
    expect(saveConnectionConfig).not.toHaveBeenCalled()
    expect(desktop.applyConnectionConfig).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Back'))
    fireEvent.click(await screen.findByText('Install Hermes locally'))
    expect(desktop.continueBootstrapLocal).toHaveBeenCalledTimes(1)
    expect(saveConnectionConfig).not.toHaveBeenCalled()
  })

  it('offers remote connection from the unsupported packaged install screen', async () => {
    const desktop = installDesktopMock(
      bootstrapState({
        unsupportedPlatform: {
          platform: 'darwin',
          activeRoot: '/Users/me/.hermes/hermes-agent',
          installCommand: 'curl -fsSL https://example.invalid/install.sh | sh',
          docsUrl: 'https://example.invalid/docs'
        }
      })
    )

    render(<DesktopInstallOverlay />)

    expect(await screen.findByText('Hermes needs a one-time install')).toBeTruthy()

    fireEvent.click(screen.getByText('Connect existing'))

    desktop.probeConnectionConfig.mockResolvedValue({
      authMode: 'token',
      baseUrl: 'https://gateway.example.com/hermes',
      error: null,
      providers: [],
      reachable: true,
      version: '0.17.0'
    })
    desktop.testConnectionConfig.mockResolvedValue({
      baseUrl: 'https://gateway.example.com/hermes',
      ok: true,
      version: '0.17.0'
    })
    desktop.applyConnectionConfig.mockImplementation(async () => {
      desktop.emitBootstrapEvent({ type: 'dismissed' })

      return { mode: 'remote' }
    })

    fireEvent.change(screen.getByPlaceholderText('https://gateway.example.com/hermes'), {
      target: { value: 'https://gateway.example.com/hermes' }
    })

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 550))
    })

    fireEvent.change(await screen.findByPlaceholderText('Paste session token'), {
      target: { value: 'session-secret' }
    })
    fireEvent.click(screen.getByText('Test connection'))
    await screen.findByText('Connected to https://gateway.example.com/hermes (0.17.0).')
    fireEvent.click(screen.getByText('Apply and reconnect'))

    await waitFor(() => expect(screen.queryByText('Gateway URL')).toBeNull())
    expect(screen.queryByText('Hermes needs a one-time install')).toBeNull()
  })

  it('dismisses a cancelled/failed install via the footer Close button, without reloading or resetting bootstrap', async () => {
    const desktop = installDesktopMock(bootstrapState({ error: 'cancelled by user' }))

    render(<DesktopInstallOverlay />)

    expect(await screen.findByText('Installation failed')).toBeTruthy()

    fireEvent.click(screen.getByText('Close'))

    await waitFor(() => expect(screen.queryByText('Installation failed')).toBeNull())
    expect(desktop.resetBootstrap).not.toHaveBeenCalled()
  })

  it('dismisses a failed install on Escape', async () => {
    installDesktopMock(bootstrapState({ error: 'cancelled by user' }))

    render(<DesktopInstallOverlay />)

    expect(await screen.findByText('Installation failed')).toBeTruthy()

    // The Escape listener is bound in a passive effect that can flush after the failed state is
    // already painted; a key landing in that gap is (correctly) ignored, so press until it is heard.
    await waitFor(() => {
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByText('Installation failed')).toBeNull()
    })
  })
})

it.each([
  ['installed', false, 'Use Hermes on this computer', /already installed here/i, false],
  ['bundled', true, 'Use Hermes on this computer', /included with this app/i, false],
  [undefined, false, 'Install Hermes locally', /Will install to/i, true]
] as const)(
  'local presentation for %s (including old backends)',
  async (
    local: 'installed' | 'bundled' | undefined,
    bundled: boolean,
    title: string,
    description: RegExp,
    footer: boolean
  ): Promise<void> => {
    const state: DesktopBootstrapState = bootstrapState({
      setupChoice: { platform: 'win32', activeRoot: 'C:\\Hermes', local: local ?? 'none', bundled }
    })

    if (local === undefined && state.setupChoice) {
      Reflect.deleteProperty(state.setupChoice, 'local')
    }

    installDesktopMock(state)
    render(<DesktopInstallOverlay />)
    expect(await screen.findByText(title)).toBeTruthy()
    expect(screen.getByText(description)).toBeTruthy()
    expect(screen.queryByText(/Will install to/i) !== null).toBe(footer)

    if (!footer) {
      expect(screen.queryByText('Install Hermes locally')).toBeNull()
    }
  }
)
