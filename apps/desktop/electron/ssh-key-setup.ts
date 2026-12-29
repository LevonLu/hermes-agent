import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'

import { normalizeSshConfig } from './connection-config'
import { hostArgs, target, validateSshTarget } from './ssh-connection'

const execute = promisify(execFile)

export interface SetupTarget {
  sshHost: string
  sshUser: string
  sshPort: number | null
}

export type KeySetupResult =
  | { status: 'ready'; keyPath: string }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string; keyPath?: string }

interface SetupOptions {
  ssh: string
  home: string
  askpass: string
  chinese: boolean
  signal: AbortSignal
  confirm: (account: string) => Promise<boolean>
}

interface KeyPair {
  keyPath: string
  publicKey: string
  fingerprint: string
}

// The authenticated session waits at read. Closing its stdin before consent
// exits before the first filesystem change. No shell ever sees the password.
export const setupCommand = `sh -c '
set -eu
umask 077
cd "\${HOME:?}"
printf "HERMES_KEY_SETUP:%s\\n" "$(id -un)"
IFS= read -r key || exit 1
case "$key" in "ssh-ed25519 "*" Hermes-Light-"*) ;; *) exit 1 ;; esac
[ ! -L .ssh ] || exit 1
if [ ! -d .ssh ]; then mkdir .ssh; fi
file=.ssh/authorized_keys
[ ! -L "$file" ] || exit 1
[ ! -e "$file" ] || [ -f "$file" ] || exit 1
if [ ! -f "$file" ] || ! grep -Fqx "$key" "$file"; then
  if [ -s "$file" ] && [ -n "$(tail -c 1 "$file")" ]; then printf "\\n" >> "$file"; fi
  printf "%s\\n" "$key" >> "$file"
fi
printf "HERMES_KEY_INSTALLED\\n"
'`

const common = [
  '-T', '-o', 'ControlMaster=no', '-o', 'ControlPath=none', '-o', 'ClearAllForwardings=yes',
  '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '-o', 'PermitLocalCommand=no',
  '-o', 'ConnectTimeout=15', '-o', 'ConnectionAttempts=1', '-o', 'IdentityAgent=none',
  '-o', 'KbdInteractiveAuthentication=no'
]

export function setupDestination(input: SetupTarget) {
  if (typeof input?.sshHost !== 'string' || typeof input.sshUser !== 'string' ||
      (input.sshPort !== null && (!Number.isInteger(input.sshPort) || input.sshPort < 1 || input.sshPort > 65535))) {
    throw new Error('Invalid SSH destination')
  }
  const config = normalizeSshConfig({ mode: 'ssh', host: input.sshHost, user: input.sshUser, port: input.sshPort })
  if (!config || config.user?.includes(':')) throw new Error('Invalid SSH destination')
  validateSshTarget(config.host, config.user, config.port ?? 22)
  return { host: config.host as string, user: (config.user ?? '') as string, port: config.port as number | undefined }
}

type Destination = ReturnType<typeof setupDestination>

export function passwordArgs(dest: Destination) {
  return [
    ...common, '-o', 'BatchMode=no', '-o', 'StrictHostKeyChecking=ask',
    '-o', 'PreferredAuthentications=password', '-o', 'PasswordAuthentication=yes',
    '-o', 'PubkeyAuthentication=no', '-o', 'NumberOfPasswordPrompts=1',
    ...hostArgs(dest), '--', target(dest.user, dest.host), setupCommand
  ]
}

export function proofArgs(dest: Destination, keyPath: string) {
  return [
    ...common, '-v', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', 'PreferredAuthentications=publickey', '-o', 'PasswordAuthentication=no',
    '-o', 'PubkeyAuthentication=yes', '-o', 'IdentitiesOnly=yes',
    ...hostArgs({ ...dest, keyPath }), '--', target(dest.user, dest.host), 'echo HERMES_KEY_VERIFIED'
  ]
}

