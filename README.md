# CC Desktop

把 Claude Code CLI 包成桌面 App（Electron + 官方 Agent SDK），**配置、认证、模型与供应商、会话全部直接复用 `~/.claude`**，不另存一份模型库、不需要本地模型名转换网关。

当前状态：**M2 已完成**（长驻多轮 + 排队发送、`/` 斜杠面板、`@` 文件引用、图片/PDF 附件、模型 / effort / 权限模式运行时切换；`npm run smoke`、`smoke:sessions`、`smoke:m2` 均通过）。决策记录见 `docs/PLAN.md` §10。

## 目录

| 路径 | 内容 |
|---|---|
| `docs/PLAN.md` | 可行性评估与实施规划（HTML 版：`docs/PLAN.html`） |
| `docs/DEV-ENV.md` | 本机开发环境清单与待配置项（HTML：`docs/DEV-ENV.html`） |
| `docs/CONVERSATION.md` | 立项过程会话记录（HTML：`docs/CONVERSATION.html`） |
| `tools/export-conversation.mjs` | 从 PI-Desktop 会话 JSONL 重新导出对话录（零依赖） |
| `tools/md2html.mjs` | Markdown → 带样式 HTML（需要 `marked`） |

## 核心结论速览

- 内核用 `@anthropic-ai/claude-agent-sdk`（0.3.352，自带 CLI 2.1.352）；桌面端只是 CLI 的宿主。
- 会话读写走官方 SDK 会话 API；模型列表读 `~/.claude/settings.json` 的 `modelPicker.options` + `env`，可选 `GET /v1/models`。
- 启动子进程时注入 `CLAUDE_CODE_ENTRYPOINT=cc-desktop` + `CLAUDE_AGENT_SDK_CLIENT_APP=cc-desktop/<version>`，让桌面端建的会话在终端 `/resume` 也看得见（实测可行）。
- 命名：`CC Desktop` / `cc-desktop` / appId `com.ccdesktop.app` / 可执行文件 `cc-desktop.exe`。

## 下一步（M0）

1. `git init` + `.gitignore`
2. `electron-vite` + React + TS 骨架，`electron-builder.yml`（NSIS）
3. 主进程接入 SDK：`query()` 流式 + `canUseTool` 权限 + 注入上述 env
4. 预检面板：`claude auth status`、CLI 版本、网关连通性
5. 验收：窗口里能流式对话，会话文件落在 `~/.claude/projects`，`entrypoint=cc-desktop`

## 快速开始

```powershell
cd C:\Users\Administrator\Documents\cc-desktop
npm install                 # 依赖；Electron 二进制走 npmmirror（ELECTRON_MIRROR）
npm run dev                 # 起开发模式窗口（electron-vite dev）
npm run build               # 产物：out/main、out/preload/index.mjs、out/renderer
npm run typecheck           # 主进程 + 渲染层类型检查
npm run smoke               # 无 GUI 冒烟：真实跑一轮对话并断言 entrypoint=cc-desktop
npm run smoke:sessions      # 无 GUI 集成：列表/回放/续聊/改名/分叉/归档/删除 20 项断言
npm run smoke:m2            # 无 GUI 集成：多轮/排队/运行时切换/附件 11 项断言
npm run dist:win            # NSIS 安装包（M4 才需要）
```

首次用 Electron 时若 `node_modules/electron/dist` 缺失（npm 11 的 allow-scripts 门禁会跳过 postinstall），执行：

```powershell
$env:ELECTRON_MIRROR='https://registry.npmmirror.com/-/binary/electron/'
node node_modules\electron\install.js
```

## M0 验证记录（2026-12-18）

| 检查 | 结果 |
|---|---|
| `tsc -p tsconfig.node.json` / `tsc -p tsconfig.json` | 均通过（0 error） |
| `electron-vite build` | 通过：`out/main/index.js` 17.5 kB、`out/preload/index.mjs` 1.0 kB、renderer 582 kB |
| `npm run smoke`（真实网关，真实一轮对话） | `SMOKE OK`：`init` 的 `model = deepseek/deepseek-flash[1m]`（= settings.json）、`tools=30`、`result=success`、回复「可用」、会话 `entrypoint=cc-desktop` |
| Electron 启动 | `electron .` 存活 12 s，无错误输出（只有已修掉的 `shell:true` 弃用告警） |

