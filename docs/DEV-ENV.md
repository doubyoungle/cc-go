# CC Desktop 开发环境清单（本机实测，2026-12-18）

> 配套文档：[PLAN.md](./PLAN.md)（可行性与规划）、[PLAN.html](./PLAN.html)。
> 本文件的 HTML 版：[DEV-ENV.html](./DEV-ENV.html)。

---

## 1. 结论：本机已具备全部硬性依赖，只差 3 件事

**需要新增/配置**：

1. **两个镜像环境变量**（Electron 二进制、electron-builder 的 NSIS / winCodeSign 工具链）—— 本机 `api.github.com` 403，不设会卡在下载；
2. **git 提交身份 + `core.longpaths`** —— 现在 `git config --global user.name/email` 都是空，提交会失败；长路径未开；
3. （可选）开启 Windows 长路径、给 Defender 加排除目录提速。

**不需要**：Rust 工具链、MSVC Build Tools / Visual Studio、Python、手动装 NSIS、WSL —— 本项目没有需要编译的原生模块（`node-pty` 有 win32 预编译包，已实测能直接装上，而且它只用于测试，不进生产依赖）。

---

## 2. 本机已具备

| 组件 | 实测版本 | 位置 | 用途 |
|---|---|---|---|
| Node.js | **v24.19.0** | 已在 PATH | 满足 `electron-vite@6` 的 `^20.19.0 \|\| >=22.12.0` |
| npm | **11.17.0** | 已在 PATH | registry 已设为 `https://registry.npmmirror.com` |
| git | **2.56.1.windows.2** | 已在 PATH | 尚未配置提交身份；工作区还不是仓库 |
| VS Code | **1.150.0** | `C:\Program Files\Microsoft VS Code` | 编辑器；`code` 命令可用 |
| PowerShell | 5.1（默认）/ **pwsh 7.7.0** | 已装 | 构建脚本用 pwsh 7 更稳 |
| uv | 0.13.16 | 已在 PATH | 本项目基本用不到（无 Python 需求） |
| scoop | v0.6.0 | 已装 | 装别的东西时的首选；装应用记得用 `scoop-install` |
| Claude Code CLI | **2.1.348** | `scoop\shims\claude.exe` | 测试与验证用（另有 npm 全局 2.1.332，PATH 里 scoop 优先） |
| 已登录状态 | `loggedIn: true`（`oauth_token`） | `claude auth status` | 预检测试用 |
| C 盘可用空间 | **720 GB** | — | 够用（Electron 缓存 + 安装包约 1–2 GB） |
| 系统 | Windows 10 专业版 19045 | — | Electron 45 支持 Windows 10 1809+ |

---

## 3. 需要配置（复制即用）

```powershell
# 3.1 Electron / electron-builder 走 npmmirror 镜像（当前未设置）
[Environment]::SetEnvironmentVariable('ELECTRON_MIRROR', 'https://registry.npmmirror.com/-/binary/electron/', 'User')
[Environment]::SetEnvironmentVariable('ELECTRON_BUILDER_BINARIES_MIRROR', 'https://registry.npmmirror.com/-/binary/electron-builder-binaries/', 'User')
# 当前会话立即生效
$env:ELECTRON_MIRROR = 'https://registry.npmmirror.com/-/binary/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://registry.npmmirror.com/-/binary/electron-builder-binaries/'

# 3.2 git 提交身份（当前为空，不配就提交不了）
git config --global user.name  "你的名字"
git config --global user.email "you@example.com"
git config --global core.longpaths true

# 3.3（可选）Windows 长路径（当前 LongPathsEnabled = 0）
#     需要管理员 PowerShell：
#     Set-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem' -Name LongPathsEnabled -Value 1

# 3.4（可选）Defender 排除构建目录，明显提速
#     管理员 PowerShell：
#     Add-MpPreference -ExclusionPath "$env:USERPROFILE\Documents\cc-desktop"
#     Add-MpPreference -ExclusionPath "$env:LOCALAPPDATA\electron\Cache"
#     Add-MpPreference -ExclusionPath "$env:LOCALAPPDATA\electron-builder\Cache"
```

> 镜像环境变量是**新开的终端/VS Code 才继承**；设置完请重开终端（或至少设置 `$env:` 的当前会话变量）。

---

## 4. 镜像可达性（2026-12-18 实测全部 200）

| 地址 | 结果 |
|---|---|
| `https://registry.npmmirror.com/-/binary/electron/` | 200 |
| `https://registry.npmmirror.com/-/binary/electron/45.8.1/electron-v45.8.1-win32-x64.zip` | **200 · 151.2 MB** |
| `https://registry.npmmirror.com/-/binary/electron/45.8.1/SHASUMS256.txt` | 200 |
| `https://registry.npmmirror.com/-/binary/electron-builder-binaries/` | 200 |
| `https://registry.npmmirror.com/-/binary/electron-builder-binaries/nsis-3.0.4.1/nsis-3.0.4.1.7z` | **200 · 1.2 MB** |
| `https://registry.npmmirror.com/-/binary/electron-builder-binaries/winCodeSign-2.6.0/winCodeSign-2.6.0.7z` | **200 · 5.4 MB** |
| 注意 | 该镜像根目录下没有 `/nsis/`、`/winCodeSign/`（会 404）；正确路径是带版本号的子目录，electron-builder 会自己拼 |

---

## 5. 建议钉住的版本矩阵（npm 上当前最新 + 取舍）

