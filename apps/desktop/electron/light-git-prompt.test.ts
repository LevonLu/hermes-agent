import path from 'node:path'

import type { BrowserWindow } from 'electron'
import { beforeEach, expect, test, vi } from 'vitest'

const { show, probe } = vi.hoisted(() => ({ show: vi.fn(), probe: vi.fn() }))
vi.mock('electron', () => ({ app: { getLocale: () => 'zh-CN' }, dialog: { showMessageBox: show } }))
vi.mock('./desktop-plugin-install', () => ({ runGitVersion: probe }))

const window = {
  isDestroyed: () => false,
  isVisible: () => true,
  isMinimized: () => false
} as BrowserWindow
const git = path.resolve('Git', 'cmd', 'git.exe')
const open = vi.fn().mockResolvedValue(undefined)

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  show.mockResolvedValue({ response: 1 })
})

test('a working Git is reused silently', async () => {
  const { checkLightGit } = await import('./light-git-prompt')
  probe.mockResolvedValue(true)
  await checkLightGit(window, () => git, open)
  expect(probe).toHaveBeenCalledWith(git)
  expect(show).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
})

test('missing Git prompts once and dismissal keeps the browser closed', async () => {
  const { checkLightGit } = await import('./light-git-prompt')
  await checkLightGit(window, () => 'git', open)
  await checkLightGit(window, () => null, open)
  expect(probe).not.toHaveBeenCalled()
  expect(show).toHaveBeenCalledTimes(1)
  expect(show).toHaveBeenCalledWith(window, expect.objectContaining({ cancelId: 1, defaultId: 1, buttons: ['下载 Git', '稍后再说'] }))
  expect(open).not.toHaveBeenCalled()
})

test('a broken Git offers the official download page only on request', async () => {
  const { checkLightGit } = await import('./light-git-prompt')
  probe.mockResolvedValue(false)
  show.mockResolvedValue({ response: 0 })
  await checkLightGit(window, () => git, open)
  expect(open).toHaveBeenCalledExactlyOnceWith('https://git-scm.com/download/win')
})

test('closing the window during the probe suppresses the prompt', async () => {
  const { checkLightGit } = await import('./light-git-prompt')
  probe.mockResolvedValue(false)
  await checkLightGit({ ...window, isDestroyed: () => true } as BrowserWindow, () => git, open)
  expect(show).not.toHaveBeenCalled()
})
