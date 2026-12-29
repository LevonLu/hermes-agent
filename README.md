# Hermes Light

[下载 Windows x64 版](https://github.com/LevonLu/hermes-agent/releases/latest) · [使用指南](RUNNING.md) · [构建记录](https://github.com/LevonLu/hermes-agent/actions/workflows/windows-desktop-installer.yml)

Hermes Light 是连接自建 Hermes Gateway 的独立桌面前端。基于 [Hermes Agent](https://github.com/NousResearch/hermes-agent) 的 Electron、React、TypeScript、共享协议、桌面插件 SDK 和主题开发。客户端提供 SSH 和 Gateway 地址两种入口，无需 Nous 账户。模型调用、会话和工具由服务端处理。首次通过 SSH 可以使用已有私钥，也可在确认后用一次密码配置设备专用密钥。客户端不保存 SSH 密码。

## 使用

- **安装版** 运行 Release 中的 `*-Setup.exe`，从开始菜单打开 Hermes Light。
- **便携版** 完整解压 `.7z`，运行 `Hermes Light.exe`。不要单独移动可执行文件。
- **本机 WSL Debian** 已经在 Debian 中部署 Hermes 的用户可双击程序目录里的 [Start-Debian.cmd](Start-Debian.cmd)。它先确保网关已启动，再建立本地 SSH 连接。要求和临时密钥说明见 [运行说明](RUNNING.md)。

两个版本均未签名，不包含 Agent、Python 服务端或便携 Git。更新时退出客户端，手动安装新版或解压到新目录。旧的 `standalone-v*` Release 是包含完整 Agent 的另一款安装包。

## 从干净源码构建

在 Windows x64 的 PowerShell 7 中进入本目录。首次安装需要访问工具及依赖的上游下载源。无需克隆 Agent 仓库、安装全局 Node.js 或启动 Windows 端 Python 服务。

```powershell
.\client.ps1 install
.\client.ps1 typecheck
.\client.ps1 test
.\client.ps1 pack
.\client.ps1 smoke
.\scripts\installer.ps1
```

- `install` 按 [pm/lock.json](pm/lock.json) 校验并解压 Node 26.15.1 和 pnpm 12.15.0 到 `.tools`，使用冻结的 [pnpm-lock.yaml](pnpm-lock.yaml) 安装三个工作区项目。依赖缓存放在 `.cache` 中，工具路径在脚本退出时恢复。
- `build` 构建渲染进程、主进程和原生依赖。首次构建会准备平台相关二进制。
- `start` 运行构建结果。日常修改界面可用 `.\client.ps1 dev`，Vite 只绑定回环地址。未指定 Hermes 数据目录时，源码启动使用 `%LOCALAPPDATA%\HermesLight-Client`。
- `pack` 生成 `apps/desktop/release/win-unpacked/Hermes Light.exe` 和 `artifacts/` 下的可分发 .7z（LZMA2 固实压缩）。打包机需要 7-Zip，7z.exe 可放在 PATH 或安装在默认目录。客户端不再内置 Git。Windows 启动时检测可用的 Git，缺少时可选择打开官方下载页或稍后安装。
- `test` 覆盖 SSH、连接、Git 检测、账户和设置。`smoke` 启动临时的空白用户环境，检查远程模式与欢迎页。先运行 `build` 或 `pack`。
- `scripts/installer.ps1` 使用 Inno Setup 6 把 `pack` 的结果做成当前用户安装包。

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

## GitHub Actions 与上游更新

在该 fork 的 `hermes-light` 分支维护本项目，`main` 保留完整 Agent。只克隆前端可运行以下命令。

```powershell
git clone --single-branch --branch hermes-light https://github.com/LevonLu/hermes-agent.git hermes-light
```

- 推送到 `hermes-light` 或向它提交 PR 会运行 [前端工作流](.github/workflows/hermes-light.yml)，构建产物保留 7 天。普通推送不会发布公开版本。
- 每天北京时间 05:17，默认分支的 [Hermes Light 调度工作流](https://github.com/LevonLu/hermes-agent/actions/workflows/windows-desktop-installer.yml) 调用前端工作流。也可在 Actions 中选择该工作流，从 `main` 点击 Run workflow。调度器锁定可复用工作流的提交，改动工作流 YAML 后需要同步更新 `main` 的引用。每次都会检出当前 `hermes-light` 源码。
- 上游基线见 [package.json](package.json) 的 `upstream`。[同步脚本](scripts/ci/sync_light.py) 仅检查正式 Release，三方合并桌面、共享协议和已有的配套文件。独立工作区、依赖锁、发布脚本与后端不随整仓导入。已发布的相同版本会跳过每日构建。
- 冲突、桌面依赖变化或验证失败时保留线上版本。先在本地干净的临时分支复核上游差异并解决冲突，必要时更新依赖锁，同时更新两个 package.json 的版本和根清单的上游基线。推送并验证后，手动触发发布。已发布的 `light-vX.Y.Z` 标签不会被覆盖。
- Windows 构建通过类型检查、单元测试、归档校验和安装后启动验证后，发布任务核对 SHA-256，并以快进方式更新前端分支，发布安装包、便携包和校验文件。

上游 MIT 许可见 [LICENSE](LICENSE)。
