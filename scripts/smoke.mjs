import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { prepareElectronRuntime } from './build/electron-runtime.mjs'

const root = resolve(import.meta.dirname, '..')
const desktop = join(root, 'apps/desktop')
const requireDesktop = createRequire(join(desktop, 'package.json'))
const { _electron } = requireDesktop('@playwright/test')
const ssh = process.argv.includes('--ssh')
const packaged = process.argv.includes('--packaged')
const installed = process.argv.indexOf('--installed')
const dir = installed >= 0 ? resolve(process.argv[installed + 1]) : join(desktop, 'release/win-unpacked')
const exe = packaged ? join(dir, 'Hermes Light.exe') : prepareElectronRuntime({ source: root })
const stampDir = packaged ? join(dir, 'resources') : join(desktop, 'build')
const stamp = JSON.parse(readFileSync(join(stampDir, 'install-stamp.json'), 'utf8'))
assert.equal(stamp.payload, 'light')
assert.equal(stamp.updateMechanism, 'external')
if (packaged) {
  assert(!existsSync(join(stampDir, 'portable-git.sfx')))
  for (const name of ['agent-payload', 'hermes-agent', 'payload']) assert(!existsSync(join(stampDir, name)))
}

const fresh = ssh ? null : mkdtempSync(join(tmpdir(), 'hermes-light-'))
const env = { ...process.env, HERMES_DESKTOP_SKIP_PROTOCOL_REGISTRATION: '1' }
for (const key of ['HERMES_DESKTOP_VARIANT', 'HERMES_DESKTOP_DEV_SERVER', 'HERMES_PAYLOAD_VERSION', 'ELECTRON_RUN_AS_NODE']) delete env[key]
if (fresh) {
  env.HERMES_DESKTOP_USER_DATA_DIR = join(fresh, 'data')
  env.HERMES_HOME = join(fresh, 'home')
  env.HERMES_RUNTIME_DIR = join(fresh, 'runtime')
} else {
  assert(env.HERMES_DESKTOP_USER_DATA_DIR && env.HERMES_HOME, 'Use the Debian validation launcher for --ssh.')
}

// Observe the stock renderer on its own socket. No injected channel, mocked
// responses, model requests or logging of URLs, tokens, profiles or chats.
function observe(page) {
  const observed = { ready: false, methods: new Set() }
  const wanted = new Set(['client.hello', 'profiles.list', 'session.active_list', 'projects.list', 'gateway.ping'])
  page.on('websocket', socket => {
    const pending = new Map()
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string' || !payload.startsWith('{')) return
      const frame = JSON.parse(payload)
      if (wanted.has(frame.method)) pending.set(frame.id, frame.method)
    })
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string' || !payload.startsWith('{')) return
      const frame = JSON.parse(payload)
      if (frame.params?.type === 'gateway.ready') observed.ready = true
      if (pending.has(frame.id) && 'result' in frame) {
        observed.methods.add(pending.get(frame.id))
        pending.delete(frame.id)
      }
    })
  })
  return observed
}

// Only the disposable/verification home is used. The disk plugin exercises
// the public SDK and React runtime, without sending any requests of its own.
function installProbe() {
  assert(ssh && env.HERMES_HOME.endsWith('HermesLight-Debian-Verify\\hermes-home'))
  const dir = join(env.HERMES_HOME, 'desktop-plugins')
  mkdirSync(dir, { recursive: true })
  const id = 'light-probe-' + randomUUID().slice(0, 8)
  const folder = join(dir, id)
  mkdirSync(folder)
  writeFileSync(join(folder, 'plugin.js'), `
    import { host, useValue } from '@hermes/plugin-sdk'
    import { jsx } from 'react/jsx-runtime'
    function Marker() {
      const state = useValue(host.state.gateway)
      return jsx('span', { 'aria-hidden': true, 'data-light-plugin': state })
    }
    export default {
      id: '${id}', name: 'Light verification',
      register(ctx) {
        ctx.register({ id: 'marker', area: 'titleBar.right', render: () => jsx(Marker, {}) })
      }
    }
  `, { flag: 'wx' })
  return folder
}

let app
const probe = process.argv.includes('--plugin') ? installProbe() : null
try {
  app = await _electron.launch({
    executablePath: exe, cwd: packaged ? dir : desktop, args: packaged ? [] : ['.'], env, timeout: 60000
  })
  const page = await app.firstWindow({ timeout: 60000 })
  const observed = observe(page)
  const actual = await app.evaluate(({ app }) => ({
    packaged: app.isPackaged, isolated: app.getPath('userData') === process.env.HERMES_DESKTOP_USER_DATA_DIR,
    version: app.getVersion()
  }))
  assert.equal(actual.packaged, packaged)
  assert(actual.isolated)
  await page.waitForFunction(() => window.hermesDesktop?.remoteOnlyBackend === true, null, { timeout: 45000 })
  const report = { ...actual, payload: stamp.payload, update: stamp.updateMechanism }
  if (ssh) {
    const route = await page.evaluate(async () => {
      const d = await window.hermesDesktop.getConnection()
      return {
        remote: d.mode === 'remote' && d.remoteKind === 'ssh',
        loopback: ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(d.wsUrl).hostname),
        serverVersion: d.remoteHermesVersion?.match(/v[0-9]+\.[0-9]+\.[0-9]+/)?.[0]
      }
    })
    assert(route.remote && route.loopback, 'Expected a forwarded remote SSH session.')
    await page.locator('[data-slot="composer-root"] [contenteditable="true"]').first().waitFor({ timeout: 60000 })
    const required = ['profiles.list', 'session.active_list', 'projects.list']
    const deadline = Date.now() + 30000
    while (Date.now() < deadline && (!observed.ready || required.some(method => !observed.methods.has(method)))) await delay(150)
    assert(observed.ready, 'Missing gateway.ready')
    for (const method of required) assert(observed.methods.has(method), 'Missing reply to ' + method)
    if (probe) {
      await page.locator('[data-light-plugin="open"]').first().waitFor({ state: 'attached', timeout: 18000 })
      report.diskPlugin = 'open'
    }
    Object.assign(report, route, { ready: true, replies: [...observed.methods].sort(), composer: true })
  } else {
    await page.locator('.light-setup').waitFor({ timeout: 45000 })
    report.welcome = true
    if (process.argv.includes('--screenshot')) await page.screenshot({ path: join(root, '.cache/welcome.png') })
  }
  console.log(JSON.stringify(report))
} finally {
  try { await app?.close() } finally {
    if (probe) rmSync(probe, { recursive: true, force: true, maxRetries: 4 })
    if (fresh) rmSync(fresh, { recursive: true, force: true, maxRetries: 4, retryDelay: 300 })
  }
}