// Use only a newly created directory. Windows does not enforce POSIX mode bits.
async function createKey({ ssh, home, signal }: SetupOptions): Promise<KeyPair> {
  const options = { windowsHide: true, timeout: 12000, signal }
  const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')
  const { stdout } = await execute(path.join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], options)
  const sid = stdout.match(/"(S-1-[0-9-]+)"\s*$/i)?.[1]
  if (!sid) throw new Error('Missing local account')
  await mkdir(home, { recursive: true })
  const dir = await mkdtemp(path.join(home, 'device-'))
  await execute(path.join(system, 'icacls.exe'), [dir, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`], options)
  const keyPath = path.join(dir, 'id_ed25519')
  const comment = 'Hermes-Light-' + path.basename(dir)
  const keygen = path.join(path.dirname(ssh), 'ssh-keygen.exe')
  await execute(keygen, ['-q', '-t', 'ed25519', '-N', '', '-C', comment, '-f', keyPath], options)
  const publicKey = (await readFile(keyPath + '.pub', 'utf8')).trim()
  const [kind, body] = publicKey.split(' ')
  if (kind !== 'ssh-ed25519' || !/^[A-Za-z0-9+/]{68}$/.test(body) || publicKey !== `ssh-ed25519 ${body} ${comment}`) {
    throw new Error('Invalid public key')
  }
  const fingerprint = 'SHA256:' + createHash('sha256').update(Buffer.from(body, 'base64')).digest('base64').replace(/=+$/, '')
  return { keyPath, publicKey, fingerprint }
}

export function confirmedKey(stderr: string, fingerprint: string): boolean {
  // IdentitiesOnly can still include IdentityFile entries from the user's config.
  const accepted = stderr.split(/\r?\n/).filter(line => line.startsWith('debug1: Server accepts key:')).at(-1)
  return Boolean(accepted?.split(/\s+/).includes(fingerprint))
}

async function verifyKey(dest: Destination, key: KeyPair, options: SetupOptions) {
  const { stdout, stderr } = await execute(options.ssh, proofArgs(dest, key.keyPath), {
    windowsHide: true, timeout: 30000, signal: options.signal, maxBuffer: 256 * 1024
  })
  if (!stdout.split(/\r?\n/).includes('HERMES_KEY_VERIFIED') || !confirmedKey(stderr, key.fingerprint)) {
    throw new Error('Dedicated identity not verified')
  }
}

export async function setupSshKey(input: SetupTarget, options: SetupOptions): Promise<KeySetupResult> {
  const { ssh, askpass, chinese: zh, signal } = options
  let message = zh ? '请检查 SSH 主机、用户名和端口。' : 'Check the SSH host, user and port.'
  let keyPath: string | undefined

  try {
    const dest = setupDestination(input)
    const env: NodeJS.ProcessEnv = { ...process.env, SSH_ASKPASS: askpass, SSH_ASKPASS_REQUIRE: 'force' }
    delete env.SSH_ASKPASS_PROMPT
    message = zh
      ? 'SSH 登录未完成。请核对主机指纹、账户和密码，并确认服务器允许密码登录和 POSIX shell。'
      : 'SSH sign-in did not complete. Check the host key, account, password and server support for password login and a POSIX shell.'
    const child = spawn(ssh, passwordArgs(dest), {
      env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], timeout: 300000, signal
    })
    // Rejection and cancellation may close the pipe while the native confirmation is open.
    child.stdin.on('error', () => child.kill())
    const closed = new Promise<boolean>(resolve => {
      child.once('error', () => resolve(false))
      child.once('close', code => resolve(code === 0))
    })
    const output = createInterface({ input: child.stdout, crlfDelay: Infinity })
    let bytes = 0
    child.stdout.on('data', chunk => {
      bytes += chunk.length
      if (bytes > 65536) child.kill()
    })
    let key: KeyPair | undefined
    let installed = false

    try {
      for await (const line of output) {
        if (line === 'HERMES_KEY_INSTALLED' && key) {
          installed = true
          continue
        }
        const account = /^HERMES_KEY_SETUP:([A-Za-z0-9_.-]+[$]?)$/.exec(line)?.[1]
        if (!account || key) continue
        if (signal.aborted || !await options.confirm(target(account, dest.host) + (dest.port ? ':' + dest.port : ''))) {
          return { status: 'cancelled' }
        }
        if (signal.aborted || child.exitCode !== null || child.killed) return { status: 'cancelled' }
        message = zh ? '无法创建受当前 Windows 账户保护的专用密钥。' : 'Could not create a private SSH key for this Windows account.'
        key = await createKey(options)
        keyPath = key.keyPath
        message = zh ? '远程授权未完成。请检查账户的 ~/.ssh/authorized_keys 写入权限。' : 'Check write access to ~/.ssh/authorized_keys on the remote account.'
        child.stdin.end(key.publicKey + '\n')
      }
      if (!await closed || !key || !installed) return { status: 'failed', message, keyPath }
    } finally {
      output.close()
      child.stdin.end()
      if (child.exitCode === null && !child.killed) child.kill()
    }

    message = zh
      ? '公钥已写入，但新密钥验证失败。请检查远程公钥登录设置后重试。'
      : 'The public key was added, but verification failed. Check public key access on the server before retrying.'
    await verifyKey(dest, key, options)
    return { status: 'ready', keyPath: key.keyPath }
  } catch {
    // Never forward subprocess arguments, prompts or server output to telemetry or the renderer.
    return signal.aborted ? { status: 'cancelled' } : { status: 'failed', message, keyPath }
  }
}
