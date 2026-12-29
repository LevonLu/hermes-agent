import type { DesktopConnectionConfigInput } from '@/global'
import type { Translations } from '@/i18n'

/** The same probe and localized diagnostics in Settings and the Light welcome screen. */
export async function testSshConnection(
  payload: DesktopConnectionConfigInput,
  g: Translations['settings']['gateway']
): Promise<string> {
  const result = await window.hermesDesktop.testConnectionConfig(payload)

  if (!result.reachable) {
    const errors = {
      'auth-failed': g.sshErrAuth,
      'hermes-not-found': g.sshErrNotInstalled,
      'host-key-changed': g.sshErrHostKey,
      'interactive-auth': g.sshErrInteractiveAuth,
      timeout: g.sshErrTimeout,
      unreachable: g.sshErrUnreachable,
      'unsupported-platform': g.sshErrPlatform,
      'update-required': g.sshErrUpdateRequired
    }

    // An unclassified failure can carry the cause from the remote probe.
    throw new Error(
      (result.sshError && result.sshError !== 'unknown' && errors[result.sshError]) || result.error || g.sshErrUnknown
    )
  }

  return g.sshReachable(result.host || payload.sshHost || '', result.remotePlatform || '?')
}