| 包 | 最新 | M0 建议 | 说明 |
|---|---|---|---|
| `electron` | 45.8.1 | 45.8.1 | win32-x64 镜像已确认可取 |
| `electron-vite` | 6.0.0 | 6.0.0 | `engines.node ^20.19 \|\| >=22.12`（本机 24.19 ✅）；peer `vite ^6\|^7\|^8`、`@swc/core ^1` |
| `vite` | 8.4.4 | 8.4.4 | 与 electron-vite 6 匹配 |
| `electron-builder` | 26.18.0 | 26.18.0 | `engines.node >=14`；NSIS + winCodeSign 走上面的镜像 |
| `react` / `react-dom` | 19.3.1 | 19.3.1 | 渲染层 |
| `typescript` | 7.1.2 | **5.9.3**（或 6.0.3） | 7.x 是原生重写版，工具链兼容性未验证；先钉 5.9.3 降低风险 |
| `@anthropic-ai/claude-agent-sdk` | 0.3.352 | 0.3.352 | 与 CLI 2.1.352 配对，自带 win32-x64 二进制 |
| `vitest` | 5.1.2 | — | 单测（M0 起可选） |
| `@playwright/test` | 1.66.1 | — | E2E（M4 起可选，支持 Electron） |
| `electron-updater` | 6.8.11 | — | 自动更新（M4 再上） |
| `@quick-start/create-electron` | 1.0.31 | — | electron-vite 官方脚手架；M0 可参考但其模板我们会替换 |
| `node-pty` | 1.1.0 | — | 仅测试用（已验证可装）；不进生产依赖 |

---

## 6. 目录与路径（已迁移）

- **工程位置**：`C:\Users\Administrator\Documents\cc-desktop`（纯英文、无空格）。原先的 `Documents\Pi Desktop\Claude-desktop\docs` 已整体搬到这里，之后所有开发都在新目录进行。
- 当前 `LongPathsEnabled = 0`：`node_modules` 偶有超 260 字符路径的包，建议按 §3.3 打开，或至少 `git config --global core.longpaths true`。
- 仓库还未 `git init`，M0 第一步就建仓库（`.gitignore` 排除 `node_modules`、`out`、`dist`、`release`）。

### 6.1 仓库内已有内容

| 文件/目录 | 说明 |
|---|---|
| `docs/PLAN.md` · `docs/PLAN.html` | 可行性评估与实施规划（决策记录在 §10） |
| `docs/DEV-ENV.md` · `docs/DEV-ENV.html` | 本文件（开发环境清单） |
| `docs/CONVERSATION.md` · `docs/CONVERSATION.html` | 项目立项会话记录（PI-Desktop 会话导出） |
| `tools/export-conversation.mjs` | 把 PI-Desktop 会话 JSONL 导出为 `docs/CONVERSATION.md`；零依赖，`node tools/export-conversation.mjs [sessionId]` |
| `tools/md2html.mjs` | Markdown → 带样式 HTML（侧栏目录 / 暗色 / 打印）；`node tools/md2html.mjs <src.md> <dst.html> "<标题>"`，需要 `marked`（M0 的 devDependency 里加） |

---

## 7. 运行期（测试对话）依赖

| 项 | 现状 | 说明 |
|---|---|---|
| 本地网关 `http://127.0.0.1:3425` | **需保持运行** | 由 `settings.json` 的 `env.ANTHROPIC_BASE_URL` 指向；不跑只能开发 UI，无法验证真实对话 |
| `~/.claude/settings.json` | 存在（`model=deepseek/deepseek-flash[1m]`，`modelPicker` 1 项） | 模型/供应商唯一来源，应用只读复用 |
| Claude Code CLI | 2.1.348（scoop） | 测试用；应用默认用 SDK 自带 2.1.352，不冲突（见 PLAN §3.2） |
| 登录状态 | 已登录（`oauth_token`） | 预检面板读取 `claude auth status` |
| `claude --resume` 干扰 | 无 | 测试产生的会话都在 scratch 目录，不在用户项目里 |

---

## 8. M0 会写进仓库的环境相关文件

| 文件 | 内容要点 |
|---|---|
| `.npmrc` | `registry=https://registry.npmmirror.com`、`electron_mirror=https://registry.npmmirror.com/-/binary/electron/`、`electron_builder_binaries_mirror=https://registry.npmmirror.com/-/binary/electron-builder-binaries/`（环境变量最可靠，`.npmrc` 一并写上保证可复现） |
| `electron.vite.config.ts` | main / preload / renderer 三段配置 |
| `electron-builder.yml` | `appId: com.ccdesktop.app`、`productName: CC Desktop`、`artifactName: cc-desktop-${version}-setup.exe`、`win.target: nsis`、`directories.output: release`；自用可不签名 |
| `package.json` | `engines.node >= 22.12`、`scripts`: `dev` / `build` / `typecheck` / `test` / `dist:win` |
| `.gitignore` | `node_modules/`、`out/`、`dist/`、`release/`、`.npmrc`（若含私有信息则忽略；本项目无） |

---

## 9. 验收：5 条自检

```powershell
node -v                                    # 期望 v24.x
npm config get registry                    # 期望 https://registry.npmmirror.com
$env:ELECTRON_MIRROR                       # 期望镜像地址（重开终端后）
git config --global user.name              # 期望非空
Test-NetConnection 127.0.0.1 -Port 3425    # 期望 TcpTestSucceeded : True
```

另外 M0 第一天的冒烟目标（对应 PLAN §6「M0」）：`npm i electron` 能下载到 win32-x64 二进制 → `npm run dev` 起窗口 → 主进程里 `query()` 跑通一条对话 → 窗口里看到流式回答。
