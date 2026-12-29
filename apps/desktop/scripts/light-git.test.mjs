import { createRequire } from 'node:module'
import { afterEach, expect, test, vi } from 'vitest'

const require = createRequire(import.meta.url)
const CONFIG = ['../electron-builder.config.cjs', '../product-identity.cjs'].map(file => require.resolve(file))
const forget = () => CONFIG.forEach(file => delete require.cache[file])

afterEach(() => {
  vi.unstubAllEnvs()
  forget()
})

/** @param {string} variant */
function windowsResources(variant) {
  vi.stubEnv('HERMES_DESKTOP_VARIANT', variant)
  forget()
  return require(CONFIG[0]).win.extraResources.map((/** @type {{ to: string }} */ entry) => entry.to)
}

test('Windows Light and standard packages exclude Portable Git', () => {
  expect(windowsResources('light')).not.toContain('portable-git.sfx')
  expect(windowsResources('')).not.toContain('portable-git.sfx')
})
