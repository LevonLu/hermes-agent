import path from 'node:path'

import { app, type BrowserWindow, dialog, ipcMain } from 'electron'

import { setupSshKey, type SetupTarget } from './ssh-key-setup'

interface SetupHost {
  mainWindow: () => BrowserWindow | null
  awaitingSetup: () => boolean
  sshBinary: () => string
}

export function registerSshKeySetup(host: SetupHost) {
  let running = false
  ipcMain.handle('hermes:ssh:setup-key', async (event, input: SetupTarget) => {
    const owner = host.mainWindow()
    const sender = event.sender
    if (running || !owner || owner.isDestroyed() || owner.webContents !== sender ||
        event.senderFrame !== sender.mainFrame || !host.awaitingSetup()) {
      return { status: 'cancelled' }
    }

    const controller = new AbortController()
    const stop = () => controller.abort()
    const zh = app.getLocale().startsWith('zh')
    const local = process.env.LOCALAPPDATA
    const home = !local || process.env.HERMES_DESKTOP_USER_DATA_DIR
      ? app.getPath('userData')
      : path.join(local, 'Hermes Light')
    const askpass = path.join(import.meta.dirname, 'native', 'win32-' + process.arch, 'ssh-setup-askpass.exe')
      .replace(/\.asar(?=[/\\])/g, '.asar.unpacked')
    running = true
    sender.once('destroyed', stop)
    sender.once('will-navigate', stop)
    sender.once('render-process-gone', stop)

    try {
      return await setupSshKey(input, {
        home: path.join(home, 'ssh-keys'),
        askpass,
        ssh: host.sshBinary(),
        signal: controller.signal,
        chinese: zh,
        async confirm(account) {
          if (!host.awaitingSetup() || controller.signal.aborted) return false
          const { response } = await dialog.showMessageBox(owner, {
            type: 'question',
            title: 'Hermes Light · SSH',
            message: zh ? '允许这台设备以后通过密钥登录 ' + account + '？' : 'Allow this device to sign in to ' + account + ' with a key?',
            detail: zh
              ? '密码登录成功。确认后，Hermes Light 会将专用公钥追加到远端账户的 ~/.ssh/authorized_keys。私钥仅保存在本机，拥有该账户的 SSH 登录权限。密码不会保存。'
              : 'Password sign-in succeeded. Hermes Light will append a dedicated public key to ~/.ssh/authorized_keys on the server. The private key stays on this device and grants SSH access to this account. Your password is not saved.',
            buttons: zh ? ['授权并连接', '取消'] : ['Authorize and connect', 'Cancel'],
            cancelId: 1,
            defaultId: 1,
            noLink: true,
            signal: controller.signal
          })
          return response === 0 && !controller.signal.aborted && host.awaitingSetup()
        }
      })
    } finally {
      running = false
      sender.removeListener('destroyed', stop)
      sender.removeListener('will-navigate', stop)
      sender.removeListener('render-process-gone', stop)
    }
  })
}
