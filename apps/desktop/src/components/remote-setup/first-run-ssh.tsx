import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { DesktopConnectionConfigInput } from '@/global'
import { useI18n } from '@/i18n'
import { isMainWindow, reloadWithoutLaunchRoute } from '@/store/windows'

import { lightSetupCopy } from './light-setup-copy'
import { testSshConnection } from './test-ssh-connection'

interface FirstRunSshSetupProps {
  onBack: () => void
}

type SshAction = 'test' | 'connect' | 'enroll'

function sshPayload(form: HTMLFormElement) {
  const fields = new FormData(form)
  const value = (name: string) => String(fields.get(name) ?? '').trim()

  return {
    mode: 'ssh',
    sshHost: value('host'),
    sshUser: value('user'),
    sshPort: value('port') ? Number(value('port')) : null,
    sshKeyPath: value('key'),
    sshRemoteHermesPath: value('hermes')
  } satisfies DesktopConnectionConfigInput
}

export function FirstRunSshSetup({ onBack }: FirstRunSshSetupProps) {
  const { locale, t } = useI18n()
  const copy = lightSetupCopy(locale)
  const setupKey = window.hermesDesktop?.remoteOnlyBackend ? window.hermesDesktop.setupSshKey : undefined
  const g = t.settings.gateway
  const [host, setHost] = useState('')
  const [keyPath, setKeyPath] = useState('')
  const [pending, setPending] = useState<SshAction | null>(null)
  const [verified, setVerified] = useState('')
  const [error, setError] = useState('')

  const run = async (form: HTMLFormElement, action: SshAction) => {
    if (pending || !host.trim() || !form.reportValidity()) return

    const payload = sshPayload(form)
    setPending(action)
    setError('')
    try {
      if (action === 'enroll') {
        if (!setupKey) return
        setVerified('')
        const { sshHost, sshUser, sshPort } = payload
        const result = await setupKey({ sshHost, sshUser, sshPort })
        if (!form.isConnected || result.status === 'cancelled') return

        // Keep the generated identity available if the remote Hermes path needs correcting.
        if (result.keyPath) setKeyPath(result.keyPath)
        if (result.status === 'failed') {
          setError(result.message)
          return
        }
        payload.sshKeyPath = result.keyPath
      }

      // An earlier successful probe does not cover a newly enrolled key.
      if (action !== 'connect' || !verified) {
        setVerified(await testSshConnection(payload, g))
      }
      if (action !== 'test' && form.isConnected) {
        await window.hermesDesktop.applyConnectionConfig(payload)
        if (isMainWindow()) onBack()
        else reloadWithoutLaunchRoute()
      }
    } catch (err) {
      setVerified('')
      setError(err instanceof Error ? err.message : String(err || g.sshErrUnknown))
    } finally {
      setPending(null)
    }
  }

  return (
    <div className="light-setup light-setup-remote fixed inset-0 z-(--z-setup) flex overflow-y-auto bg-background/90 p-4">
      <form
        className="light-setup-card m-auto min-w-0 rounded-2xl bg-card p-5 shadow-nous"
        onChange={() => {
          setVerified('')
          setError('')
        }}
        onSubmit={event => {
          event.preventDefault()
          void run(event.currentTarget, 'connect')
        }}
      >
        <header className="mb-6">
          <h2 className="light-setup-title">{g.sshTitle}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{g.sshDesc}</p>
        </header>
        <fieldset className="grid min-w-0 gap-4" disabled={pending !== null}>
          <label className="grid gap-1.5 text-xs font-medium">
            {g.sshHostTitle}
            <Input
              aria-label={g.sshHostTitle}
              name="host"
              onChange={event => setHost(event.target.value)}
              placeholder="user@host"
              required
              value={host}
            />
            <span className="font-normal text-muted-foreground">{g.sshHostDesc}</span>
          </label>
          <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
            <label className="grid gap-1.5 text-xs font-medium">
              {g.sshUserTitle}
              <Input name="user" placeholder={g.sshUserPlaceholder} />
            </label>
            <label className="grid gap-1.5 text-xs font-medium">
              {g.sshPortTitle}
              <Input inputMode="numeric" max={65535} min={1} name="port" placeholder="22" type="number" />
            </label>
          </div>
          <label className="grid gap-1.5 text-xs font-medium">
            {g.sshKeyTitle}
            <Input
              aria-label={g.sshKeyTitle}
              className="font-mono"
              name="key"
              onChange={event => setKeyPath(event.target.value)}
              value={keyPath}
            />
            <span className="font-normal text-muted-foreground">{g.sshKeyDesc}</span>
          </label>
          {setupKey && !keyPath.trim() && (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                disabled={!host.trim()}
                loading={pending === 'enroll'}
                onClick={event => void run(event.currentTarget.form!, 'enroll')}
                size="sm"
                type="button"
                variant="secondary"
              >
                {copy.sshEnroll}
              </Button>
              <p className="min-w-0 flex-[1_1_14rem] text-xs text-muted-foreground">{copy.sshEnrollHelp}</p>
            </div>
          )}
          <label className="grid gap-1.5 text-xs font-medium">
            {g.sshHermesPathTitle}
            <Input className="font-mono" name="hermes" placeholder={g.sshHermesPathPlaceholder} />
          </label>
          <p className="text-xs text-muted-foreground">{g.sshTrustHint}</p>
          {error && <p className="text-sm wrap-anywhere text-destructive" role="alert">{error}</p>}
          {verified && <p className="text-sm wrap-anywhere text-primary" role="status">{verified}</p>}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button className="mr-auto" onClick={onBack} size="lg" type="button" variant="ghost">
              {t.common.back}
            </Button>
            <Button
              disabled={!host.trim()}
              loading={pending === 'test'}
              onClick={event => void run(event.currentTarget.form!, 'test')}
              size="lg"
              type="button"
              variant="secondary"
            >
              {g.sshTestConnection}
            </Button>
            <Button disabled={!host.trim()} loading={pending === 'connect'} size="lg" type="submit">
              {g.sshConnect}
            </Button>
          </div>
        </fieldset>
      </form>
    </div>
  )
}
