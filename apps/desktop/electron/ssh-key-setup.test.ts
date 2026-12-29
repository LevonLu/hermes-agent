import { describe, expect, it } from 'vitest'

import { confirmedKey, passwordArgs, proofArgs, setupCommand, setupDestination } from './ssh-key-setup'

const dest = { sshHost: 'lab@example.com:2222', sshUser: '', sshPort: null }

describe('Light first-run key enrollment', () => {
  it('matches the destination of the saved SSH connection without a command or inline credentials', () => {
    expect(setupDestination(dest)).toEqual({ host: 'example.com', port: 2222, user: 'lab' })
    for (const sshHost of ['-oops', '', 'lab@host:bad', 'host -t', 'user:password@host']) {
      expect(() => setupDestination({ ...dest, sshHost })).toThrow()
    }
    expect(() => setupDestination({ ...dest, sshPort: 65536 })).toThrow()
  })

  it('uses password authentication only once, with host verification and no connection sharing', () => {
    const args = passwordArgs(setupDestination(dest))
    expect(args).toEqual(expect.arrayContaining([
      'StrictHostKeyChecking=ask', 'NumberOfPasswordPrompts=1', 'ControlPath=none',
      'PubkeyAuthentication=no', 'PreferredAuthentications=password', 'IdentityAgent=none'
    ]))
    expect(args.slice(-5)).toEqual(['-p', '2222', '--', 'lab@example.com', setupCommand])
  })

  it('requires a fresh noninteractive login using the new identity', () => {
    const args = proofArgs(setupDestination(dest), 'device_key')
    expect(args).toEqual(expect.arrayContaining([
      'StrictHostKeyChecking=yes', 'ControlPath=none', 'IdentityAgent=none', 'BatchMode=yes',
      'PasswordAuthentication=no', 'PreferredAuthentications=publickey', 'IdentitiesOnly=yes', '-i', 'device_key'
    ]))
    const line = 'debug1: Server accepts key: device_key ED25519 SHA256:new explicit'
    expect(confirmedKey(line, 'SHA256:new')).toBe(true)
    expect(confirmedKey(line, 'SHA256:ne')).toBe(false)
    expect(confirmedKey(line + '\r\ndebug1: Server accepts key: other ED25519 SHA256:other', 'SHA256:new')).toBe(false)
    expect(confirmedKey('debug1: Offering public key: device_key ED25519 SHA256:new', 'SHA256:new')).toBe(false)
  })
})
