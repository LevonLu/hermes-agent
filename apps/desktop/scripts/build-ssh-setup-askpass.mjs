import { execFileSync } from 'node:child_process'
import { mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { retryHeld } from '../../../scripts/build/frontend-common.mjs'
import { resolveWindowsFrameworkCompiler } from './build-hud-modifier-monitor.mjs'

export const sshSetupAskpassPath = arch => `native/win32-${arch}/ssh-setup-askpass.exe`

export function buildSshSetupAskpass({
  source = resolve(import.meta.dirname, '../../..'),
  distDir = resolve(source, 'apps/desktop/dist'),
  arch = process.arch
} = {}) {
  if (process.platform !== 'win32') throw new Error('Build the Windows SSH password prompt on Windows.')
  const output = resolve(distDir, sshSetupAskpassPath(arch))
  const staging = `${output}.${process.pid}.tmp.exe`
  mkdirSync(dirname(output), { recursive: true })
  try {
    execFileSync(resolveWindowsFrameworkCompiler(), [
      '/nologo', '/target:winexe', '/codepage:65001', '/platform:anycpu', '/optimize+', '/warnaserror+', `/out:${staging}`,
      '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
      resolve(source, 'apps/desktop/electron/native/ssh-setup-askpass.cs')
    ], { stdio: 'pipe', timeout: 120_000 })
    retryHeld(() => renameSync(staging, output))
    return output
  } finally {
    rmSync(staging, { force: true })
  }
}
