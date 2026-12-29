# Hermes Light 独立客户端

这是从 [Hermes Agent v1.1.2](https://github.com/NousResearch/hermes-agent/tree/d8778557d325ba4ad5c7da02ec9717c7e7b72e66) 分离出来的 Windows 桌面客户端。版本基线与本次 Debian 验证机一致。保留上游的 Electron、React、TypeScript、共享协议、桌面插件 SDK 和主题。独立版不使用 Nous 账户、云端机器、免费试用或账单服务。当前构建固定为 Light，模型调用、会话数据和 Agent 工具由远端 Hermes 处理。

## 使用

**在本机连接 Debian**。已有构建时双击项目根目录的 [Start-Debian.cmd](Start-Debian.cmd)。脚本先调用 `hermes gateway ensure --no-replace`，再用原版 SSH 连接方式打开已打包的程序。此次连接无需 Nous 登录。系统要求、临时密钥和退出方式见 [运行说明](RUNNING.md)。

**在另一台机器使用**。解压 `artifacts/Hermes-Light-1.1.2-win-x64.7z`。直接运行 `Hermes Light.exe`，首次启动可选择 SSH 或自建 Gateway 地址，之后自动连接到保存的目标。整个程序目录需要一起保留。这个版本由用户手动替换升级，未配置微软商店、GitHub 自动更新或签名发布。

## 从干净源码构建

在 Windows x64 的 PowerShell 7 中进入本目录。首次安装需要访问工具及依赖的上游下载源。无需克隆 Agent 仓库、安装全局 Node.js 或启动 Windows 端 Python 服务。

```powershell
.\client.ps1 install
.\client.ps1 typecheck
.\client.ps1 test
.\client.ps1 pack
.\client.ps1 smoke
```

- `install` 按 [pm/lock.json](pm/lock.json) 校验并解压 Node 26.15.1 和 pnpm 12.15.0 到 `.tools`，使用冻结的 [pnpm-lock.yaml](pnpm-lock.yaml) 安装三个工作区项目。依赖缓存放在 `.cache` 中，工具路径在脚本退出时恢复。
- `build` 构建渲染进程、主进程和原生依赖。首次构建会准备平台相关二进制。
- `start` 运行构建结果。日常修改界面可用 `.\client.ps1 dev`，Vite 只绑定回环地址。未指定 Hermes 数据目录时，源码启动使用 `%LOCALAPPDATA%\HermesLight-Client`。
- `pack` 生成 `apps/desktop/release/win-unpacked/Hermes Light.exe` 和 `artifacts/` 下的可分发 .7z（LZMA2 固实压缩）。打包机需要 7-Zip，7z.exe 可放在 PATH 或安装在默认目录。客户端不再内置 Git。Windows 启动时检测可用的 Git，缺少时可选择打开官方下载页或稍后安装。
- `test` 运行拆分和 Git 检测相关的测试文件。`smoke` 启动临时的空白用户环境，检查远程模式与欢迎页。先运行 `build` 或 `pack`。

## 用已打包的应用验证实际连接

```powershell
pwsh -NoProfile -File .\scripts\debian.ps1 -Verify -Restart
```

运行前确认 WSL 中的发行版名为 `Debian`，且默认用户已安装 Hermes。验证使用单独的 `%LOCALAPPDATA%\HermesLight-Debian-Verify` 目录。两次启动都要观察到真实 Gateway 握手、会话和项目等 RPC 的成功响应、可编辑的输入框，以及经原版 SDK 加载的临时插件。脚本不提交对话。更多结果见 [验证记录](VALIDATION.md)。

## 维护边界

| 位置 | 用途 |
| --- | --- |
| [apps/desktop/src](apps/desktop/src) | 原版 React 用户界面、状态、内置插件 |
| [apps/desktop/electron](apps/desktop/electron) | Electron 主进程、预加载桥、SSH 和网关连接 |
| [apps/shared/src](apps/shared/src) | 共享 TypeScript 协议、WebSocket 和 JSON-RPC |
| [scripts/client.mjs](scripts/client.mjs) | 独立构建、启动及打包入口 |
| [scripts/debian.ps1](scripts/debian.ps1)、[scripts/debian-ssh.sh](scripts/debian-ssh.sh) | 可选的本机 Debian 连接和验证辅助程序 |
| [桌面插件 SDK](apps/docs/content/en/developer-guide/desktop-plugin-sdk.md) | 原版桌面插件接口和示例 |

桌面插件由本机客户端加载。用 Debian 启动脚本时，可将独立插件放在 `%LOCALAPPDATA%\HermesLight-Debian\hermes-home\desktop-plugins\<id>\plugin.js`。依赖 Python 或自定义后端接口的插件，还需要在 Debian 的相应环境中安装服务端部分。

根目录保留了构建元数据、测试夹具及部分上游路径，以便复用原版代码。比如 `hermes_cli/` 中仅保留一份测试使用的 JSON Schema。桌面源码随附的上游文档和完整仓库测试可能引用其他产品或 Python 环境，独立项目以本页列出的命令为准。

更新上游时，以目标 Gateway 的正式版提交为基线，同步桌面、共享协议、资源和配套构建脚本，复核独立工作区清单及锁文件，再按上面的命令回归。当前项目未接入旧仓库的每日发布流程。上游 MIT 许可见 [LICENSE](LICENSE)。
