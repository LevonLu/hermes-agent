# Hermes Light · Windows x64

安装版运行 `*-Setup.exe` 后从开始菜单启动，默认安装到 `%LOCALAPPDATA%\Programs\HermesLight`。便携版请解压整个 .7z 压缩包，保留程序旁边的 `resources`、`locales` 和 `scripts` 等目录。

程序会复用已安装的 Git。缺少时可以打开 [Git for Windows 下载页](https://git-scm.com/download/win)，安装后重启客户端。也可以稍后安装，仍可使用远程聊天。下方 Debian 快捷入口需要 Git for Windows 附带的 OpenSSH。

## 连接本机 WSL Debian

双击 **Start-Debian.cmd**。它会启动或复用 Debian 用户的 Hermes Gateway，调用原版客户端建立 SSH 连接。进入聊天界面无需登录 Nous。首次使用时，Debian 可能需要从其软件源下载约 0.7 MB 的 OpenSSH 服务端组件。

适用于已验证的 Windows x64、PowerShell 7、Git for Windows 和 WSL Debian 13 amd64 环境。Debian 默认用户需要已安装 Hermes 和 OpenSSH 客户端。脚本使用普通 Linux 用户权限，登录目录应位于 `/home`。有系统 sshd 时直接复用其程序。缺少时在 Debian 用户的 `$HOME/.cache/hermes-light-client/` 下缓存程序。不会安装系统服务、修改用户的 SSH 登录文件或开放 SSH 监听端口。

启动窗口在使用期间保持打开。退出时请从客户端菜单完全退出，等待启动窗口结束，以便清理两端的临时 SSH 密钥。Gateway 可继续为其他客户端提供服务。Windows 端配置位于 `%LOCALAPPDATA%\HermesLight-Debian`，桌面插件目录为其下的 `hermes-home\desktop-plugins`。原有对话、模型及服务端工具仍由 Debian 的 Hermes 管理。

## 连接其他服务器

直接打开 **Hermes Light.exe**。首次启动时选择“通过 SSH 连接”或“通过 Gateway 地址连接”。已有的自建连接可以继续使用。旧版云端账户和机器不会出现在这里，程序不会清除服务器凭据。通过地址连接时，请按自建 Gateway 的要求提供令牌或登录。

选择 SSH 后，填写远程主机或 SSH 配置别名，按需指定用户、端口、私钥路径和远端 Hermes 路径。已有密钥时点击“测试 SSH”可检查连接，点击“连接”会在检查通过后保存并进入远程会话。已有连接时可从设置中的机器页面管理连接。程序可能与本机已安装的 Hermes 桌面版共享配置。连接本机 Debian 请始终从上面的脚本启动。

### 首次用密码授权这台 Windows 设备

远端账户需要支持 OpenSSH 密码登录、POSIX shell 和基于 ~/.ssh/authorized_keys 的 Ed25519 公钥登录。仅支持键盘交互认证或需要额外验证码的服务器，请使用已有的密钥连接。

1. 在首次启动的 SSH 页面填入主机、账号和端口，保持密钥文件一栏为空。选择“用密码登录并配置密钥”（Set up a key with a password）。
2. 新主机会在独立窗口显示 SSH 指纹。通过可信渠道和服务器管理员核对后再继续。只在 SSH 密码窗口中输入密码。
3. 登录成功后核对远程账户。选择“取消”会结束本次登录，不授权公钥。选择“授权并连接”会生成设备专用密钥，并把公钥追加到该账户的 ~/.ssh/authorized_keys。原有公钥保留。
4. 客户端会用新密钥另建 SSH 连接，确认认证成功，再检测远端 Hermes 并保存连接。后续连接使用密钥。若找不到 Hermes，请保留自动填入的私钥路径，补充远程可执行文件路径后点击“连接”。

密码不会存入配置。为支持自动重连，本机使用无口令的私钥。默认保存在 %LOCALAPPDATA%\Hermes Light\ssh-keys\device-*\id_ed25519，目录权限仅授予当前 Windows 账户。隔离运行时密钥放在该实例用户数据目录的 ssh-keys 中。请勿分享私钥。每个公钥的注释为 Hermes-Light-device- 后接设备目录的随机标识。

如需撤销授权，在远端核对并移除与本机 id_ed25519.pub 对应的公钥行。仅删除客户端连接记录不会撤销远端授权。确认仍有其他登录方式后，再删除对应的本机设备密钥。

## 手动更新

从 [GitHub Releases](https://github.com/LevonLu/hermes-agent/releases/latest) 下载 Hermes Light。退出旧版客户端，安装版运行新的安装包，便携版解压到新目录。保留旧版下载文件即可回退。两个版本均未使用发布者证书签名，可用 `Get-FileHash` 比对随包发布的 `SHA256SUMS.txt`。
