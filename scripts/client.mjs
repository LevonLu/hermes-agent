import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { prepareElectronRuntime } from './build/electron-runtime.mjs'

const root = resolve(import.meta.dirname, '..')
const desktop = join(root, 'apps/desktop')
const requireDesktop = createRequire(join(desktop, 'package.json'))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const readBuild = name => JSON.parse(readFileSync(join(desktop, 'build', name), 'utf8'))
const command = process.argv[2]
if (!['build', 'pack', 'start', 'dev'].includes(command)) throw new Error('Choose build, pack, start or dev.')
if (command === 'pack' && process.platform !== 'win32') throw new Error('This packaging target requires Windows.')

const buildEnv = { ...process.env, HERMES_DESKTOP_VARIANT: 'light', HERMES_PAYLOAD_VERSION: pkg.version }
for (const key of ['HERMES_BUILD_COMMIT', 'HERMES_PAYLOAD_TAG', 'HERMES_BUNDLE_ENV_JSON', '_HERMES_CHANNEL_REQUEST_JSON']) {
  delete buildEnv[key]
}
// Never infer a revision from a parent checkout when building a source archive.
buildEnv.GIT_CEILING_DIRECTORIES = dirname(root)

function run(program, args) {
  const result = spawnSync(program, args, { cwd: desktop, env: buildEnv, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(program + ' failed with exit status ' + result.status)
}

async function runDesktop(executable, dev) {
  // Source development must not take over the installed application's deep links.
  const env = { ...process.env, HERMES_DESKTOP_SKIP_PROTOCOL_REGISTRATION: '1' }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.HERMES_DESKTOP_DEV_SERVER
  // Leave the installed full Desktop's settings and backend ownership alone.
  if (!env.HERMES_DESKTOP_USER_DATA_DIR && !env.HERMES_HOME && env.LOCALAPPDATA) {
    env.HERMES_DESKTOP_USER_DATA_DIR = join(env.LOCALAPPDATA, 'HermesLight-Client')
    mkdirSync(env.HERMES_DESKTOP_USER_DATA_DIR, { recursive: true })
  }
  let server
  try {
    if (dev) {
      process.chdir(desktop)
      const { createServer } = await import(pathToFileURL(requireDesktop.resolve('vite')).href)
      server = await createServer({ root: desktop, configLoader: 'runner', server: { host: '127.0.0.1' } })
      await server.listen()
      env.HERMES_DESKTOP_DEV_SERVER = server.resolvedUrls.local[0]
      server.printUrls()
    }
    await new Promise((resolve, reject) => {
      const proc = spawn(executable, ['.'], { cwd: desktop, env, stdio: 'inherit' })
      proc.once('error', reject)
      proc.once('exit', code => {
        process.exitCode = code ?? 1
        resolve()
      })
    })
  } finally {
    await server?.close()
  }
}

run(process.execPath, ['scripts/build.mjs'])
const stamp = readBuild('install-stamp.json')
if (stamp.payload !== 'light' || stamp.updateMechanism !== 'external') {
  throw new Error('Expected a remote-only Light build with external updates.')
}
if (command !== 'build') {
  const executable = prepareElectronRuntime({ source: root })
  if (command === 'pack') {
    run(process.execPath, ['scripts/run-electron-builder.mjs', '--dir', '--publish', 'never'])
  } else {
    await runDesktop(executable, command === 'dev')
  }
}
