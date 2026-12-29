import './light-welcome.css'

import { useState } from 'react'
import { createPortal } from 'react-dom'

import { BrandMark } from '@/components/brand-mark'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { Link, Terminal } from '@/lib/icons'

import { FirstRunRemoteSetup } from './first-run'
import { FirstRunSshSetup } from './first-run-ssh'
import { lightSetupCopy } from './light-setup-copy'

export function LightWelcome() {
  const { locale, t } = useI18n()
  const copy = lightSetupCopy(locale)
  const [connection, setConnection] = useState<'remote' | 'ssh' | null>(null)

  if (connection === 'remote') {
    return <FirstRunRemoteSetup lightWelcome onBack={() => setConnection(null)} />
  }

  if (connection === 'ssh') {
    return <FirstRunSshSetup onBack={() => setConnection(null)} />
  }

  return createPortal(
    <div
      className="light-setup fixed inset-0 z-(--z-setup) flex overflow-y-auto bg-background p-4"
      data-modal-inert=""
    >
      <div className="m-auto grid w-full min-w-0 gap-6" data-step="welcome">
        <header className="text-center">
          <BrandMark className="mx-auto mb-4 size-14" />
          <h2 className="light-setup-title">{copy.welcome}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{copy.intro}</p>
        </header>
        <div className="light-setup-card grid min-w-0 gap-3 rounded-2xl bg-card p-5 shadow-nous sm:p-7">
          <Button className="gap-2 whitespace-normal" onClick={() => setConnection('ssh')} size="touch">
            <Terminal className="size-5" />
            {t.settings.gateway.sshTitle}
          </Button>
          <Button
            className="gap-2 whitespace-normal"
            onClick={() => setConnection('remote')}
            size="touch"
            variant="secondary"
          >
            <Link className="size-5" />
            {copy.selfHosted}
          </Button>
        </div>
        <p className="text-center text-xs text-muted-foreground">{t.install.remoteAccessOff}</p>
      </div>
    </div>,
    document.body
  )
}