> 冒烟会在 `~/.claude/projects/C--Users-Administrator-Documents-cc-desktop-out-smoke-work/` 建会话，已用 SDK 的 `deleteSession` 清掉测试产物。

## M1 验证记录（2026-12-18）

`npm run smoke:sessions`（无 GUI 集成，走真实网关）**20 项断言全过**：

| 环节 | 断言 |
|---|---|
| 新建会话 | 有 `sessionId`，`result.isError=false` |
| 列表 | 项目按 cwd 归组（项目名 `m1-work`），能看到新会话与标题 |
| 回放历史 | `loadSessionItems()` 返回 user + assistant |
| 续聊 resume | `sessionId` 不变、result 成功、历史消息 2 → 4 |
| 改名 | `renameSessionTitle()` 成功，列表标题变为「M1 改名验证」 |
| 分叉 | 返回新 `sessionId`（与原不同），新旧会话都在列表 |
| 归档 | `archived` 在列表中可见，可取消归档 |
| 删除 | fork 与原会话都能删除并从列表消失 |

其他检查：

| 检查 | 结果 |
|---|---|
| `tsc` 双工程（node / web） | 0 error |
| `electron-vite build` | 通过（renderer 594 kB、css 9 kB） |
| Electron 启动（含新侧栏） | 存活 14 s，stderr 为空 |
| 真实会话库 | 清理前 114 条（其中 29 条是本项目验证在 scratch 目录产生的，已用 SDK `deleteSession` 删掉）→ 剩 85 条 / 10 个项目，都是你原有会话 |
| 交互 | `npm run dev` 的点击操作仍需你亲自验证（这里只能做无 GUI 检查） |

## M2 验证记录（2026-12-18）

`npm run smoke:m2`（无 GUI 集成，真实网关）**11 项断言全过**：

| 断言 | 结果 |
|---|---|
| 第一轮 / 第二轮都有 `result`（同一个 AgentHost 进程，不重启） | ✅ |
| `sessionId` 全程不变 | ✅ `9a8ed1ff…`（2 次 init） |
| `init` 带 `slash_commands` / `terminal_slash_commands` | ✅ 50 个 / 4 个 |
| 上一轮未结束时连发两条 → 两条都收到 `result`（排队） | ✅ results 2 → 4 |
| `setPermissionMode('acceptEdits')` → `mode-changed` | ✅ |
| `setEffort('low')` → `effort-changed` | ✅ |
| `setModel(<settings.model>)` → `model-changed` | ✅ |
| 带 1×1 PNG 附件发送 → 收到 `result` 且 `isError=false` | ✅ 模型确实接收了图片 |

实测发现的两点（已反映在实现里）：

- **每发一条用户消息，CLI 都会重新发一次 `system:init`**（不是每进程一次）；会话 id 不变，但 UI 不能假设 init 只出现一次，`slashCommands` 取最新一次。
- `setPermissionMode` / `setEffort` / `setModel` 都是 SDK 控制请求，只在流式输入（长驻）模式下可用 —— 正是本项目的形态。

其他检查：`tsc` 双工程 0 error；`electron-vite build` 通过（renderer 604 kB、css 10.9 kB）；`electron .` 存活 14 s、stderr 为空；测试会话已清理（`m2-work` 项目目录下 0 个会话文件）。

## 进度

- ✅ **M0**：工程骨架、SDK 接入、流式对话与权限回调、预检面板
- ✅ **M1**（2026-12-18）：侧栏项目/会话树（`listSessions` 分页 + `getSessionMessages` 回放 + 续聊）、改名 / 分叉 / 归档 / 删除、`~/.claude/projects` 文件监听自动刷新
- ✅ **M2**（2026-12-18）：长驻多轮 + 排队发送、`/` 斜杠面板（来自 init 的 `slash_commands`，剔除 `terminal_slash_commands`）、`@` 文件联想（本地递归搜索）、图片/PDF 附件（base64 内容块）、模型 / effort / 权限模式运行时切换
- ⏭ **M3**：权限弹窗三按钮（含 `updatedPermissions` 落盘）、工具卡片与 diff、子代理内嵌视图
- **M4**：主题/快捷键/通知、诊断中心、NSIS 打包与自动更新、性能（虚拟列表 + 增量解析）
