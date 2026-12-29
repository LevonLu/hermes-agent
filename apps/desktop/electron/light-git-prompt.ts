import path from 'node:path'

import { app, type BrowserWindow, dialog } from 'electron'

const downloadUrl = 'https://git-scm.com/download/win'
let checked = false

function promptText(locale: string) {
  if (/^zh-(TW|HK|MO|Hant)/i.test(locale)) {
    return {
      message: '找不到可用的 Git for Windows',
      detail: '部分外掛和本機指令需要 Git。你仍可使用遠端聊天。安裝 Git 後請重新啟動 Hermes Light。',
      buttons: ['下載 Git', '稍後再說']
    }
  }
  if (locale.startsWith('zh')) {
    return {
      message: '未检测到可用的 Git for Windows',
      detail: '部分插件和本地命令需要 Git。你仍可使用远程聊天。安装 Git 后请重启 Hermes Light。',
      buttons: ['下载 Git', '稍后再说']
    }
  }
  return {
    message: 'Git for Windows was not found',
    detail: 'Some plugins and local commands need Git. Remote chat is still available. Restart Hermes Light after installing Git.',
    buttons: ['Download Git', 'Not now']
  }
}

// A tray restore or a recreated main window must not prompt again.
export async function checkLightGit(
  owner: BrowserWindow,
  resolveGit: () => string | null,
  openExternal: (url: string) => Promise<unknown>
): Promise<void> {
  if (checked) return
  checked = true

  // The resolver also returns a bare "git" as a last resort for legacy callers.
  const git = resolveGit()
  if (git && path.isAbsolute(git)) {
    const { runGitVersion } = await import('./desktop-plugin-install')
    if (await runGitVersion(git)) return
  }

  if (owner.isDestroyed() || !owner.isVisible() || owner.isMinimized()) return
  const { response } = await dialog.showMessageBox(owner, {
    type: 'info',
    title: 'Hermes Light',
    ...promptText(app.getLocale()),
    defaultId: 1,
    cancelId: 1,
    noLink: true
  })
  if (response === 0) await openExternal(downloadUrl)
}
