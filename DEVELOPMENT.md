# CC Go

把 Claude Code CLI 包成桌面 App（Electron + 官方 Agent SDK），**配置、认证、模型与供应商、会话全部直接复用 `~/.claude`**，不另存一份模型库、不需要本地模型名转换网关。

**[下载 CC Go v0.1.1 · Windows x64](https://github.com/doubyoungle/cc-go/releases/tag/v0.1.1)**

本版支持编辑历史提问、重新生成回答和切换会话分支。也可在本机搜索历史、导出 HTML、查看文件 Diff 与本轮摘要，以及管理等待消息。安装包尚未签名，更新时请从 Releases 下载新版本。

## 构建与发布

使用 Node.js 22.12 以上版本和 npm。执行 `npm ci`、`npm run build` 后，可通过 `npm run check:branches` 在隔离环境中验证分叉。

[GitHub Actions](https://github.com/doubyoungle/cc-go/actions/workflows/release.yml) 支持手动构建。推送与项目版本一致的 `vX.Y.Z` 标签会自动发布 Windows x64 安装包和 SHA-256 校验文件。

## 编辑与分支

悬停在提问或回答上选择「编辑」或「重新生成」，确认后在新分支发送。第一轮从空会话开始，后续轮次保留提问之前的上下文。原会话仍可查看，工作目录不会回滚，历史附件需另行提供。通过聊天区顶部的来源和分支按钮切换。分叉会话在侧栏按父子层级缩进显示；关系优先从会话转录的 `forkedFrom` 读取（终端或其他入口创建的分叉也能识别），本地存储仅保留「编辑首条提问」这类没有转录标记的首轮分支记录。

## 文件差异与代码块

- 展开 Edit、MultiEdit 或 Write 卡片可切换统一与左右视图。优先使用当次工具结果里的补丁。历史回放只读匹配本机 JSONL 中的消息与工具 ID，无需原文件仍然存在。缺少补丁时仅显示替换片段或写入预览，行号相对于片段。失败的操作标为未应用。
- 点击路径打开本机当前文件，或选择 VS Code。脚本类文件优先走编辑器，避免直接执行。长差异可展开查看剩余行。
- 超过 40 行的代码块默认折叠。代码工具栏支持行号、换行、折叠、完整复制、另存为和全屏阅读。HTML 导出保留完整代码及高亮。
- 构建后运行 npm run check:developer 使用隔离数据检查两种视图、代码工具栏和保存结果。

### 本轮摘要与消息队列

- 点击「本轮摘要」查看文件、逐次 Diff、工具失败记录、识别到的测试与构建命令，以及可用的耗时和用量。行数按成功的 Edit、MultiEdit、Write 补丁累计。同一行多次修改会多次计入。历史耗时按消息时间估算。
- 等待消息保存在当前窗口内存中，支持拖动或箭头排序、编辑、移除、暂停和清空。编辑时暂缓发送，任务失败或中断后需手动继续。切换会话时若有任务会提示确认，退出应用不会保留队列。
- 构建后运行 npm run check:tasks 可在隔离窗口测试队列，不会向模型发送消息。

## 搜索与阅读

- Ctrl+K 在本机搜索项目、标题和已保存的用户及助手正文（含归档记录），不索引思考与工具输出。正文结果按会话汇总，显示匹配消息数。
- Ctrl+F 查找当前渲染出的正文，Enter / Shift+Enter 前后定位，Esc 关闭。右侧短线跳转到对应用户提问；悬停或键盘聚焦短线会显示该轮用户消息预览，移出、滚动或按 Esc 收起。
- Ctrl+P 打开最近会话。文本草稿和最近访问的会话 ID 保存在本机应用的 localStorage 中，开发服务器和安装版各自独立。附件只保留在当前窗口内。
- 在会话的「⋯」中选「导出 HTML」。默认导出已保存的提问及回复，包含提问目录、代码、公式与打印样式。工具结果为预览，思考和工具默认不导出。自动隐藏常见凭据不能保证完全脱敏，分享前请复核。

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
- 会话读写走官方 SDK 会话 API；模型列表读 `~/.claude/settings.json` 的 `modelPicker.options`、`model` 和 `env` 中的模型名，按完整名称去重，不请求供应商模型列表。默认优先使用 `model`，其次使用 `env.ANTHROPIC_MODEL`。
- 启动子进程时注入 `CLAUDE_CODE_ENTRYPOINT=cc-go` + `CLAUDE_AGENT_SDK_CLIENT_APP=cc-go/<version>`，让桌面端建的会话在终端 `/resume` 也看得见（实测可行）。
- 命名：`CC Go` / `cc-go` / appId `com.ccgo.app` / 可执行文件 `cc-go.exe`。

- 更名：2026-12-18 由 `CC Desktop` / `cc-desktop` 改为 `CC Go` / `cc-go`；更名前生成的会话在 `~/.claude/projects` 的 JSONL 里 `entrypoint` 仍是 `cc-desktop`（历史数据，不改写）。

## 快速开始

```powershell
cd cc-go
npm ci
npm run dev                 # 起开发模式窗口（electron-vite dev）
npm run build               # 产物：out/main、out/preload/index.mjs、out/renderer
npm run typecheck           # 主进程 + 渲染层类型检查
npm run smoke               # 无 GUI 冒烟：真实跑一轮对话并断言 entrypoint=cc-go
npm run smoke:sessions      # 无 GUI 集成：列表/回放/续聊/改名/分叉/归档/删除 20 项断言
npm run smoke:m2            # 无 GUI 集成：多轮/排队/运行时切换/附件 11 项断言
npm run smoke:m3            # 无 GUI 集成：权限建议 destinations / 总是允许 / 拒绝 / 子代理记录
npm run check:ui            # GUI 自检（CDP，先 npm run build）：标题栏/设置/项目菜单/边框/输入框/状态行/输入建议/主题/诊断，当前 48 项
npm run test:sync            # 会话分组回归（伪造 HOME）：正/反斜杠登记合并、开头被填 0 的 jsonl 仍归到正确项目
npm test                    # 无 GUI 回归（28 套）：test:sync / test:sessiontree / test:eventfilter / test:effort / test:delproj / test:delsess / test:bulkops / test:bulkselect / test:compactcore / test:compactmap / test:compactrows / test:restoresess / test:search / test:loadfallback / test:capabilities / test:updater / test:i18n / test:metrics / test:turnusage / test:thinking / test:hover / test:wheel / test:scopes / test:preview / test:toolbar / test:project-data / test:preview-user / check:md
npm run test:phase1         # 第一阶段无 GUI：SQLite 索引 / 增量同步 / 同步合并与接线 / FTS / 搜索排序与命中去重
npm run test:phase1:ui      # 第一阶段界面验收（先 npm run build；隐藏 Electron + 合成数据）
npm run icon                # 重新生成 build/icon.png、icon.ico、tray.png（零依赖）
npm run dist:win            # 图标 + 构建 + NSIS 安装包（产物在 release/）
```

`npm run dev` 的 dev server 固定绑 `127.0.0.1:5173`（`electron.vite.config.ts` 的 `renderer.server.host`）：Node 24 下 `localhost` 优先解析成 `::1`，而 Electron 走 IPv4 连 `localhost:5173` 会 `ERR_CONNECTION_REFUSED`。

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
| `npm run smoke`（真实网关，真实一轮对话） | `SMOKE OK`：`init` 的 `model = deepseek/deepseek-flash[1m]`（= settings.json）、`tools=30`、`result=success`、回复「可用」、会话 `entrypoint=cc-go` |
| Electron 启动 | `electron .` 存活 12 s，无错误输出（只有已修掉的 `shell:true` 弃用告警） |

> 冒烟会在 `~/.claude/projects/C--Users-Administrator-Documents-cc-go-out-smoke-work/` 建会话，已用 SDK 的 `deleteSession` 清掉测试产物。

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

## M3 验证记录（2026-12-18）

`npm run smoke:m3`（无 GUI 集成，真实网关）**10 项断言全过**：

| 断言 | 结果 |
|---|---|
| 权限弹窗被触发（Write），拿到 suggestions | ✅ `[{"destination":"session","type":"setMode"}]` |
| 「总是允许 + 指定 destination」后工具被放行 | ✅ `note.txt` 已创建 |
| 全新会话里「拒绝」→ 弹框仍触发、文件不被创建 | ✅ `denied.txt` 未创建 |
| `listSubagents(真实会话, {dir})` | ✅ 1 个 agent id |
| `getSubagentMessages` → ChatItem | ✅ 42 条（user 2 / assistant 10 / tool 30） |
| 测试会话清理（两个 host 各一条） | ✅ `deleteSession` 均 ok |

实测发现（重要，已写进 PLAN §2.1 第 16 条）：

- 默认模式下 `Write` 的 `canUseTool` **只给一条 `setMode/session` 建议**，不是 addRules —— 所以「总是允许」等价于「本会话后续自动接受编辑」，**不会**往 `~/.claude/settings.json` 写规则；只有 CLI 给得出 addRules 建议时才真正落盘到 `localSettings`/`projectSettings`/`userSettings`。UI 已按 `destination` 分组展示并回传选中的那一组。
- 子代理：`Options.forwardSubagentText: true` 把子代理的文本与工具调用以 `parent_tool_use_id` 转发出来（M3 已接到 Task 卡片内的嵌套时间线）；历史会话用 `listSubagents` / `getSubagentMessages` 按需加载（就是上面验证的那条路径）。

其他检查：`tsc` 双工程 0 error；`electron-vite build` 通过（renderer 619 kB、css 14.3 kB）；`electron .` 存活 14 s、stderr 为空。

## M4(UI) 验证记录（2026-12-18）

窗口改为无系统边框 + 自绘标题栏（仿 PI-Desktop）：`frame:false`、win32 `thickFrame:false`、`autoHideMenuBar:true`；标题栏高 46 px、整条 `-webkit-app-region: drag`，左侧两个 28 px 导航按钮（切换侧栏 / 新会话），右侧 120 px 窗口控制区（最小化 / 最大化-还原 / 关闭，关闭悬停红色）；IPC `window:control`（`getState`/`minimize`/`toggleMaximize`/`close`）+ 事件 `window:maximized`。

会话管理对齐 PI-Desktop / ChatGPT Desktop：会话行 hover 出「⋯」，点击「⋯」或右键弹菜单 → 重命名 / 从此处分叉（标题 `原标题 (branch)`）/ 归档·恢复 / 分隔线 / 删除；删除为行内两步「删除」→「确认删除（不可恢复）」，会话运行中禁止删除并提示「先停止正在运行的会话再删除」；菜单支持 Esc、点击外部、resize/blur 关闭且夹在视口内。侧栏头部新增「显示已归档 / 隐藏已归档」开关（默认隐藏，计数显示 `可见/总数`）。原顶栏的目录、模型、effort、权限控件收进聊天列顶部的 `.chat-toolbar`。

CDP 实测（`electron . --remote-debugging-port=9333` 后读取真实 DOM）：标题栏 46 px 且 `-webkit-app-region: drag`；3 个窗口控制按钮、`platform=win32`、`windowControl`/`onWindowMaximized` 存在；点导航按钮 → `main.layout.sidebar-collapsed` 且侧栏 `display:none`，再点恢复；展开首个项目 → 8 行会话 8 个「⋯」；右键 → `role=menu`，项为 重命名 / 从此处分叉 / 归档 / 删除；点删除 → 出现「确认删除（不可恢复）」；Esc 关闭；「⋯」菜单打开且完全在视口内，点外部关闭；归档开关文案在 显示已归档/隐藏已归档 间切换；`.chat-toolbar` 3 个下拉 + 目录/预检按钮；`.composer textarea` 存在。

检查：`npm run typecheck` 0 error；`npx electron-vite build` 通过（renderer 629 kB、css 17.8 kB）；`electron .` 存活 12 s（stderr 仅 Chromium GPU/磁盘缓存告警）；`smoke:sessions` 20 断言、`smoke:m3` 10 断言仍通过。

## M4 验证记录（2026-12-18）

交付内容：

| 项 | 实现 |
|---|---|
| 设置 | 应用自身设置落 `%APPDATA%\\cc-go\\settings.json`（`theme` / `notifications` / `minimizeToTray`），**不写** `~/.claude`；IPC `settings:get` / `settings:set`；`nativeTheme.themeSource` 同步原生层 |
| 主题 | auto / light / dark：`<html data-theme>` + CSS 变量，浅色覆盖背景/边框/文字/diff 颜色；标题栏与侧栏底栏都可切换 |
| 快捷键 | Ctrl+N 新会话、Ctrl+B 侧栏、Ctrl+K 全局搜索、Ctrl+P 最近会话、Ctrl+F 会话内查找、Ctrl+L 聚焦输入、Ctrl+. 中断（运行中）、Ctrl+D 诊断中心 |
| 托盘 | `build/tray.png`（dev 从 `build/`，打包从 `resources/`）；点击显示窗口；菜单 显示 CC Go / 新会话 / 诊断中心 / 退出 |
| 通知 | 回合结束且窗口未聚焦时 `window.cc.notify` → 主进程 `Notification`（受 `notifications` 开关控制，点击聚焦窗口） |
| 诊断中心 | 主进程环形缓冲（最近 200 条结构性事件 / 60 条 stderr 原文 / 20 条 API 错误）+ 环境版本、`claudeHome`、设置路径、会话；可 复制诊断报告 / 复制 `claude --resume <id>` / 刷新 / 清空；标题栏按钮、侧栏底栏、Ctrl+D 打开，Esc 或点遮罩关闭 |
| 性能 | `MessageRow` / `ToolCard` 用 `memo`；消息子项 `content-visibility: auto` + `contain-intrinsic-size: auto 72px`；滚动条离开底部后不再强制跟随（智能自动滚动） |
| 图标与打包 | `scripts/make-icon.mjs`（纯 Node + zlib，4×4 超采样）生成 `build/icon.png`(256) / `icon.ico`(256) / `tray.png`(32)；`electron-builder.yml` 增加 `win.icon` 与 `extraResources: tray.png` |
| 未做（留 M5） | 自动更新（需发布源）、i18n（中文硬编码）、真正虚拟列表（以 memo + content-visibility 替代）、代码签名 |

验证：

| 检查 | 结果 |
|---|---|
| `npm run typecheck` | node / web 双工程 0 error |
| `electron-vite build` | 通过：`out/main/index.js` 45.5 kB、`out/preload/index.mjs` 2.97 kB、renderer 645 kB、css 21.2 kB |
| `npm run check:ui`（dev，CDP 实测） | **19/19**：标题栏 46 px + drag、3 窗口按钮、Ctrl+B 折叠/展开、21 项目 8 会话、右键菜单 + Esc 关闭、主题 auto→dark→light→auto 且背景色变化、设置读回、侧栏底栏 4 按钮 + `v0.1.0`、诊断中心 3 tab + 4 动作 + 快照含 Electron/`settings.json`、Esc 关闭、Ctrl+D 开关、Ctrl+K 聚焦 `TEXTAREA`、通知/托盘开关持久化、`content-visibility=auto`、Ctrl+N 清空消息；stderr 可疑 0 |
| `CC_UI_EXE=release\\win-unpacked\\cc-go.exe npm run check:ui`（打包版） | 同样 **19/19** 通过 |
| 冒烟 | `smoke`（真实一轮、entrypoint=cc-go）、`smoke:sessions` 20、`smoke:m2` 11、`smoke:m3` 10 全过 |
| `npm run dist:win` | 成功：`release/cc-go-0.1.0-setup.exe` 238.32 MB、`.blockmap` 0.25 MB；`win-unpacked/resources/app.asar` 5.32 MB，`app.asar.unpacked/.../claude.exe` 与 `resources/tray.png` 均在；exe 元数据 ProductName=CC Go、FileVersion=0.1.0；**未做代码签名** |
| 打包版启动 | `release/win-unpacked/cc-go.exe --remote-debugging-port` 存活且 CDP 可连；渲染 `.titlebar` 存在、`sidebar-version=v0.1.0`、`getSettings()` 读回 `{theme:'auto',notifications:true,minimizeToTray:false}` |
| 设置文件 | `%APPDATA%\\cc-go\\settings.json` 实际内容 `{ "theme": "auto", "notifications": true, "minimizeToTray": false }` |
| 图标校验 | `icon.png` 四角透明、主体 `217,119,87`、字形纯白；`icon.ico` 头 `type=1,count=1,size=2155,offset=22`；Electron `nativeImage` 能读 `tray.png`(32→resize 16) 与 `icon.ico`(256) |

## M5 验证记录（2026-12-18）· 对话界面重排

目标：把对话区做成 PI-Desktop / ChatGPT Desktop 那种「一条主线」——没有右侧信息栏、没有顶部控件条、消息不带「你 / 助手 / 提示」标签、输入框是底部悬浮圆角壳。

| 区域 | 改动 |
|---|---|
| 布局 | 两栏：侧栏 268px + 对话区（`grid-template-columns: 268px minmax(0, 1fr)`）；删除右侧「预检 / 当前会话」`.side` 面板与顶部 `.chat-toolbar`；预检移到诊断中心的第 4 个 tab「预检」 |
| 对话流 | `.messages > .thread`：`width:100%; max-width:820px; margin:0 auto; padding:8px 32px 24px`（对齐 PI-Desktop `thread-content` 的限宽居中思路）；`min-height:100%` 让空状态垂直居中 |
| 消息 | 用户：右对齐气泡（圆角 `18px 18px 6px 18px`、背景 `--bubble`、最宽 78%）；助手：无头像无标签，正文 14.5px / 行高 1.75；思考折叠为 12.5px 胶囊；提示为 12px 浅底小条（error/warn 有色）；回合结算居中成 11.5px 圆角胶囊；`.row .tag` 全部移除 |
| 工具卡片 | 去掉外层标签，改为圆角 12px、边框 `--line-soft` 的紧凑卡；头部单行：折叠箭头 + `ToolName` mono 胶囊 + mono 摘要（省略）+ 状态（运行中 accent / 完成 muted / 失败 bad）；展开后是参数预览与结果；Task 子代理时间线仍在卡内 |
| 输入壳 | `.composer-stack`（`max-width:768px` 居中）→ `.composer-shell`：圆角 20px、`--composer-bg`、双层软阴影，`:focus-within` 加强并带 accent 边；内含附件 chip、无边框 textarea、工具行（＋附件、目录 chip、模型 / effort / 权限 3 个无边框下拉且权限按模式着色、中断按钮、圆形 accent 发送按钮）；壳下 11px 提示行 |
| 视觉 tokens | 半径刻度 8/10/12/16/20/24（对齐 PI-Desktop）；浅色主题同步重写 `--bubble` / `--composer-bg` / 阴影；diff 加减色在浅色下单独调过 |

CDP 实测（`npm run check:ui`，**25 项全过**，其中 6 项为本次新增）：

| 断言 | 实测值 |
|---|---|
| 无右栏 / 无顶部工具栏 / 无消息标签 | `noChatToolbar=true`、`noSidePanel=true`、`layoutChildren=2`、`.row .tag` 数 = 0 |
| 对话流限宽 820 且居中 | `max-width=820px`，实际宽 820px，左右间距（按 `clientWidth` 扣掉滚动条占位）相等 |
| 输入壳限宽 768、3 个下拉 + 发送按钮 | `max-width=768px`，实际宽 768px，3 个 select，`.send-btn` 存在 |
| 真实会话消息渲染 | 打开首条会话得到 user 6 / assistant 20 / tool 44；用户气泡 `rightGap=0`、`borderTopLeftRadius=18px` |
| 工具卡片 | 宽 756（820 − 2×32 内边距）、头部高 34px、圆角 12px |
| 诊断中心 | 4 个 tab（最近事件 / stderr / API 错误 / 预检），预检页显示 `设置文件 …/settings.json` |

检查：`npm run typecheck` 0 error；`electron-vite build` 通过（renderer 646 kB、css 27.1 kB）；dev 与打包版 `check:ui` 均 25/25、stderr 可疑 0。截图在 `%USERPROFILE%\.pi-desktop\scratch\34c13173-d567-40ed-a7c6-57dc13c686c9\shots\`（chat-dark.png / chat-light.png / empty-dark.png / gallery.html）。
## M5.1 验证记录（2026-12-18）· 助手消息 Markdown 渲染

此前助手消息是 `white-space: pre-wrap` 的纯文本（`code`、`## 标题`、表格都按原文显示）。现在改为真实 Markdown 渲染：

| 项 | 实现 |
|---|---|
| 渲染器 | `react-markdown` 10 + `remark-gfm` 4（表格 / 任务列表 / 删除线 / 自动链接）+ `rehype-highlight` 7（highlight.js 代码高亮，`detect: true`、`ignoreMissing: true`） |
| 组件 | 新增 `src/renderer/src/Markdown.tsx`（`memo`，流式增量也实时渲染）；代码块外包 `.code-block`：头部 = 语言标签（取 `language-xxx`）+ 复制按钮（`navigator.clipboard`）；`table` 包 `.md-table-wrap` 支持横向滚动 |
| 外链 | Markdown 里的 `<a>` 不导航应用窗口：`preventDefault` → IPC `app:openExternal` → `shell.openExternal`（仅 `http(s):` / `mailto:`） |
| 样式 | 新增 `src/renderer/src/markdown.css`（由 `Markdown.tsx` 引入）：标题 / 段落 / 列表 / 任务列表 checkbox / 引用 / 表格 / 行内代码 / 链接 / 图片 / 代码块 / hljs token 配色，深色 + 浅色两套 |
| 用户消息 | 仍为纯文本气泡（不渲染 Markdown） |
| 依赖 | 均在 devDependencies（Vite 打进 renderer，不进 app 的 dependencies）：`react-markdown ^10.1.0`、`remark-gfm ^4.0.1`、`rehype-highlight ^7.0.2`；renderer 包 646 kB → 1,547 kB |

验证：

| 检查 | 结果 |
|---|---|
| `npm run check:md`（新增，无 GUI） | **16/16**：esbuild 打包 `Markdown.tsx` + `react-dom/server` 渲染 GFM 样例，断言 h1/h2、`<strong>/<em>/<del>`、行内 `<code>`、`<a href>`、嵌套 `<ul>`、`<ol>`、任务列表 checkbox、`<blockquote>`、`<table>/<th>/<td>`、代码块语言标签、复制按钮、`hljs-*` token、`<hr>`、`<img>`、无围栏泄漏、纯文本也走 `<p>` |
| `npm run check:ui`（dev，28 项） | 新增 3 项全过：真实会话 `.md` 块 9、标题 20、段落 44、列表 9、表格 2、链接 6、加粗 20、行内代码 42、代码块 6 / hljs 6、代码头 `text复制`、无源码围栏 / `## ` 泄漏；用户气泡无 `.md` |
| `check:ui`（打包版） | 同样 **28/28** 通过 |
| `npm run typecheck` | 0 error |
| `electron-vite build` | 通过：renderer 1,547.56 kB、css 34.00 kB；`out/` 全部文件无 NUL |
| NSIS | 重打 `release/cc-go-0.1.0-setup.exe`（含本次渲染器） |
| 截图 | `scratch/.../shots/` 三张已重抓（现在能看到渲染后的标题、列表、表格、代码块高亮） |

顺带处理的两件事：
- 编辑工具把 `src/renderer/src/styles.css` 整文件写成了 NUL 字节（第二次发生，上一次是 `out/renderer/index.html`），导致样式完全失效；已用 git 恢复，并把 Markdown 样式放进独立 `markdown.css` 不再动大文件。`check:ui` 开头新增守卫：构建产物含 NUL 字节立即失败。
- `check:ui` 的通知 / 托盘开关断言改为按原始值恢复（不再假设默认 true/false）。

## M5.2 验证记录（2026-12-18）· 数学公式（KaTeX）

助手消息里的 `$E = mc^2$`、`$$...$$` 现在渲染成真正的公式，不再按源码显示：

| 项 | 实现 |
|---|---|
| 依赖 | `remark-math ^6.0.0`、`rehype-katex ^7.0.1`、`katex 0.16.47`（devDependencies，Vite 打进 renderer）。`katex` 显式锁 0.16.47 与 rehype-katex 的 `^0.16` 对齐，否则会装两份实例、样式与渲染版本错配 |
| 语法 | 行内 `$...$`、块级 `$$...$$`，以及 ` ```math ` 围栏；`strict: 'ignore'` 不往控制台刷 KaTeX 警告 |
| 容错 | 公式写错时 rehype-katex 回退成 `.katex-error`（带 `title` 报错原因），不会中断整条消息渲染 |
| 金额不误判 | `remark-math` 默认把任何 `$...$` 当公式，正文里的 `$5 和 $10`、`$19.99 每人` 会被吃掉。加了一个 remark 插件：把「以数字开头且含空白 / 中日韩字符」的行内公式还原成原文（`$2+2$`、`$x^2$` 不受影响） |
| 字体 | KaTeX 自带 woff2 / woff / ttf 三套共 60 个文件（1.07 MB）；Chromium 只要 woff2。`electron.vite.config.ts` 新增 `katexWoff2Only` 构建插件，去掉 `@font-face` 里的 woff / ttf 兜底项 → 只剩 19 个 woff2（256 kB） |
| 样式 | `markdown.css` 追加 `.md .katex`（字号 1.06em、继承 `--fg`）、`.md .katex-display`（`overflow-x: auto` 防长公式溢出）、`.md .katex-error`（等宽 + 红色） |
| CSP | `src/renderer/index.html` 的 CSP 一行未改；字体作为同源资源被 `default-src 'self'` 放行（`check:ui` 在真实窗口里验证过） |

验证：

| 检查 | 结果 |
|---|---|
| `npm run check:md`（无 GUI） | **20/20**，新增 4 项：行内公式产出 `class="katex"` + `<annotation>E = mc^2</annotation>`；块级公式产出 `.katex-display` 且保留 `\int_0^1 x^2` 源码；错误公式产出 `.katex-error` 不抛异常；`$5 和 $10` 原文保留且未进 `<annotation>` |
| `npm run check:ui`（dev，30 项） | 新增 2 项通过：`katexFaces=20`；`document.fonts.load('1em KaTeX_Main')` 返回 1；`.katex` 的 computed `font-family` = `KaTeX_Main, "Times New Roman", serif`；`.katex-display` 为 `block`。都在真实 Electron 窗口里测，等价于确认字体在 `file://` / asar 下可达 |
| `check:ui`（打包版） | **30/30** |
| `npm run typecheck` | 0 error |
| 构建 | renderer js 2,083.84 kB（KaTeX 约 0.28 MB）、css 60.99 kB（+26.99 kB）、19 个 woff2（256 kB）；renderer 目录合计 2.40 MB |
| NSIS | 重打 `release/cc-go-0.1.0-setup.exe`（238.8 MiB，比上一版 +0.5 MiB；省掉的 woff / ttf 抵掉一部分） |
| 截图 | `scratch/.../shots/math-dark.png`、`math-light.png`（行内公式、积分、矩阵、求和、`\text{面积}`、金额不误判、错误公式兜底） |

顺带处理：
- `check:ui` 的 NUL 守卫此前会把字体等二进制产物误判为损坏，改为只扫文本产物（`.html/.css/.js/.mjs/.cjs/.json/.map/.svg`）。

## M5.3 验证记录（2026-12-18）· 项目右键菜单（1:1 复刻 PI-Desktop）

左侧项目之前只能点击展开，既不能删也不能管理。做法不是自己发明菜单，而是把 PI-Desktop 的 `project.openActions` 原样搬过来——从它打包好的 renderer 里抓出菜单构造代码与 zh-CN 文案表，逐项对齐：

| PI-Desktop 菜单项（i18n key） | 本应用实现 |
|---|---|
| 打开文件夹（`project.openFolder`） | `shell.openPath(项目 cwd)`，在系统资源管理器里打开 |
| 编辑项目（`project.edit`） | 「编辑项目」对话框：显示名称别名（存应用设置 `projectAliases`，留空恢复文件夹名）+ 只读项目文件夹路径 + 「打开」按钮 |
| 置顶项目 / 取消置顶（`project.pin` / `project.unpin`） | 应用设置 `pinnedProjects`，置顶的项目排最前并显示图钉 |
| 归档项目 / 恢复项目（`project.archive` / `project.restore`） | 应用设置 `archivedProjects`，默认隐藏；侧栏顶部「显示已归档」可显示（带「已归档」标签） |
| 复制 ▸ 复制项目名称 / 复制项目路径（`project.copyName` / `project.copyPath`） | 二级子菜单，`clipboard.writeText`（IPC `app:copyText`） |
| 危险操作 ▸ 删除项目（`project.delete`） | 二级子菜单 → 沿用 PI 原文案的确认对话框（见下） |
| （项目行悬停按钮 `projectNewTask`） | 项目行悬停出现 ＋ → 在该项目里新建会话 |

**没复刻**：PI-Desktop 的 `Git ▸` 子菜单。它来自 PI-Desktop 的「会话 worktree」机制（每个会话有自己的 git 分支，可合并 / 从项目同步），CC Go 没有这一层，留个空菜单没有意义。

删除项目确认对话框（文案与 PI-Desktop 一致）：

- 标题「删除项目」+ `项目名 · 路径`
- 「将永久删除 {name}，此操作无法撤销。」
- 「{N} 个会话及其对话记录将被永久删除。」（红条）
- 有会话在跑时追加「该项目中还有 {N} 个会话正在运行，删除项目会将其停止。」，确认按钮变为「停止任务并删除」
- 「磁盘上的文件夹不会被删除。」
- 附注：同时从 `~/.claude.json` 移除该项目记录，原文件备份在 `%APPDATA%\cc-go\backups`
- 按钮：取消 / 删除项目；Esc 关闭

删除项目在磁盘上做什么：

1. 删除 `~/.claude/projects/<编码后的 cwd>` 整个目录（会话 jsonl + 子目录 + memory）。**归属按 jsonl 里的 `cwd` 校验**而不是靠目录名猜——`C:\fake\x` 与 `C:\fake_x` 编码后同名，靠猜会误删；且只允许删 `~/.claude/projects` 之内的路径。
2. 从 `~/.claude.json` 的 `projects` 里移除该项目：先把原文件备份到 `%APPDATA%\cc-go\backups\claude-json-<时间戳>.bak.json`，再写临时文件 + 原子 rename，2 空格缩进与原文件一致。
3. **不删**项目在磁盘上的源码目录。

验证：

| 检查 | 结果 |
|---|---|
| `npm run test:delproj`（新增，无 GUI） | **9/9**：临时 HOME 夹具（完全不碰真实 `~/.claude`）——计数（2 会话 / 1 目录 / 注册项已移除）、目录含 memory 被删、其它项目不受影响、`~/.claude.json` 只删目标键且缩进不变、备份文件等于原文件、编码冲突时不误删他人目录、未知项目零副作用 |
| `npm run check:ui`（dev，34 项） | 新增 4 项全过：菜单项序列 = 打开文件夹 / 编辑项目 / 置顶项目 / 归档项目 / 复制 / 危险操作；二级 = 复制项目名称 · 复制项目路径、删除项目；删除框文案 + 按钮 + Esc 关闭（只验证不点确认）；编辑项目对话框（标题 / 路径 / 值 / 按钮 + Esc 关闭） |
| `check:ui`（打包版） | **34/34** |
| `npm run typecheck` | 0 error |
| NSIS | 重打 `release/cc-go-0.1.0-setup.exe` |
| 截图 | `scratch/.../shots/project-menu-dark.png`、`project-delete-dialog-dark.png` |

新增与改动的文件：

- 新：`src/renderer/src/ProjectRow.tsx`、`ProjectDialogs.tsx`、`project.css`、`scripts/test-delete-project.mjs`
- 改：`src/shared/types.ts`（`AppSettings` 加 3 个字段、`CcApi` 加 `deleteProject` / `openPath` / `copyText`）、`src/main/sessions.ts`（`deleteProjectByCwd`）、`src/main/index.ts`（3 个 IPC）、`src/main/settings.ts`（新字段校验）、`src/preload/index.ts`、`src/renderer/src/App.tsx`、`scripts/check-ui.mjs`

## M5.4 验证记录（2026-12-18）· 窗口边框分隔线

无边框窗口（`frame:false` + win32 `thickFrame:false`）在纯黑或纯白桌面上会和背景融在一起，看不出边界。加一条 1px 的窗口边框：

| 项 | 实现 |
|---|---|
| 元素 | `App.tsx` 末尾渲染 `<div className="window-border" aria-hidden="true" />`：`position: fixed; inset: 0; z-index: 200; border: 1px solid var(--window-border); pointer-events: none` |
| 为什么用独立浮层而不是给 `.app` 加 `box-shadow: inset` | 内阴影画在子元素下面，会被 `.titlebar` / `.sidebar` 这些铺满边缘的背景盖掉；独立浮层 + 高 z-index 才能盖在所有内容之上（含模态框） |
| `pointer-events: none` | 不影响标题栏 `-webkit-app-region: drag` 的拖拽 / 双击最大化，也不挡边缘点击 |
| 颜色 | 新 token `--window-border`：深色 `#3a4354`（对 `#0f1115` 底有明显界线，纯黑桌面上也看得见）、浅色 `#c3cad4`（纯白桌面上看得见），切主题跟着变 |
| 高分屏 | 125% 缩放下 Chromium 把 1px 吸附为 1 个物理像素，computed 值是 `0.8px`（本机实测 `devicePixelRatio=1.25`） |
| 最大化 | 保持同一条线（贴在屏幕边缘），没有为最大化单独隐藏 |

验证：

| 检查 | 结果 |
|---|---|
| `npm run check:ui`（dev，36 项） | 新增 2 项通过：`.window-border` 存在、边框 `solid`、颜色非透明、`pointer-events: none`、`z-index: 200`、矩形正好覆盖整个视口；深 / 浅主题下 `--window-border` 不同 |
| `check:ui`（打包版） | **36/36** |
| `npm run typecheck` | 0 error |
| 截图 | `scratch/.../shots/window-border-dark.png`（边框 `rgb(58,67,84)`）、`window-border-light.png`（`rgb(195,202,212)`） |
| 设置未被污染 | 截图脚本只改 DOM 的 `data-theme` 做对比，`%APPDATA%\cc-go\settings.json` 仍是 `theme: auto` |

改动的文件：`src/renderer/src/styles.css`（两个主题的 `--window-border` + `.window-border` 规则）、`src/renderer/src/App.tsx`（一行浮层）、`scripts/check-ui.mjs`（+2 项断言）。

## M5.5 验证记录（2026-12-18）· 高 DPI 边框修复 + Windows 原生阴影

M5.4 的边框只看到左、上两条。用 DPI-aware 屏幕抓取定位到根因，顺手把 Windows 原生窗口阴影补齐：

**根因（实测）**

| 观察 | 数值 |
|---|---|
| Windows 缩放 | 125%（`devicePixelRatio = 1.25`） |
| 客户区物理尺寸（DPI-aware `GetClientRect`） | 1477 × 1027 |
| 网页视口（`.window-border` 的 `getBoundingClientRect`） | 1182.4 × 822.4 CSS = **1478 × 1028** 物理像素 |
| 屏幕抓取客户区四边像素 | 左 / 上 = `195,202,212`（边框色）；右 / 下 = `255,255,255`（背景色） |

内容比客户区多 1 个物理像素：Chromium 把客户区物理像素换算成 CSS 像素时**向上取整**（1477 ÷ 1.25 = 1181.6 → 1182 CSS → 1478 px），多出来的那一列正好是最外圈的 1px 边框，于是右侧、底部的边线被裁掉；左侧和顶部从 0 开始所以完好。

**修复**

| 项 | 做法 |
|---|---|
| 尺寸对齐 | `createWindow()` 算出缩放比的有理数分母 `denom`（125% = 5/4 → 4；150% = 3/2 → 2），`alignDip()` 把内容尺寸向上取到 `denom` 的整数倍：1180 → **1184**、820 → **824** → `DIP × 缩放比` 是整数物理像素（1184 × 1.25 = 1480），Chromium 没有取整余量 |
| `useContentSize: true` | 让 `width/height` 指网页内容区；否则非客户区的不可见拖边边距（125% 下左右各约 9px、底部约 9px）会把内容尺寸再次顶出整数网格 |
| 兜底再校一次 | `ready-to-show` 按 `getContentSize()` 实际值再对齐（Windows 会按边框微调请求值）；`resized`（拖边缩放结束）也校一次，松手后最多挪 0–3 DIP |
| 修完实测 | 客户区 1480 × 1030，视口 1184 × 824 CSS（`getBoundingClientRect` 正好 1184.0），四边屏幕像素全部是边框色 |

**Windows 原生窗口阴影**

`electron.d.ts` 里 `thickFrame` 的说明写着：设为 `false` 会 *"remove window shadow and window animations, and disable window resizing via dragging the window edges"*。M4 当时为了“无边框”把它关掉了，结果既没有阴影也不能拖边缩放。现在：

- 去掉 `thickFrame: false`（保留默认 `true` → `WS_THICKFRAME`），显式 `hasShadow: true`；
- 实测窗口样式 `0x14C70000`（`thickFrame: true`），窗口外四边出现由深到浅的阴影渐变（顶 227→253→255、左 250→255、右 251→255、底 248→255）；
- 附带恢复：**拖窗口边缘缩放**、最小化 / 还原动画、Win+方向键贴边；
- 标题栏仍自绘（`frame: false` + 46 px 拖拽条），实测双击标题栏可最大化（`IsZoomed` False → True）；
- 那圈不可见拖动边框（左右各 9px、底部 9px）就是拖边缩放的命中区，由 Windows 处理，不覆盖我们的 CSS 边框。

验证：

| 检查 | 结果 |
|---|---|
| 屏幕像素（DPI-aware `CopyFromScreen`） | 客户区 1480 × 1030；四边最外像素都是边框色（浅色 `195,202,212` / 深色 `58,67,84`） |
| CDP 内容截图 | 1480 × 1030，`getBoundingClientRect` = `[0, 0, 1184, 824]`，与客户区严格相等 |
| 窗口样式 | `GetWindowLong(GWL_STYLE)` = `0x14C70000`，`WS_THICKFRAME` ✓；双击标题栏 `IsZoomed` False → True |
| 阴影 | 窗口外 1/2/3/5/8/12/20/40 px 处采样到渐变（越远越接近桌面底色） |
| `npm run check:ui`（dev / 打包版） | **36/36**（DOM 断言不变，`covers: true` 仍成立） |
| `npm run typecheck` | 0 error |
| 截图 | `scratch/.../shots/window-screen.png`（整屏，含阴影与四边边框） |

改动文件：`src/main/index.ts`（`denom` / `alignDip` / `alignContent`、`useContentSize`、恢复 `thickFrame`、`hasShadow`）。渲染层与样式在 M5.4 已定稿，本次未改。

## M5.6 验证记录（2026-12-18）· 设置按钮与设置浮窗

标题栏右侧新增齿轮按钮（`title="设置 (Ctrl+,)"`），`Ctrl+,` 也能开合；浮窗照 PI-Desktop 的设置窗口：左侧 7 个分类导航 + 右侧内容，`role=dialog`，Esc / 点遮罩关闭，尺寸 820 × 560。

| 分类 | 选项 | 读写位置 |
|---|---|---|
| 通用 | 主题（跟随系统 / 深色 / 浅色）、回合结束通知、关闭窗口时最小化到托盘 | 应用设置，即时生效并持久化 |
| 对话 | 发送键：Enter 发送 / Ctrl+Enter 发送（Enter 换行） | 应用设置 `sendKey`，输入框按此判定（带 IME 组合态保护） |
| 侧栏与项目 | 显示已归档的会话与项目（持久化，与侧栏按钮同步）；置顶 / 归档 / 别名计数（只读，去项目右键菜单改） | 应用设置 `showArchived` |
| 快捷键 | 9 条只读参考（Ctrl+N / B / K / . / D / ,、Enter、Shift+Enter、Esc） | — |
| 模型与供应商 | 设置文件、默认模型、供应商 baseURL、认证方式、模型列表条数、CLI 版本（**全部只读**） | 来自 `~/.claude/settings.json` 的预检快照 |
| 路径与数据 | 应用设置文件（打开目录）、Claude 配置目录（打开目录）、清空诊断缓冲 | 设置 / 诊断 IPC |
| 关于 | 版本、Electron / Chromium / Node / 平台、GitHub 仓库链接 | 诊断快照 / 预检 |

刻意没放的几项：

- 界面缩放（`zoomFactor`）：125% 缩放下改缩放会让 CSS 视口重新变成小数，M5.5 刚修好的「右侧 / 底部边框被裁」会复发，得先把 `denom` 对齐改成按 `zoom × scale` 算，不在这版硬塞。
- 代理 / 网络：要 `session.setProxy`，会影响网关请求，没验证过。
- i18n / 自动更新 / 自定义快捷键：能力还不存在，不放空开关。

验证：

| 检查 | 结果 |
|---|---|
| `npm run check:ui`（dev，40 项） | 新增 4 项通过：标题栏 3 按钮（诊断 / 主题 / 设置）；设置浮窗 `role=dialog` + 左导航 7 分类 + Esc 关闭；通用 tab 开关即时生效并持久化可还原；快捷键表 9 条 + 关于页含 `CC Go` / `Electron`；`Ctrl+,` 开合浮窗 |
| `check:ui`（打包版） | **40/40** |
| `npm run typecheck` | 0 error |
| 截图 | `scratch/.../shots/settings-dark.png`（通用页）、`settings-provider-light.png`（模型与供应商页） |
| 顺带修复 | `check-ui.mjs` 里两处 `replace(/\s+/g, ' ')` 写在模板字符串中被解析成 `/s+/g`（把字母 s 换成空格），改为 `\\s+` |

新增 / 改动：`src/renderer/src/SettingsDialog.tsx`、`settings.css`（新）；`TitleBar.tsx`（齿轮按钮 + `onOpenSettings`）、`App.tsx`（`settingsOpen` / `snapshot`、Ctrl+,、发送键判定、`showArchived` 持久化）、`src/shared/types.ts` 与 `src/main/settings.ts`（`showArchived`、`sendKey`）。

## M5.7 验证记录· 输入框改 PI-Desktop 风格 + 状态行 + 输入建议

输入框从「3 个原生 `<select>` + 一行提示」改成 PI-Desktop 的形态：

| 位置 | 内容 |
|---|---|
| 左下角 | 附件 ＋、工作目录芯片、**权限芯片**（彩色圆点 + 短标签，点开 6 档模式菜单，当前项打 ✓） |
| 右下角 | **模型 + 思考强度合并芯片**（模型名 + 推理等级徽标），点开弹出面板：顶部搜索筛选、按来源分组的模型列表（`settings.json 的 modelPicker` / settings.json 的 env / 当前默认，带 `ctx` 徽标与 ✓）、底部「思考强度」分格滑块（低 / 中 / 高 / 极高 / 最高 = `low/medium/high/xhigh/max`，档位跟随模型能力） |
| 输入框 | 空输入时显示历史提词的**占位建议**（`Tab 接受 · Esc 忽略` + `‹1/N›` 候选，`↑` / `↓` 翻候选）；输入中显示**幽灵补全**（已输入部分透明，补全后缀变淡） |
| 输入框下方 | **状态行**：SVG 环 + 百分比 + `上下文 X% · N/M tokens` + `生成速度 N tokens/s`（有费用时附本轮费用），点击展开用量详情（上下文用量 / 输入 / 输出 / 缓存读取 / 缓存写入 / 生成速度 / 本轮耗时 / 轮次 · 费用） |

数据来源（全部从 SDK 事件推导，不额外发请求）：

- `src/main/agent.ts`：assistant 消息的 `message.usage` → `usage` 事件（`inputTokens` / `outputTokens` / `cacheReadTokens` / `cacheWriteTokens` / `contextTokens`，其中 `contextTokens = input + cache_read + cache_creation`）；`result` 的 `usage` + `modelUsage[].contextWindow` + `duration_ms` / `total_cost_usd` / `num_turns` 再发一条 `usage`，渲染层据此算整轮吞吐（`outputTokens / duration`）。
- 流式期间用 `text-delta` 累计字符数 ÷ 3 估算实时速度并标「≈」，回合结束后换回 `result` 的精确吞吐。
- 输入建议候选 = 应用设置新增的 `promptHistory`（最近 40 条，发送时自动记录）；输入 `/` 时并入 init 拿到的斜杠命令。只写 `%APPDATA%\cc-go\settings.json`，不碰 `~/.claude`。

键盘：`Tab` / `→`（光标在行尾）采纳建议，`Esc` 忽略，空输入 `↑` / `↓` 翻候选；斜杠 / `@` 面板仍优先于建议；IME 组合态一律不拦截。

验证：

| 检查 | 结果 |
|---|---|
| `npm run typecheck` | 0 error |
| `npm run check:ui`（dev，50 项） | 输入框相关 11 项（M5.7 时期）：无原生 select + 两个芯片；模型面板（搜索框 / 分组 / 15 个模型 / 勾选 1）；模型面板点选模型后保持打开 + `Esc` 关闭 + 点外部关闭；思考强度 5 档 + 滑块 `aria-label`；权限菜单 6 档 + 勾选 + 关闭；状态行含环 / `上下文` / `生成速度`；详情面板含上下文窗口 / 输入 / 输出 / 缓存 / 速度 / 耗时；「无事件时不显示占位建议 / 幽灵补全」「设置里不再有 `promptHistory`」（原占位建议 / 幽灵补全 / `→`·`Tab` 采纳 / `Esc` 忽略 4 项随输入建议改为 Claude Code 自带提示而移除） |
| `check:ui`（打包版） | 上次打包时 52/52（M5.7 时期），输入建议改动后只在 dev 跑过 50/50 |
| usage 事件实测（`AgentHost` 直连一次真实回合） | 3 条 `usage`：`contextTokens=21165`；`result` 那条带 `contextWindow=4194304`、`durationMs=851`、`outputTokens=81`、`costUsd=0.10785`、`numTurns=1`（→ 约 95 tokens/s） |
| 幽灵补全对齐（CDP computed style） | 镜像层与 textarea 字体 / 字号 / 行高（`14px/22.4px`）/ 内边距（`13px 16px 4px`）/ 字重一致，矩形同为 `766×62` 且位置重合 |
| 几何自检（CDP） | 工具栏单行 `46px`、两个芯片都在工具栏内且不溢出、状态行在输入壳下方 28px 且在视口内、模型面板 `320×346` / 权限菜单 `220×221` / 用量详情 `320×278` 都完全在视口内 |
| 其他脚本 | `npm run smoke` / `smoke:sessions` / `smoke:m2` / `smoke:m3` 全过 |
| 截图 | `scratch/.../shots/composer-suggestion-dark.png`、`composer-model-menu-dark.png`、`composer-perm-menu-dark.png`、`composer-ghost-dark.png`、`composer-light.png`、`composer-model-menu-light.png` |

新增 / 改动：`src/renderer/src/ComposerControls.tsx` + `composer.css`（新：`ModelThinkingChip` / `ThinkingSlider` / `PermissionChip` / `ContextStatusLine`）；`App.tsx`（`usage` 事件与流式字符计数、输入建议派生 + 键盘处理、状态行与芯片接线）；`src/main/agent.ts`（`usage` 发射）；`src/shared/types.ts` 与 `src/main/settings.ts`（`usage` 事件类型、`promptHistory`）；`scripts/check-ui.mjs`（+10 断言；另把 Markdown 会话断言改成自动挑含代码块的会话，避免因数据不同误报）。

事故记录：编辑工具第 3 次把大文件写成 NUL（本次是 `App.tsx`，58253 字节全 0）→ `git checkout -- src/renderer/src/App.tsx` 恢复后改用每次十几行的小步 `Edit` 重做，随后 `typecheck` / 构建 / `check:ui` 全部通过。

## 进度

- ✅ **M0**：工程骨架、SDK 接入、流式对话与权限回调、预检面板
- ✅ **M1**（2026-12-18）：侧栏项目/会话树（`listSessions` 分页 + `getSessionMessages` 回放 + 续聊）、改名 / 分叉 / 归档 / 删除、`~/.claude/projects` 文件监听自动刷新
- ✅ **M2**（2026-12-18）：长驻多轮 + 排队发送、`/` 斜杠面板（来自 init 的 `slash_commands`，剔除 `terminal_slash_commands`）、`@` 文件联想（本地递归搜索）、图片/PDF 附件（base64 内容块）、模型 / effort / 权限模式运行时切换
- ✅ **M3**（2026-12-18）：按工具渲染的卡片（Edit/MultiEdit 行级 diff、Write 新增行、Bash/PowerShell 命令条、Task 子代理嵌套时间线）、权限弹窗按工具预览 + 三按钮 + destination 选择 + Enter/Esc 快捷键、子代理历史按需加载（`listSubagents` / `getSubagentMessages`）
- ✅ **M4（UI/UX）**（2026-12-18）：无系统边框 + 自绘 46 px 标题栏（拖拽区、侧栏开关/新会话按钮、诊断/主题按钮、120 px 窗口控制区、`window:control` IPC 与 `window:maximized` 事件）、PI-Desktop 风格会话操作（「⋯」/右键菜单：重命名 / 从此处分叉（标题 `(branch)`）/ 归档·恢复 / 删除行内二次确认，运行中禁删，Esc·外部点击关闭）、侧栏「显示已归档」开关、目录/模型/effort/权限移入 `.chat-toolbar`
- ✅ **M4（打磨与分发主体）**（2026-12-18）：应用设置（`%APPDATA%\\cc-go\\settings.json`）、主题 auto/light/dark、全局快捷键（Ctrl+N/B/K/./D）、托盘（显示/新会话/诊断/退出）、系统通知、诊断中心（环形缓冲 + 复制报告 + 剪贴板 `claude --resume`）、性能（memo + content-visibility + 智能滚动）、应用图标（零依赖生成 PNG/ICO）与 NSIS 安装包 `release/cc-go-0.1.0-setup.exe`
- ✅ **M5（对话界面重排）**（2026-12-18）：去掉右栏预检面板与顶部工具栏；对话流限宽 820px 居中，输入壳限宽 768px 悬浮居中（附件 / 目录 / 模型 / effort / 权限 / 中断 / 发送全部收进壳内）；消息去标签（用户右对齐气泡、助手纯正文、提示小条、结算胶囊）；工具卡改为单行摘要 + 展开详情；整份 CSS 重写（tokens 对齐 PI-Desktop，浅色主题同步）
- ✅ **M5.1（Markdown 渲染）**（2026-12-18）：助手消息改用 react-markdown + remark-gfm + rehype-highlight 真实渲染（标题 / 列表 / 表格 / 任务列表 / 引用 / 行内代码 / 链接 / 图片 / 代码块高亮），代码块带语言标签 + 复制按钮，外链走系统浏览器（IPC `app:openExternal`）；新增 `npm run check:md`（16 项），`check:ui` 升至 28 项
- ✅ **M5.2（数学公式 KaTeX）**（2026-12-18）：`remark-math` + `rehype-katex` + `katex 0.16.47`；行内 `$...$` / 块级 `$$...$$` / ` ```math ` 围栏，错误公式回退 `.katex-error`，金额（`$5 和 $10`）不误判；构建期只打包 woff2 字体（19 个 256 kB）；`check:md` 升至 20 项，`check:ui` 升至 30 项（新增 KaTeX 样式 + 字体加载断言）
- ✅ **M5.3（项目右键菜单）**（2026-12-18）：1:1 复刻 PI-Desktop 的 `project.openActions`——打开文件夹 / 编辑项目 / 置顶·取消置顶 / 归档·恢复 / 复制 ▸ 名称·路径 / 危险操作 ▸ 删除项目（PI 文案确认框，运行中「停止任务并删除」）+ 项目行悬停 ＋ 新建会话；删除项目 = 删 `~/.claude/projects/<项目>`（按 jsonl 的 cwd 校验归属）+ 从 `~/.claude.json` 移除记录（写前备份），不删源码目录；新增 `npm run test:delproj`（9 项），`check:ui` 升至 34 项；未复刻 Git 子菜单（PI-Desktop 的会话 worktree 功能）
- ✅ **M5.4（窗口边框分隔线）**（2026-12-18）：无边框窗口在纯黑 / 纯白桌面上看不清边界 → 独立浮层 `.window-border`（1px solid；`--window-border` 深 `#3a4354` / 浅 `#c3cad4`；`pointer-events:none` 不挡拖拽；`z-index:200` 压在内容与模态框之上）；`check:ui` 升至 36 项
- ✅ **M5.5（高 DPI 边框修复 + Windows 原生阴影）**（2026-12-18）：根因是 125% 缩放下 Chromium 把客户区 CSS 像素向上取整、视口比客户区多 1 物理像素，最外圈 1px 边框在右 / 下被裁 → `alignDip` 把内容尺寸对齐到缩放比分母的整数倍（1184×824 → 1480×1030 物理像素）+ `useContentSize` + `ready-to-show`/`resized` 再校；恢复 `thickFrame` 默认 true（`hasShadow: true`）拿到 Windows 原生阴影、窗口动画、拖边缩放，双击标题栏仍可最大化；`check:ui` 36 项不变
- ✅ **M5.6（设置浮窗）**（2026-12-18）：标题栏齿轮 + `Ctrl+,` 打开仿 PI-Desktop 的设置浮窗（左 7 分类：通用 / 对话 / 侧栏与项目 / 快捷键 / 模型与供应商 / 路径与数据 / 关于）；可写项落应用设置（新增 `showArchived` 持久化、`sendKey` 发送键 Enter / Ctrl+Enter），模型供应商只读展示 `~/.claude` 预检；`check:ui` 升至 40 项（dev 与打包版均过）
- ✅ **M5.7（输入框 PI 风格 + 状态行 + 输入建议）**（2026-12-18）：3 个原生 `<select>` 换成「模型 + 思考强度」合并芯片（弹出面板 = 搜索 + 按来源分组模型列表 + 底部 5 档思考强度滑块）与权限芯片（彩色圆点 + 6 档菜单）；模型面板点选模型后**不自动关闭**（再选思考强度不被打断），点面板外或按 `Esc` 才关闭；空输入显示历史提词占位建议（`Tab 接受 · Esc 忽略` + 候选 `‹1/N›`），输入中显示幽灵补全，`Tab` / `→` 采纳、`Esc` 忽略；输入框下方状态行显示上下文环 + `上下文 X% · N/M tokens` + `生成速度 N tokens/s`，点击展开用量详情；数据来自 `agent.ts` 新发的 `usage` 事件（assistant `message.usage` + result 的 `usage` / `modelUsage[].contextWindow` / `duration_ms` / `total_cost_usd` / `num_turns`）；新增应用设置 `promptHistory`（最近 40 条）；`check:ui` 升至 52 项
- 🔧 **fix(packaging)（打包版无法启动 claude 原生二进制）**（2026-12-18）：打包版发消息报 `Claude Code native binary ... exists but failed to launch` —— SDK 在 asar 里用 `require.resolve` 拿到的是 `resources/app.asar/node_modules/@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe` 这个 asar 虚拟路径，无法 spawn；新增 `src/main/binary.ts` 的 `resolveClaudeExecutable()`，按 `resources/app.asar.unpacked/...`（打包）→ `node_modules/...`（开发）顺序找真实文件，并支持 `CC_GO_CLAUDE_PATH` 覆盖；`index.ts` 的 `agent:start` 通过 `pathToClaudeCodeExecutable` 传入。实测打包版（安装后）发消息成功拿到回复
- 🔧 **fix(system 事件)**（2026-12-18）：界面曾弹「已忽略未知事件类型：system:status」「system:status, system:thinking_tokens」—— SDK 的 `system:status`（`compacting` / `requesting` / `null`，带 `compact_result` / `compact_error`）与 `system:thinking_tokens`（redacted thinking 的估算 token 进度）之前全落进未知分支。现在 `agent.ts` 显式归一化为 `status` / `thinking-tokens` 事件：状态行末尾显示 `压缩上下文…` / `请求中…` / `思考中 ≈ N tokens`，压缩失败发 `warn` 通知；同时把 SDK 定义的其余 `system` 子类型（`hook_started` / `hook_progress` / `hook_response` / `compact_boundary` / `task_*` 等 26 个）列入 `KNOWN_SYSTEM_SUBTYPES` 静默忽略，只有真正陌生的子类型才提示。探针（直接喂 `AgentHost.handle`）6 项断言全过
- 🔄 **输入建议改为 Claude Code 自带提示**（2026-12-18）：原来的「输入建议」用的是本地保存的历史提词（`promptHistory`），不是 Claude Code 自己的提示 → 改接 SDK 的 `options.promptSuggestions: true`，CLI 在每轮 `result` 之后发 `prompt_suggestion`，`agent.ts` 归一化为 `prompt-suggestion` 事件，输入框空时作为占位建议（`Tab 接受 · Esc 忽略`）、输入前缀匹配时做幽灵补全；`promptHistory` 设置项与写入逻辑全部删除。实测一次真实回合拿到了 `prompt-suggestion`（`review those changes`），单元级归一化断言通过；`check:ui` 由 52 项调整为 50 项（去掉依赖预置历史的 4 项，新增 2 项：无事件时无占位建议/幽灵补全、设置里不再有 `promptHistory`）
- 🛡 **删除项目前先备份会话记录**（2026-12-18）：之前删项目只备份 `~/.claude.json`（登记表，0.15 MB），对话 `jsonl` 直接 `rm`。现在 `deleteProjectByCwd` 先把 `~/.claude/projects/<项目>` 整体复制到 `%APPDATA%\cc-go\backups\deleted-projects\<目录名>-<YYYYMMDD-HHmmss>\`，再删；**备份失败会直接返回错误、不执行删除**；保留最近 10 份且不超过 30 天，超出自动清理；返回值新增 `backupPaths`。界面：删除对话框文案说明已自动备份，设置 → 路径与数据新增「已删除项目的会话备份」与打开目录按钮（`PreflightSnapshot.userData`）。`npm run test:delproj` 扩到 14 项（备份内容含 jsonl + memory、`backupPaths`、10 份 / 30 天保留策略、备份失败时不删）全过
- 💬 **输入框支持 `/compact` `/rename` `/cost` `/context` `/clear` 等斜杠命令**（2026-12-18）：命令本来就由 Claude Code CLI 在 stream-json 模式下执行（`init.slash_commands` 里给的 50 多个命令），但它们的回复是**整段 assistant 文本（没有流式 `text_delta`）**，之前 `agent.ts` 只把带 `parent_tool_use_id` 的 assistant 文本当子代理输出 —— 于是所有本地命令的输出都被丢掉，看起来就是「无法识别」。现在：① `agent.ts` 记住本轮有没有收到过 `text_delta`（`streamedTextSinceAssistant`），没收到就把顶层 assistant 文本补发成 `text-delta`，`local_command_output` 也当正文发；② 本地命令的 synthetic 消息用量全 0，跳过 `usage` 事件避免状态行被清零；③ `result` 事件带 `local`（`num_turns=0` 且无 `modelUsage`），渲染层不显示「回合结束」行也不发系统通知；④ 新增 `conversation_reset` → `conversation-reset` 事件（`/clear` 清空消息流、切到新会话 id）、`system:session_title_changed` → `session-title` 事件（去重后提示「会话已重命名为…」）；⑤ 命令面板里把命令敲完整（如 `/compact`）再回车 → 直接执行，没敲完整时回车只补全 `/名字 `。探针 `slash-agent-probe.mjs` 5 项全过（`/cost`、`/rename` 输出成文本、发 `session-title`、`/clear` 发 `conversation-reset`、无未知事件告警）；`check:ui` 50/50
- 🔒 **单实例限制**（2026-12-18）：打包版启动时 `app.requestSingleInstanceLock()`，拿不到锁的第二个进程立刻 `app.quit()`（不建窗口/托盘/IPC）；已有实例收到 `second-instance` 后 `showMainWindow()`（还原最小化/从托盘显示并聚焦）。开发模式（`npm run dev` / `electron .`）不加锁，免得挡住 `check:ui` 这类自动化。实测：先开一个 → 再启动第二个 → 主进程数恒为 1、窗口恒为 1、第二个进程退出码 0；把窗口最小化后再启动第二个 → `IsIconic` 从 true 变 false（被还原聚焦）。**注意**：跑打包版自检前要先退出正在运行的 CC Go，否则测试进程会被单实例锁挡掉
- 🗂 **修会话列表分组（M5.7 后）**（2026-12-18）：用户发现侧栏出现两个 SpaceMit 项目（其中一个空的），且 SpaceMit 下会话「不全」（如《SpaceMit 学习 模块3（授课）：虚拟到真实 ISA 教学》只在 CLI/Desktop 能看到）。**根因**：① `~/.claude.json` 里登记键用正斜杠 `C:/…/SpaceMit`，而会话 `cwd` 是反斜杠 `C:\…\SpaceMit`，`listProjectSessions` 的键直接 `toLowerCase()` 没归一化分隔符 → 同一项目被拆成两组（登记键那组空）；② SDK `listSessions` 有 20 个会话返回 `cwd: undefined`（这些 jsonl 开头被填 0，SDK 靠侧车 `custom-title.json` 列出会话却读不到 cwd），旧逻辑把它们全归到「(未知项目)」。**修**：`sessions.ts` 分组键改用 `normCwd()`（斜杠/大小写/末尾斜杠归一），登记项转换成 Windows 反斜杠后合并到同一分组；新增 `sessionCwdIndex()` 扫 `~/.claude/projects/*/*.jsonl` 补 cwd（首行 → 整文件找 `"cwd"` → 目录名对照已登记项目，带 mtime 缓存），摘要里的 `cwd` 也一并补上供打开会话时作 `dir`。另发现 2 个 SpaceMit 的 jsonl（`0430a27a…`、`98bc886c…`）连 12:23 卷影副本里就是开头/整文件填 0 的（与今天删除无关，SDK 也读不出）。验证：`npm run test:sync` 6 项全过，实测 SpaceMit 分组 12 → **31**（+ 子目录 `riscv-ime-extension-spec` 1 个独立项目），「(未知项目)」0 个，安装版 UI 里「SpaceMit | 31」且目标会话在首行
- 🧪 **check:ui 当前基线 48 项全过**（2026-12-21 实测，dev 模式）；上文各阶段条目里的「50 / 51 / 52 项」是当时值，以实测为准
- ⏭ **M5 剩余**：自动更新（需发布源）、i18n、真正虚拟列表、代码签名
- 💾 **删除单个会话前先备份**（2026-12-21）：此前只有「删除项目」会备份会话目录，单条会话删除走 SDK `deleteSession` 直接删文件（README 也写着「没有自动备份」）。现在 `deleteSessionById(ref, { backupDir })` 在删除前把该会话的 `<sessionId>.jsonl` 与同名子目录（工具产物 / 子代理）复制到 `<backupDir>/deleted-sessions/<项目目录名>-<sessionId 前 8 位>-<时间戳>/`，**复制失败就返回错误、不执行删除**；扫描顺序为先按 `ref.dir` 编码出的项目目录，找不到再扫其余项目目录（历史会话没有 dir 也能定位），路径限制在 `~/.claude/projects` 之内；保留最近 20 份且不超过 30 天（`pruneBackups()` 由项目备份的清理逻辑参数化而来，两处共用）。IPC `sessions:delete` 传入 `userData/backups`，返回值新增 `backupPath`；删除确认框文案改为说明备份位置。新增 `npm run test:delsess`（伪造 HOME + SDK 桩，10 项断言：备份内容一致、子目录一并备份、无 dir 仍能定位、备份失败不删、保留 20 份 / 30 天），`npm test` 汇总 5 个无 GUI 套件。验证：`test:delsess` 10/10、`npm test` 全过、`typecheck` 0 error
- 🔁 **CI 接入无 GUI 回归测试**（2026-12-21）：`release.yml` 在 typecheck 后新增 `npm test` 步骤；新增 `.github/workflows/ci.yml`（push main / pull_request / 手动触发）跑 `typecheck` + `npm test`。此前 CI 只做类型检查与打包，6 个无 GUI 测试脚本从未自动跑过
- 📄 **补齐许可证**（2026-12-21）：新增 `LICENSE`（MIT），`package.json` 的 `license` 由 `UNLICENSED` 改为 `MIT`，README 增加「许可」一节。此前仓库公开、提供安装包下载但许可证字段为 `UNLICENSED`
- 🔎 **Ctrl+K 正文搜索改为索引式**（2026-12-21）：此前渲染层对每个会话各调一次 `sessions:search`（`loadSessionItems` 全量加载整份历史），会话上百个时每敲一个字就是全盘重读。新增 `src/main/search.ts`：主进程直接扫 `~/.claude/projects/*/*.jsonl`，只抽用户 / 助手的 text 块（思考、工具入参、工具结果不计入），按 `(mtimeMs, size)` 缓存、文件变了才重读，一次 IPC（`sessions:searchAll` → `window.cc.searchSessions`）返回所有会话的命中（sessionId / 片段 / 命中条数）；`Library.tsx` 改为单次调用 + 200 ms 防抖；删除旧的 `sessions:search` handler、`CcApi.searchMessages` 与对应 preload（死代码）；`scripts/check-library.cjs` 的 mock 同步改名。新增 `npm run test:search`（伪造 HOME，11 项断言：命中条数 / 思考块不计 / 非 jsonl 不算会话 / 大小写 / 缓存不重读 / 文件变化重解析 / 删除后清索引 / 空查询）。验证：`test:search` 11/11、`typecheck` 0 error、`check:library` 通过、`check:ui` 48/48
- 🧩 **会话能力清单（MCP 服务器 / 子代理 / 技能）接进界面**（2026-12-21）：`system:init` 本来就带 `mcp_servers` / `agents` / `skills`，但 `agent.ts` 过去只取 tools / slash / version。新增 `src/main/capabilities.ts`（`mcpServersFromInit` / `namesFromInit` / `capabilitiesFromInit`，兼容 CLI 给过的字符串数组与带 `name` 的对象数组两种形态），`agent.ts` 的 `init` 事件新增三个字段并在 `agent.ts` 的 init 分支归一化；`types.ts` 新增 `SessionCapabilities` 与 init 事件字段；`App.tsx` 收到 init 时写入 `capabilities` 状态并传给 `SettingsDialog`；「设置 → 模型与供应商」底部新增「当前会话能力」区块（MCP 服务器含 status、子代理、技能；未开始会话时显示提示）。新增 `npm run test:capabilities`（9 项断言）。验证：`test:capabilities` 9/9、`typecheck` 0 error、`check:ui` 48/48
- 🔄 **自动更新（electron-updater）**（2026-12-21）：依赖加 `electron-updater@6.8.11`（dependencies）。新增 `src/main/updateState.ts`（纯函数状态机：`initialState` / `reduceUpdateState`，把 checking / available / not-available / progress / downloaded / error / disabled 折成 `UpdateState`）与 `src/main/updater.ts`（`initUpdater` / `checkForUpdates` / `downloadUpdate` / `installUpdate` / `onUpdateState`；只在 `app.isPackaged` 时启用，开发模式给 `disabled`；`autoDownload = false`，由用户在「设置 → 关于」点「下载更新」→「重启并安装」；启动 4 s 后按设置 `autoCheckUpdates` 自动检查一次）。⚠️ 主进程产物是 ESM 而 electron-updater 是 CJS：必须用 `createRequire(import.meta.url)` 加载，`import { autoUpdater }` 会在启动时报 “Named export 'autoUpdater' not found”。IPC 新增 `updater:state` / `updater:check` / `updater:download` / `updater:install` 与主进程广播 `updater:state`；`types.ts` 新增 `UpdateState` / `UpdateStatus` 与 `CcApi` 四个方法 + `onUpdateState`；`preload` 暴露；`App.tsx` 订阅状态并传给 `SettingsDialog`；设置新增 `autoCheckUpdates`（默认 true）与「关于」页「自动更新」区块（状态文案 + 检查 / 下载 / 重启安装按钮）。打包/发布：`electron-builder.yml` 加 `publish: { provider: github, owner: doubyoungle, repo: cc-go }`（生成 app-update.yml）；`release.yml` 把 `latest.yml` 与 `*.blockmap` 一并上传（存在才传，幂等覆盖）。新增 `npm run test:updater`（12 项断言）。验证：`test:updater` 12/12、`typecheck` 0 error、`check:ui` 48/48、`npm run dist:win` 生成 `release/latest.yml`
- 🌐 **界面 i18n（中文 / English）**（2026-12-21）：新增 `src/renderer/src/i18n.ts`（`T('中文原文')` 以原文为 key 查英文、`{name}` 占位符替换、`setLocale()` 同步 `<html lang>`、找不到就回退中文）与 `src/renderer/src/i18n.en.ts`（约 100 条英文字典）；`AppSettings` 新增 `language: 'zh-CN' | 'en-US'`（默认 `zh-CN`），`settings.ts` 默认值与 coerce、`App.tsx` 每次渲染 `setLocale(settings.language)`；设置 → 通用新增「界面语言」下拉。**本轮已迁移**：`TitleBar.tsx`（全部 title / aria-label / 主题名）与 `SettingsDialog.tsx`（全部分类、快捷键表、六个分页文案 + 新增的界面语言 / 自动更新区块）。**尚未迁移**：`App.tsx` 主体、`ComposerControls`、`Diagnostics`、`ProjectRow` / `SessionRow` / `ProjectDialogs` / `ProjectData` / `ProjectViewMenu`、`TurnSummary`、`ToolCard`、`MessageQueue`、`PreflightView`、`FileDiff`、`exportHtml`、`CodeBlock`、`Library`、`ExportDialog`、`Reading`、`Markdown`、`ThreadSearch`、`main.tsx`（英文界面下这些仍是中文）。新增 `npm run test:i18n`（运行时翻译 / 占位符 / 回退 + 已迁移文件中文文案必须在字典里有英文，10 项）。验证：`test:i18n` 10/10、`typecheck` 0 error、`check:ui` 48/48（默认 zh-CN，标签未变）
- 🌐 **i18n 全量迁移完成 + 发布 v0.1.5**（2026-12-21）：`i18n.en.ts` 拆为 BASE（标题栏 + 设置窗口）+ 七个分区文件 `src/renderer/src/i18n/parts/{app,composer,diagnostics,projects,turns,dialogs,misc}.ts`，由 `Object.assign` 合并；新增 `scripts/i18n-report.mjs`（`node scripts/i18n-report.mjs [文件…]` 按文件列出缺英文的文案，供迁移自检）；`test:i18n` 的覆盖率扫描改为自动扫 `src/renderer/src/*.tsx` 全部 23 个文件。**剩余 20 个渲染层文件全部迁移完成**（App / ComposerControls / Diagnostics / ProjectRow / SessionRow / ProjectViewMenu / TurnSummary / ToolCard / MessageQueue / FileDiff / CodeBlock / ProjectDialogs / ProjectData / PreflightView / ExportDialog / exportHtml / Library / Reading / Markdown / ThreadSearch / main），约 600 处文案；模块级中文映射（EFFORT_LABEL / PERM_LABEL / THEME_LABEL / TABS / SHORTCUTS / orders 等）保留中文原文为 key，在使用点包 `T()`，未在模块顶层调用 T()。版本升到 **0.1.5**（package.json / package-lock / README 发布说明），自 v0.1.5 起 Release 附 `latest.yml` + `.blockmap`，自动更新链路生效。验证：`typecheck` 0 error、`npm test` 9 套全过（`test:i18n` 扫 656 条文案、0 缺失）、`npm run build` 通过、`check:ui` 48/48
- ⏱ **输入框 placeholder 显示运行中实时指标（TTFT / TPS）**（2026-12-21，参考 PI-Desktop 的 `composerRuntimeMetrics` / `useComposerPlaceholder`）：新增 `src/renderer/src/composerMetrics.ts`（纯函数：`composerRuntimeMetrics(input)` 返回 `{ ttftMs?, tps?, estimated }`、`estimateTokensFromChars` 每 4 字符 1 token、`nextMetricsRefresh` 每秒节流、`COMPOSER_METRICS_REFRESH_MS = 1000`）。TTFT = 发出消息 → 第一个流式输出（`text-delta` / `thinking-delta` / `tool-use`）；TPS = 输出 token ÷ 从首个 token 起的流式时长（流式 < 250ms 不报，避免数字乱跳）；输出 token 优先用 CLI 报告的 `usage.outputTokens`，否则按已流式字符估算并标 `estimated`。`App.tsx` 新增 `firstTokenAt` 状态（首个流式事件时记录、发送新消息时清空）、运行中每秒 tick 一次；输入框 placeholder 在 busy 时依次显示「正在测量 TTFT… · TPS —」→「TTFT {seconds}s · 正在测量 TPS…」→「TTFT {seconds}s · TPS {tps} tokens/s」（估算时带 ≈），未拿到任何指标时回退原来的「正在回复…（可继续输入，会排队）」；`thinking-delta` 也计入 `streamedChars`；`ContextStatusLine` 的实时速度改用同一 `composerRuntimeMetrics`（新增 `firstTokenAt` prop、`estimated` 才显示 ≈），避免 placeholder 与状态行两套数字不一致；i18n 新条目写入 `i18n/parts/app.ts`；新增 `npm run test:metrics`（11 项断言）并加入 `npm test`。验证：`test:metrics` 11/11、`typecheck` 0 error、`npm test` 10 套全过、`npm run build` 通过、`check:ui` 48/48
- 📊 **修 token 速率 / 上下文占比统计（状态行 + 输入框 placeholder）**（2026-12-21）：用户反馈「执行任务中生成速度一直是 1 tokens/s、不显示上下文占比；任务结束后上下文占比直接 400%」。**先用探针实测 SDK（`@anthropic-ai/claude-agent-sdk@0.3.352`）确认语义**：① `result.usage` 是**整轮所有 API 请求的累加**（探针 3 次请求 13450 + 13779 + 13852 → `input_tokens 13817 + cache_read 27264 = 41081`），旧代码拿它当 `contextTokens` → 长任务里除以窗口就是几百 %；② 流式模式（`includePartialMessages`）下 CLI **每个 content block 发一条 assistant 消息**，其 `message.usage.output_tokens` 恒为 0（非最终值），只有 prompt 侧（`input + cache_read + cache_creation`）可信；③ `result.total_cost_usd` 与 `modelUsage` 在 streaming-input 会话里**跨轮累计**（两轮 0.080595 → 0.088395），旧代码把累计值当「本轮费用」；④ `result.modelUsage` 同时含主模型与辅助模型条目（`deepseek-flash` / `deepseek-flash[1m]`），旧代码取 `Object.values()[0]` 可能挑到别家的窗口；⑤ 子代理（`parent_tool_use_id` 非空）的 assistant 消息带自己的上下文，旧代码会覆盖主会话的上下文占用。**修**：`types.ts` 的 usage 事件加 `source: 'assistant' | 'result'`（并注明 result 不带 `contextTokens`），`AppSettings` 加 `modelContextWindows`（模型 → 窗口缓存，写 `%APPDATA%/cc-go/settings.json`，`settings.ts` 默认值 + `numberRecord` coerce）；`agent.ts` assistant 分支跳过子代理消息并标 `source:'assistant'`，result 分支标 `source:'result'`、不再发 `contextTokens`、用新 `src/main/usageStats.ts` 的 `pickContextWindow()`（优先主模型 id，否则取 token 用量最大的条目）与 `turnCost()`（累计值取差值，`/clear` 回落时直接用）；新增 `src/renderer/src/usageState.ts`（纯函数 `mergeUsage` / `resetTurnUsage` / `clearContextUsage`：只认 assistant 的 `contextTokens`、忽略 assistant 的 `output_tokens=0`、整轮吞吐只在 result 算）；`App.tsx` 发送新一轮时 `resetTurnUsage`（上一轮 result 的 outputTokens 不再混进本轮实时速度）、`/clear` 走 `clearContextUsage`、缓存模型窗口并在 `usage.contextWindow` 缺失时用缓存窗口（任务一开始就能显示占比）；**实时速度改按「单次模型响应的流式片段」算**：`composerMetrics.ts` 新增 `StreamSegment` / `growStreamSegment` / `endStreamSegment` / `streamingTps`（本段字符估算 token ÷ 本段流式时长，收到 assistant 消息即冻结，不把工具执行 / 等授权的墙钟算进去），`ContextStatusLine` 改吃 `streamSegment`（窗口未知时百分比显示 `—` 而不是 `0%`），输入框 placeholder 的 TPS 同样改用片段速度（TTFT 仍按整轮）。实测（真实 AgentHost 两轮）：assistant `contextTokens` 21192 → 21598 → 21690 → 21764，result 事件 0 条带 `contextTokens`，`contextWindow` 两轮均 1000000，`costUsd` 0.162332 / 0.011586（差值），整轮 outputTokens 527 / 2。验证：`npm run test:metrics` 34/34（新增流式片段速度、usage 合并、主模型窗口、本轮费用差值等 23 项）、`npm test` 10 套全过、`typecheck` 0 error、`node scripts/test-reading.mjs` 通过、`npm run build` 通过
- 🕘 **重开 CC Go / 打开历史会话也显示上次的用量状态**（2026-12-21）：此前状态行只在本次运行期间有数据（`usage` 是渲染层内存状态，切换会话 `setUsage({})`），重开应用后打开旧会话不显示上下文占用与生成速度。**改为从会话转录推导**（`~/.claude/projects/<项目>/<sessionId>.jsonl`）：新增 `src/main/sessionUsage.ts`（纯函数 `lastTurnUsageFromTranscript(entries, modelWindows)`：转录里 assistant 按 content block 拆条、同 `message.id` 同 usage 且是**最终值**（`output_tokens` 不为 0），所以①上下文占用取最后一条 assistant 的 `input + cache_read + cache_creation`；②本轮 input/output/缓存按 `message.id` 去重累加；③耗时 = 最后一条真实提问（`tool_result` 的 user 行不算）→ 最后一条 assistant；④速度 = 本轮 output ÷ 耗时；⑤轮次 = 去重后的 assistant 条数；⑥跳过 `isSidechain`（子代理）与 usage 全 0 的 synthetic 行；⑦最后一条提问还没答复时回退到上一回合）；`sessions.ts` 新增 `loadSessionUsage(ref, modelWindows)`（用 `findSessionFiles` 定位 jsonl + `readTranscriptTail` 只读末尾 8MB，不改文件），IPC 新增 `sessions:usage`（`index.ts` 传入 `getSettings().modelContextWindows`）→ preload `window.cc.loadUsage`；`App.tsx` 打开会话时与 `loadMessages` 并行取回并 `setUsage(saved)`；窗口缓存改为**逐模型**：`usageStats.ts` 新增 `collectContextWindows(modelUsage)`，`agent.ts` 的 result usage 事件带上 `modelContextWindows`（每个模型记自己的窗口——转录里写的是响应模型名 `deepseek-flash`，可能与 init/主模型别名 `deepseek-flash[1m]` 不同），渲染层 `rememberModelWindows` 合并写入设置；`UsageSnapshot` 加可选 `model`，窗口缺失时用「该快照的模型 → 窗口缓存」而不是当前会话模型。实测：用户真实会话转录（700 行）→ `contextTokens 230655 / model deepseek-flash / 23 轮 / 442s / 168 tokens/s`，探针会话 → `21776 / 1 轮 / 461ms / 2 tokens`，与在线时的 assistant/result 数值一致；`check:ui` 实际打开历史会话后状态行显示「上下文 56.3k tokens」（窗口缓存为空时百分比为 `—`，跑过一轮新任务后缓存补齐即显示 `%`），`Ctrl+N` 新会话仍隐藏状态行。验证：`test:metrics` 46/46（新增历史会话恢复 9 项 + 真读转录文件 3 项）、`npm test` 10 套全过、`typecheck` 0 error、`npm run build` 通过、`check:ui` 49/49
- ⏭ **下一批**：历史附件回放（`mapSessionMessages` 目前只把带图片 / 文档的提问显示成 `[附件]`）；主进程里的中文（托盘菜单、单实例提示对话框、通知标题等）尚未接入 i18n

- 🎨 **界面与 PI-Desktop 对齐 + 设置按钮单行 + 回复下方 Token 消耗明细（发布 v0.1.6）**（2026-12-21）：
  - **设计变量**：新增 src/renderer/src/tokens.css（移植 PI-Desktop 	okens.css：--ds-* 表面/文字/描边/tile/语义色/用量色/芯片色、--text-* 字号阶梯、--radius-* 圆角阶梯、--leading-* / --font-weight-*、--motion-*、--chat-content-max-width: 760px 等），styles.css 的旧变量（--bg / --fg / --accent / --line …）改为到 --ds-* 的映射，其余 CSS 的裸色值改成语义 token、字号圆角统一走阶梯；新增 PI 风格滚动条（静置隐藏、悬停显形），标题栏双色背景贴合侧栏 / 主面板。
  - **设置 → 路径与数据**：.set-row > :first-child { flex: 1 1 auto; min-width: 0 } + 右侧控件 lex: 0 0 auto，弹窗内按钮 white-space: nowrap，.set-actions 由路径省略号收缩，长按钮不再折行。
  - **每轮回复的用量胶囊 + 明细**（参考 PI-Desktop TurnUsageCapsule.tsx / UsageDetails.tsx）：shared/types.ts 新增 ModelCallUsage，TurnMetrics 加 cacheReadTokens / cacheWriteTokens / numTurns / stopReason / calls，assistant usage 事件带 messageId / stopReason（gent.ts）；sessions.ts 历史回合结果行补缓存桶与 calls；App.tsx 按「本轮起点 / 上一响应结束 → 首个流式 delta → assistant usage 事件」记逐次调用（同 messageId 去重），
esult 时合并成 result 行 metrics，胶囊只挂在回合末尾那条非空助手回复下；新增纯函数 	urnUsage.ts（拆解 / 命中率 / 速度 / 紧凑 token 数 / 调用汇总）、组件 TurnUsageCapsule.tsx、样式 usage-details.css，英文词条写入 i18n/parts/turns.ts，新增 
pm run test:turnusage（24 项）并接入 
pm test。
  - **验证**：	ypecheck 0 error、
pm test 11 套全过（含 TEST TURN USAGE OK / TEST I18N OK）、
pm run build 通过、check:ui 全过；CDP 探针在打包渲染里打开历史会话，胶囊位于 .row.assistant > .message-meta（高 22px），点开浮层 Token 消耗明细 / 合计 4,010,379，行：输入 3,938,629、缓存命中 3,868,928、缓存未命中 69,701、缓存写入 0、输出 71,750，命中率 98.2%，模型调用明细 53 次可展开（调用工具 52 / 正常结束 1），Esc 与点外部均可关闭。
- 🩹 **修复「Token 消耗明细」浮层被窗口裁掉（发布 v0.1.7）**（2026-12-22）：反馈「点开胶囊后明细被 ccgo 主界面挡住、显示不全」。CDP 复现：回复靠上时浮层 `top: -6`（展开「模型调用明细」后更高），`clippedByViewport: true`——旧定位逻辑是「下方 ≥280px 就放下方，否则放上方」，既不检查上方空间也不限高。**改**：`turnUsage.ts` 新增 `placeTurnUsagePopover()`（移植 PI-Desktop `placeTurnUsage` / `placeContextInspector`）——横向夹在对话面板 `.chat` 内（margin 16、gap 8、宽 328，窄面板收 `maxWidth`），纵向按视口上方优先（上方 ≥152px 或比下方宽裕就放上方，用 `bottom` 锚定向上生长；否则放下方用 `top`），并把所选方向可用高度写进 `maxHeight`（浮层 `overflow:auto` 内部滚动），胶囊滚出视口/没空间返回 `null` 自动收起；`TurnUsageCapsule.tsx` 改吃该结果（内联 `left/top|bottom/maxWidth/maxHeight`），`usage-details.css` 去掉写死的 `max-height: min(70vh,520px)`、宽交内联 clamp。验证：`test:turnusage` 36 项（新增 12 项定位断言：优先上方 / 靠顶部限高 / 上方不足转下方 / 左右夹进面板 / 窄面板 / 滚出视口 / 无空间 / 无视口兜底）、`npm test` 11 套全过、`typecheck` 0 error、`check:ui` 全过；CDP 探针实测：浮层 `top 62→48`、`maxHeight 271px`、展开后 `h 239` 且 `clippedByViewport:false`、`insidePane:true`
- 💬 **提问导航悬停预览**（2026-12-23）：右侧短线的原生 title 改为自绘预览卡片：悬停或键盘聚焦短线时显示「第 N 条提问」与该轮用户消息（最多 8 行），卡片挂在 body 上、贴短线左侧 10px、横向夹在对话面板内、纵向按视口夹紧（不会被 .question-rail 的 overflow 裁掉）；鼠标移出、滚动消息/导航、窗口失焦、按 Esc 或点击跳转时收起。新增纯函数 questionPreview.ts（questionPreviewWidth / placeQuestionPreview）与样式 .question-preview，英文词条写入 i18n/parts/misc.ts。新增 npm run test:preview（16 项：定位 + 静态渲染断言）并接入 npm test。验证：test:preview 16/16、npm test 全部通过、typecheck 0 error、npm run build 通过、check:ui 49/49、CDP 真实鼠标悬停探针通过。
- ⚡ **会话顶栏快捷操作 + 会话级置顶**（2026-12-23）：参考 DeepSeek Harness 会话头部，在 `.chat` 顶部新增 `SessionToolbar`（高 44px）：左侧复用 `PermissionChip` 显示/切换权限模式（6 档菜单），右侧 8 个图标按钮依次为 导出 HTML / 置顶会话 / 打开会话记录文件 / 重命名会话 / 从此处分叉 / 归档(恢复) / 设置 / 删除（运行中禁用并提示先停止）；全部复用会话菜单与设置里已有处理，`title` / `aria-label` / `aria-pressed` 齐全。置顶为新增会话级设置：`AppSettings.pinnedSessions`（main/settings.ts 默认值与 coerce）、`App.tsx` `pinnedSessionSet` + `togglePinnedSession`，侧栏同一项目内置顶会话稳定排序到最前并在会话行显示 ★ 与「已置顶」，会话右键菜单新增「置顶会话 / 取消置顶会话」。样式新增 `session-toolbar.css`，英文词条写入 `i18n/parts/projects.ts`。新增 `npm run test:toolbar`（19 项：工具栏渲染 / 按钮标题 / 置顶与归档状态 / 运行中禁用 / 侧栏星标）并接入 `npm test`；`check:ui` 新增「会话顶栏快捷操作」断言，并把权限芯片选择器限定到 `.composer-toolbar`。验证：`typecheck` 0 error、`npm test` 全部通过（含 test:toolbar 19/19）、`npm run build` 通过、`check:ui` 全部通过、CDP 真实窗口验证（顶栏 44px 位于标题栏下方 / 消息区上方；置顶持久化 + 侧栏从第 2 行升至第 1 行并恢复；模式菜单 6 项；重命名 / 导出 / 设置 / 删除弹窗均可打开并取消）
- 💭 **思考尾部实时摘录 + 「显示思考过程」开关**（移植 PI-Desktop PR #2773）（2026-12-24）：思考行的标题胶囊里常驻显示**最新推理的尾部摘录**。新增 `src/renderer/src/thinkingExcerpt.ts`（纯函数：`alignedExcerptLength` 按 24 字符块向下对齐；`nextThinkingExcerpt` 流式期间要「攒满一块」**且**距上次提交 ≥100ms 才提交，多个 delta 在 100ms 内合并成一次；`thinkingExcerpt` 取已提交前缀的最后 48 字符；`thinkingExcerptDelay` 给渲染层补定时器；`settled=true` 时**立即补上最后一个不完整块**，之后不再变化）与 `useThinkingExcerpt.ts`（React 包装，只负责 100ms 节流补提交）。新增 `ThinkingRow.tsx` + `thinking.css`：`.thinking-excerpt` 拿「已提交长度」当 key，每次提交换一次 key → 上浮动画只播一次；`prefers-reduced-motion` 下摘录与脉冲点动画全关。`App.tsx` 的 `MessageRow` 改成渲染 `ThinkingRow`（`streaming` = `item.open`），`details.thinking` 结构保留 → `foldMessages()` 折叠与 `useReadingPosition` 的阅读位置恢复不受影响。**关闭显示思考**：`AppSettings.showThinking`（默认 true；`main/settings.ts` 默认值 + coerce、设置 → 对话 新增开关），关闭后已完成的思考行整块不渲染（就地隐藏），流式期间保留一条 `.thinking-compact` 紧凑状态（脉冲点 + `aria-live`）。i18n 新增「显示思考过程 / 关闭后已完成的思考记录会隐藏… / 思考中…」。新增 `npm run test:thinking`（22 项：块对齐 / 节流合并 / 结束补尾块 / 静止 / 延迟）并接入 `npm test`。验证：`test:thinking` 22/22、`npm test` 全过、`typecheck` 0 error、`npm run build` 通过、`check:ui` 全过；CDP 真机探针：历史会话的 `details.thinking > summary` 内含 48 字符摘录 + 「思考 · 172 字」+ 可展开全文，开关切到关后 `details.thinking` 1 → 0、切回后恢复 1
- 🖱 **用量明细改悬停展开 + 状态行三档统计（最近请求 / 本轮 / 全会话）**（移植 PI-Desktop PR #2949）（2026-12-24）：**悬停**：新增 `src/renderer/src/usageHover.ts`（纯函数状态机 + 时长：一级进入 100ms、二级「模型调用明细」130ms、离开 / 失焦 140ms 宽限；`activate` = 点击 / Enter / 空格 是「钉住」开关；`escape` 无条件收起并解除钉住；`focus` 立即展开）与 `useHover.ts`（定时器），`TurnUsageCapsule.tsx` 从「点击展开」改为「悬停展开 + 点击钉住」：指针进浮层继续展开、离开给宽限、Esc 收起并把焦点还给胶囊（`focusGuard` 防止这次 focus 又把面板打开）、触屏不悬停（`pointerType === 'touch'` 时走点击）；`ModelCallDetails` 用同一状态机（level 2）。**三档统计**：`shared/types.ts` 新增 `UsageScope` / `SessionUsageScopes`，`main/sessionUsage.ts` 新增纯函数 `sessionUsageScopes(entries, modelWindows)`（一次扫描出 `lastRequest` / `lastTurn` / `session`：按 `message.id` 去重、跳过子代理与 usage 全 0 的 synthetic 行、历史没观测到的耗时 / 吞吐**不回填 0**），`main/sessions.ts` 新增 `loadSessionUsageScopes()`（**顺序读完整条转录**，只跳过「纯工具结果」行；`lastTurn` 直接复用 `lastTurnUsageFromTranscript` 保证与状态行恢复同口径），IPC 新增 `sessions:usage-scopes` → preload `window.cc.loadUsageScopes`；`turnUsage.ts` 新增 `scopeFromUsage()` 把实时用量快照折成一档（正在跑的回合与历史恢复共用同一展示）。`ComposerControls.tsx` 的状态行浮层新增 `.usage-scope-tabs`（默认「本轮」，优先用转录推导那一档，缺省时退回实时快照）与按范围切换的 KPI 网格（输入含缓存 / 未命中 / 缓存读 / 缓存写 / 输出 / 合计 / 请求次数 / 上下文占用 / 耗时 / 生成速度 / 本轮费用），**展开浮层时才按需读一次转录**（`onRequestScopes`），切换范围不改变顶部的上下文容量展示；i18n 新增 9 条。新增 `npm run test:hover`（19 项）与 `npm run test:scopes`（19 项：三档口径 / 去重 / 子代理排除 / 真读转录文件含末尾半行 / 快照折算）并接入 `npm test`。验证：`test:hover` 19/19、`test:scopes` 19/19、`npm test` 全过、`typecheck` 0 error、`npm run build` 通过、`check:ui` 全过；CDP **真实鼠标**探针：悬停 60ms 时未展开 / 200ms 时展开、移开 70ms 内仍在 / 220ms 后收起、移进浮层保持展开、二级明细 60ms 未展开 / 220ms 展开、点击钉住后移开鼠标仍展开、Esc 收起；状态行浮层三档 tab 为「最近请求 / 本轮 / 全会话」、默认「本轮」，「全会话」无耗时与吞吐（历史缺省）、「最近请求」带上下文占用、切换后顶部 `21.3k tokens` 不变
- 🖱 **check:ui 固化 v0.1.10 三个新交互的断言 + 修既有 Markdown 断言的脆弱点**（2026-12-25）：`scripts/check-ui.mjs` 新增 `m58` 段（扫最多 20 个会话找 `.turn-usage-capsule` / `details.thinking` / `.context-inspector-trigger`，单次打开上限 8s）与 6 条断言。**悬停**用 `pointerover` / `pointerout` 派发（React 的 `onPointerEnter/Leave` 由它们合成，原生 `pointerenter` 不会触发 —— 上一轮探针踩过）：60ms 未展开 / 200ms 展开 / 离开 70ms 仍在 / 260ms 收起 / `click()` 钉住且 `data-pinned="true"` / `Esc` 收起；**思考行**断言 `summary` 内含 `.thinking-excerpt` 且 `textContent` 非空 + `思考 · N 字` 标签；**三档统计**断言 `.usage-scope-tab` 文案 `['最近请求','本轮','全会话']`、默认 `本轮`、切「全会话」无「耗时 / 生成速度」、切「最近请求」有「上下文占用」、全程 `.context-inspector-heading-value` 不变；**开关**断言设置 → 对话「显示思考过程」切关后 `details.thinking` 归 0、切回恢复，并用 `window.cc.getSettings/setSettings` 兜底复原。新增 `skip(name, reason)`（`{ok:true, skipped:true}`，打印 `– 跳过`，不计入失败数），让依赖本机会话内容的断言「没数据就跳过而不是随机变红」。顺手修既有脆弱点：「Markdown 结构：列表 + 代码块 + hljs 高亮 + 代码头」以前只点已展开项目的 `.session-main[0..11]`，当前展开项目只有 3 个无代码块会话时必红（用 `git show HEAD:scripts/check-ui.mjs` 单独跑复现过，与本轮改动无关）；现在找不到 `.code-block` 会继续展开其它 `.project-head` 去找（25s 预算），仍找不到才 `skip`。验证：`npm run typecheck` 0 error、`npm run build` 通过、`npm run check:ui` → `CHECK UI OK`（报告里 `m58.hover.at60:false / at200:true / leave70:true / leave260:false / pinned:"true" / escClosed:true`；`thinking: {hasExcerpt:true, excerptLen:48, label:"思考 · 1379 字"}`；`thinkingSwitch: initialCount 4 → afterOffCount 0 → afterOnCount 4 → restored:true`；`scopes: tabs ["最近请求","本轮","全会话"], defaultActive "本轮", heading 三档一致 "56.3k tokens"`；Markdown 断言 `✓` 且 `md.codeBlocks:6`）；反证：临时把 `HOVER_OPEN_DELAY_MS` 改成 0 后悬停断言变红（`at60:true`），已还原。
- 🔍 **Ctrl+K 搜索改为流式读取 + 解析前预过滤**（2026-12-25）：`src/main/search.ts` 的 `textsForFile` 原来 `readFile` 整份 jsonl 再 `raw.split('\n')`，且**每一行都先 `JSON.parse`** 再按 `type` 过滤 —— 实测本机 75 个会话共 99.8 MB、最大单文件 7.9 MB 却只有 31 行（单行 `tool_result` 可达数 MB），巨型 payload 也被全量解析。改为 `createInterface({ input: createReadStream(file) })` + `for await` 逐行（`finally` 里 `rl.close()`）；在 `JSON.parse` **之前**做字符串预过滤：跳过「纯工具结果」行（含 `"tool_result"` 且不含 `"type":"text" / "image" / "document"`）与「既不含 `"user"` 也不含 `"assistant"`」的行（判据与 `main/sessions.ts` 的 `loadSessionUsageScopes` 一致；**不能只留 `assistant`**，用户提问行也要能搜到）；`CONCURRENCY` 4 → 2；`(mtimeMs,size)` 缓存与「文件消失删缓存」行为不变；**读中断时不写缓存**（`aborted` 标志，出错按空正文返回、下次重试，避免半截正文按当前指纹长期缓存）。`scripts/test-search-index.mjs` 新增两个夹具会话（纯 `tool_result` 行含搜索词 → 不命中；同一行另带 `type:"text"` 块 → 仍命中）与 2 项断言（13 项全过）。验证：`npm run typecheck` 0 error、`node scripts/test-search-index.mjs` → `TEST SEARCH INDEX OK`（13 项）、`npm test` 17 套全过、`src/main/search.ts` 已无 `readFile(`。
- 💾 **三档用量统计加文件指纹缓存**（2026-12-25）：`loadSessionUsageScopes()` 每次调用都顺序读完整条 jsonl（最大 7.9 MB），而状态行浮层每次展开都会触发它。`src/main/sessions.ts` 新增模块级 `sessionUsageScopesCache`：key = `path.resolve(jsonl)`，value = `{ mtimeMs, size, scopes }`，指纹一致直接返回缓存；指纹变了才重读并覆盖；**找不到转录 / `stat` 失败时按同样方式清掉该 key** 并返回 `{}`；只有读取解析成功才写缓存（失败不写坏缓存）。`modelWindows` 只影响 `lastTurnUsageFromTranscript` 的 `contextWindow` / `model`，而 `sessionUsageScopes` 只折用量数值，故**不影响返回值、无需进缓存 key**（已在注释里写明）；顺带修正 `loadSessionUsageScopes` 顶部过时注释（原文写「只解析带 assistant 的行」，实际是「跳过纯工具结果行、保留带正文的 user 行」）。`scripts/test-usage-scopes.mjs` 新增 4 项断言（连续两次结果一致 / 追加记录后指纹变化会重算 / 只改 mtime 结果仍一致 / 找不到的会话返回 `{}` 且不影响已缓存会话），19 → 23 项。验证：`npm run typecheck` 0 error、`node scripts/test-usage-scopes.mjs` → `TEST USAGE SCOPES OK`（23 项）、`npm test` 17 套全过。
- ⏱ **TTFT/TPS 占位符的稳定化纯函数内核**（对齐 PI-Desktop PR #3119，**尚未接进 UI**）（2026-12-25）：`src/renderer/src/composerMetrics.ts` 新增 `RuntimeHintParts`（`ttftSeconds` / `tpsText` / `estimated` / `running`）、`runtimeHintParts(input, metrics)` 与 `sameRuntimeHint(a, b)`：不再有「正在测量 TTFT… / 正在测量 TPS…」过渡态——没测到 TTFT 固定 `'0.0'`、没测到 TPS 给 `null`（UI 显示 `—`），`tpsText = String(Math.max(1, Math.round(tps)))` 与 `streamingTps` 取整一致；`metrics` **必传**，函数体不读时钟（`Date.now`/`performance.now`/`composerRuntimeMetrics(` 均不出现），供上层用 `sameRuntimeHint` 跳过未变化的状态更新。现有 8 个导出的签名与行为未改（46 项旧断言全过）。`scripts/test-composer-metrics.mjs` 新增 6 项断言（未运行 / 还没首个输出 / 有 TTFT 无 TPS / 有 TTFT+TPS / `estimated` 透传 / 同输入重复一致 + 判等），46 → 52 项。**注意**：`App.tsx` 的 placeholder 渲染、`tabular-nums` 与 i18n 文案尚未接线，本轮只落可测内核（下一阶段接）。验证：`npm run typecheck` 0 error、`node scripts/test-composer-metrics.mjs` → `TEST COMPOSER METRICS OK (52)`、`npm test` 17 套全过、`npm run check:ui` → `CHECK UI OK`。
- ⏱ **TTFT/TPS 占位符接进输入框（去掉「正在测量…」过渡态）**（2026-12-25，接上一轮内核）：`App.tsx` 的 `runtimeHint` 改用 `runtimeHintParts({ busy }, { ttftMs: liveMetrics?.ttftMs, tps: liveTps, estimated: liveTps !== undefined })`，busy 时统一渲染 `T('TTFT {seconds}s · TPS {tps} tokens/s', …)`：没测到 TTFT 显示 `0.0`、没测到 TPS 显示 `—`、估算值带 `≈`；`!busy` 仍返回 `''`（placeholder 的 busy/idle 三元组未动）；`streamingTps` 仍按**当前响应片段**算（不换成整轮，长任务不会变 1 tokens/s）。`composer.css` 加 `.composer-input::placeholder { font-variant-numeric: tabular-nums }` 防数字抖动。`i18n/parts/app.ts` 删掉两条过渡态 key 与已无人引用的 `TTFT {seconds}s · TPS ≈{tps} tokens/s`，保留新 key。`scripts/check-ui.mjs` 新增源码层断言「运行中占位文案已去过渡态（源码层）」（读 `App.tsx` 与 `i18n/parts/app.ts`，断言不含 `正在测量` 且 `App.tsx` 调用 `runtimeHintParts(`）。未使用 `sameRuntimeHint`（placeholder 是渲染期派生，不触发额外 setState，不为用它而引入 state/effect）。验证：`npm run typecheck` 0 error、`npm run build` 通过、`npm run check:ui` → `CHECK UI OK`（新断言 ✓）、`npm test` 18 套全过。
- 🖱 **follow 模式保留「向上滚轮意图」（移植 PI-Desktop #3139 / 修 #3132）**（2026-12-25）：问题——follow 只信「输入后短时间内到达」的 scroll，主线程忙时真实向上滚轮的 scroll 会晚到、被当成布局 clamp，下一帧又被拉回底部。新增纯函数 `src/renderer/src/upwardWheelIntent.ts`：`UPWARD_WHEEL_INTENT_FRAMES = 8`（≥ 6 帧 settle + 余量）、`isUpwardWheel`（`deltaY < 0 && !ctrlKey && |deltaX| <= |deltaY| && !nested`）、`createWheelIntent` / `armWheelIntent` / `tickWheelIntent` / `hasWheelIntent` / `claimWheelIntent`（`toTop < fromTop - 1` 才算真实向上位移，认领后清空）/ `cancelWheelIntent`。接线 `useReadingPosition.ts`：新增 `onWheel`（算 `nested` 可滚动祖先；向上则 arm 并启动自持 rAF 帧计数循环——**帧计数是唯一时钟**，卡顿时意图与 scroll 一起延后）、`onScroll` 在 `settling` 判据**之前**先认领意图（认领成功跳过 36px 贴底判据）、`follow` 与 `align` 都加 `!hasWheelIntent(...)`、`prepare()`/`scrollBottom()` 取消；**取消点不能放进 `stop()`**（它是 effect cleanup，每次 items 变化都会跑），改由 `pointerdown`/`keydown` 的 `onInteract`（先 `stop()` 再 cancel）负责。`App.tsx` 的 `.messages` 加 `onWheel={reading.onWheel}`。新增 `npm run test:wheel`（`scripts/test-upward-wheel-intent.mjs`，5 项：向上判据四反例 / 第 7 帧仍有效第 8 帧过期 / 向上位移认领一次清空、向下零位移不认领 / cancel 立即清空 / 无位移自然过期不误报离开跟随）并接入 `npm test`；README 套件数 18。验证：`npm run typecheck` 0 error、`node scripts/test-upward-wheel-intent.mjs` → `TEST UPWARD WHEEL OK`（5 项）、`npm test` 19 套全过、`npm run check:ui` → `CHECK UI OK`。
- 🧠 **阅读位置的「思考展开态」改按稳定 key 存（不再按下标）**（2026-12-25）：原先 `useReadingPosition.remember()` 用 `details.thinking` 的**下标**记录哪些思考是展开的，而「显示思考过程」开关会让已完成的 `details.thinking` 整块不渲染 → 下标错位、切会话回来会展开错的思考行。改为：`ThinkingRow.tsx` 对 `text` 做 FNV-1a 32 位（输入 `长度:文本` 避免歧义，输出 8 位十六进制）得到 `data-thinking-key`；`Bookmark.thoughts` 由 `number[]` 改为 `string[]`，`remember()` 只收集打开的 key、恢复时按 `n.dataset.thinkingKey` 匹配。**DOM 契约不变**（`details.thinking` 与 `summary` 原样保留，`foldMessages()` 与 `check:ui` 的 `.thinking-excerpt` 断言不受影响）；`expanded`/`tools` 仍按 `data-call-id`。已知取舍：两条完全相同的思考文本会得到同一 key（可接受，注释里写明）。验证：`npm run typecheck` 0 error、`node scripts/test-reading.mjs` 通过（exit 0）、`npm test` 19 套全过、`npm run check:ui` → `CHECK UI OK`。
- 📄 **超长用户消息默认只挂载前 1024 字符 + 「展开全文 / 收起」**（对齐 PI-Desktop #3162）（2026-12-25）：用户气泡原先对正文零限制（`white-space: pre-wrap`），粘贴几屏长文会把整条消息挂进 DOM 并撑满屏幕。新增纯函数 `src/renderer/src/userTextPreview.ts`：`USER_PREVIEW_LIMIT = 1024`、`userTextPreview(text, limit)` → `{ text, truncated, totalLength }`，短文本原样返回（不 trim、不改换行），超长截断且**不切半 surrogate pair**（第 `limit` 位落在 `0xD800–0xDBFF` 时少取 1 个）。`App.tsx` 把 `MessageRow` 的 `case 'user'` 抽成内部组件 `UserRow`（hooks 不进 `switch` 分支）：超长时气泡只渲染 `preview.text`，下方 `.user-preview-toggle`（`aria-expanded`，`T('展开全文')`/`T('收起')`）切换全文；`CopyMessage` 与编辑（`branch`）仍用完整 `item.text`；气泡仍是纯文本、`.bubble` 结构与 class 未动（外面套 `.row.user .user-stack` 纵向栈让按钮落在气泡下方右对齐）。`styles.css` 新增 `.user-stack` / `.user-preview-toggle`（只用 tokens，带 `:focus-visible` 与 hover）；`i18n/parts/app.ts` 新增 `展开全文`（`收起` 复用 `parts/turns.ts` 已有的）。新增 `npm run test:preview-user`（`scripts/test-user-text-preview.mjs`，9 项：短文本原样 / 恰好等于 limit / 超长 1 字符 / surrogate pair 边界 / 自定义 limit / `totalLength` 等）并接入 `npm test`；README 套件数 19。验证：`npm run typecheck` 0 error、`node scripts/test-user-text-preview.mjs` → `TEST USER TEXT PREVIEW OK`（9 项）、`npm test` 19 套全过、`npm run build` 通过、`npm run check:ui` → `CHECK UI OK`（「用户气泡右对齐」「用户气泡保持纯文本」等既有断言不变）。
- 🧭 **Tier 2 收尾：大会话打开体验（先量再动）+ 把度量脚本入仓**（2026-12-25）：先量后动手 —— 新增临时 CDP 探针实测 69 个会话：`loadMessages`（IPC 读+映射）最重只 **56ms**（434 项 / 3.42 MB），而真实点击打开到 `.thread` 渲染稳定是 **551ms**（最重 `483cbe80`，123 个子节点 / 384 个 `.row` / 4471 DOM 节点），`02a7383f` 316ms、`d71abfdb` 312ms。**结论：瓶颈是 React 渲染与 Markdown 解析，不是 IPC** → **不做分页/懒加载**（最多省 ~50ms，却要牵动搜索、导出 HTML、阅读位置、提问导航、`usageByReply`）。改做低风险优化：`App.tsx` 的 `openSession` 把 `setItems(history)` 包进 `startTransition`（大头渲染标为非紧急，先画侧栏高亮/输入框等即时反馈；`switching`/`pushNotice`/`setUsage`/`reading.prepare` 保持原优先级），并加注释说明「后续 `setItems(prev => …)` 在默认 lane，React 会 rebase 低优先级更新，`prev` 仍能看到 history」。**注意**：`switching` 会在 transition commit 前先变 `false`，所以发送 / 队列消费 / 分支编辑 / 输入框禁用这几处 `switching` 守卫会提前放开约数百 ms（更新顺序安全，已记录观察）。同时把度量探针入仓为 `npm run perf:open`（`scripts/perf-open-session.mjs`，`CC_PERF_PORT` 可换端口，先 IPC 计时排序、再对 `items > 0` 且非当前激活行的 top3 真实点击计时，`settledBy: rows|timeout`），README 命令表加一行。`.thread > *` 已有 `content-visibility: auto` + `contain-intrinsic-size: auto 96px`（未改）。验证：`npm run typecheck` 0 error、`npm test` 19 套全过、`npm run build` 通过、`npm run check:ui` → `CHECK UI OK`、`npm run perf:open`：`483cbe80` 422ms（P3 修好脚本后）→ 收尾实测 **374ms / rows 123 / rowNodes 384**（`settledBy: rows`），`02a7383f` 201ms（原 316ms）。
- 🐛 **修复「会话打开是空白」：`loadSessionItems` 加 `dir` 兜底**（2026-12-25）：度量时发现会话 `7180a166`（1.79 MB）`loadMessages` 返回 0 项。只读调研定位：该会话 jsonl 被 NUL 覆盖约 98.2%（5 段，原对话不可恢复），`listSessions` 摘要没有 `cwd`，cc-go 的 `sessionCwdIndex()` 因首行损坏 → `scanFileCwd()` 从后面行取到 `cwd = …\SpaceMit\riscv-ime-extension-spec`，**但文件物理上在父目录** `~/.claude/projects/C--…-SpaceMit/`；渲染层把这个 `cwd` 当 `dir` 传给 SDK 的 `getSessionMessages`，而 **SDK 只在 `dir` 编码出的项目目录里找 jsonl，找不到就返回 `[]` 不报错**（实测：带错 dir → 0 条 129ms；不带 dir → 3 条 18ms；带父目录 → 3 条 9ms）。`findSessionFiles()` 早就有「找不到再扫其余项目目录」的兜底，`loadSessionItems` 漏了。改法：把分页循环抽成 `fetchPages(dir)`，`let messages = await fetchPages(ref.dir)`，**若为空且带 `ref.dir` 再 `fetchPages(undefined)`**（不引入额外开销——正常会话仍只调 1 次）；不动 `sessionCwdIndex` / `findSessionFiles` / `loadSessionUsage*`，不回写缓存。新增 `npm run test:loadfallback`（`scripts/test-session-load-fallback.mjs`，5 项：dir 不匹配 → 调用序列 `[{dir:'D:/does-not-exist'}, {dir:undefined}]` 且结果非空 / dir 正常 → 只调 1 次且 `dir='D:/ok'` / 无 dir → 只调 1 次且 undefined / `withPatches` 路径不抛错）并接入 `npm test`（README 套件数 20）。验证：`npm run typecheck` 0 error、`node scripts/test-session-load-fallback.mjs` → `TEST SESSION LOAD FALLBACK OK`、`npm test` 20 套全过、`npm run build` 通过、`npm run check:ui` → `CHECK UI OK`、`npm run perf:open` 里 `7180a166` 由 **0 项 → 2 项**（IPC 179ms、点击打开 183ms；与调研「最多恢复 2 个 ChatItem」一致）。
- 🗂 **侧栏批量管理：批量归档 / 恢复 / 删除项目与会话**（2026-12-25）：**主进程**：新增 `src/main/bulkOps.ts` —— `bulkSetSessionArchived(refs, archived)`（串行调 `setSessionArchived`，按 sessionId 去重、空 sessionId 忽略，每条单独 try/catch，失败只记账不中断，`ok = failed.length === 0`，全部失败时 `error = failed[0].error`）与 `bulkDelete({ sessions, projects }, { backupDir })`（先逐个 `deleteSessionById`、再逐个 `deleteProjectByCwd`，**删除前各自备份**到 `userData/backups` 的 deleted-sessions / deleted-projects；项目去重 trim，空串与 `'(未知项目)'` 记入 `skipped` 而不是 failed；永不抛异常）；`shared/types.ts` 新增 `BulkItemResult` / `BulkArchiveResult` / `BulkDeleteResult` 与 `CcApi.bulkSetArchived` / `CcApi.bulkDelete`；`main/index.ts` 新增 IPC `sessions:bulkArchive` / `sessions:bulkDelete`（`done > 0` 时才 `notifySessionsChanged()`）；`preload/index.ts` 透出同名方法。**渲染层**：新增纯逻辑 `src/renderer/src/bulkSelection.ts`（`BulkSelection{projects[],sessions[]}`、`toggleProject/toggleSession/isProjectSelected/isSessionSelected/clearSelection/selectionCount/selectAll`、`planBulkArchive(sel, candidates, archivedProjects)` 按当前归档状态把已选项分到「归档 / 恢复」两组、`planBulkDelete(sel, candidates)`；候选里找不到的已选项忽略、已选项目下的已选会话不重复进删除计划、`dir` 取会话 cwd 为空时回退项目 cwd，全部纯函数不改入参）；新增组件 `BulkBar.tsx`（`.bulk-bar`：`已选 N 项` + `项目 p · 会话 s` + 全选/取消全选/取消选择/归档 N 项/恢复 N 项/删除所选/退出批量，按计数禁用）与 `BulkDialogs.tsx`（`BulkDeleteDialog`）；`ProjectRow.tsx` / `SessionRow.tsx` 新增可选 `bulkMode` / `selected` / `onToggleSelect`（批量模式下行首 `☐/☑` + `aria-pressed`，隐藏 `.project-kebab` / `.project-new` / `.session-kebab` 与菜单，禁用右键菜单；非批量模式行为不变）；`App.tsx` 接线：`bulk` / `bulkBusy` state、`bulkCandidates`（可见项目 + 可见会话）、`bulkArchivePlan`、`toggleBulkMode`（进入时展开全部项目）、`runBulkArchive(archived)`（会话走 `bulkSetArchived`，项目归档写 `settings.archivedProjects` 一次性合并）、`openBulkDelete` / `confirmBulkDelete`（**正在运行的会话或项目会被跳过**并提示，不批量停任务；删除后清理草稿、当前会话、项目的 `pinnedProjects` / `archivedProjects` / `projectAliases`）；`.sidebar-head-actions` 首个按钮是「批量 / 完成」开关，操作条渲染在 `.sidebar-head` 之后；`i18n/parts/bulk.ts` 新增 27 条英文并在 `i18n.en.ts` 合并；`project.css` 末尾追加 `.bulk-bar` / `.bulk-check` / `.project-row.selected` / `.session.selected` 等样式（`.session-main:has(> .bulk-check)` 切两列网格）。**测试**：`npm run test:bulkops`（`scripts/test-bulk-ops.mjs`，10 项：归档 3 条 / 恢复 2 条 / 重复 refs 去重 / 单条失败不中断后续 / 批量删除含备份与计数 / `'(未知项目)'` 进 skipped / 空入参与 undefined）与 `npm run test:bulkselect`（`scripts/test-bulk-selection.mjs`，25 项：切换与不可变、查询与计数、全选、归档计划状态分流与 dir 回退、忽略候选外选项、删除计划不重复计数、去重）都接入 `npm test`（README 套件数 20 → 22）；`scripts/check-ui.mjs` 新增 `m59` 段（只读：进入批量 → 全选 → 取消选择 → 单点项目勾选/取消 → 退出，**不点归档/恢复/删除**）与 5 条断言。验证：`npm run typecheck` 0 error、`node scripts/test-bulk-ops.mjs` → `TEST BULK OPS OK`、`node scripts/test-bulk-selection.mjs` → `TEST BULK SELECTION OK`、`npm test` 22 套全过、`npm run build` 通过、`npm run check:ui` → `CHECK UI OK`（5 条新断言全 ✓；REPORT `m59`：`checks 77 = 项目 8 + 会话 69`、`selectAllCount 已选 77 项`、`selectAllSplit 项目 8 · 会话 69`、`selectedRows 77 = pressedTrue 77`、全选按钮变 `取消全选`、`countAfterClear 已选 0 项`、首项目 `☐ → ☑` 且 `aria-pressed true → false`、`bulkModeExited true` + `kebabBack true`、`projectKebab 0 / sessionKebab 0`；`settings.json` 前后一致未被改写）。
- 🗜 **上下文压缩（/compact）降级适配：压缩边界行 + 默认折叠的压缩摘要 + 顶栏「压缩上下文」入口**（2026-12-25，对齐 PI-Desktop #2981）：上游 #2981 是「宿主侧全局压缩策略框架」，需要宿主拥有消息单元 / checkpoint / 可注册策略；cc-go 的压缩由 Claude Code CLI 自己决定，所以只做**只读展示 + 一个发送入口**，不参与压缩决策。**共享解析**：新增 `src/shared/compact.ts`（`isCompactBoundary` / `compactMetaFrom` 兼容 jsonl camelCase `compactMetadata` 与 SDK snake_case `compact_metadata` / `isCompactSummaryRecord` / `isLocalMetaText` / `parseLocalCommand` / `parseLocalCommandStdout` / `stripAnsi` / `formatFullTokenCount` 千分位不依赖 locale / `compactDroppedTokens` / `compactDurationSeconds` / `compactTriggerKey`）；`shared/types.ts` 的 `ChatItem` 新增 `{ kind: 'compact', id, trigger?, preTokens?, postTokens?, durationMs? }` 与 `{ kind: 'compactSummary', id, text }`，`AgentEvent` 新增 `{ type: 'compact', trigger?, preTokens?, postTokens?, durationMs? }`。**实时**：`main/agent.ts` 的 `system` 分支新增 `compact_boundary`（从 `KNOWN_SYSTEM_SUBTYPES` 移出）→ 发 `compact` 事件；`App.tsx` 的 `applyEvent` 加 `case 'compact'`（`closeAssistant` 后插入 `compact` 行，有 `postTokens` 时把状态行 `contextTokens` 改成压缩后的值）。**历史**：`main/sessions.ts` 的 `mapSessionMessages` 加 `system/compact_boundary` → `compact`；user 行先判 `isCompactSummary` → `compactSummary`（数组 content 用 `\n\n` 连接）；`isMeta` / `<local-command-caveat>` 跳过；`<command-name>` → notice `已运行本地命令 /compact`；`<local-command-stdout>` 去 ANSI → notice。**真实 SDK 踩坑**：`getSessionMessages` 默认 `includeSystemMessages: false` 会过滤掉 `compact_boundary`，`loadSessionItems` 改为传 `includeSystemMessages: true`；且 SDK 归一会丢掉 system 消息的 `subtype` / `compactMetadata`，所以当返回里含 system 消息时**只读**流式扫一遍原 jsonl，按 `uuid` 把 `subtype` 与 `compactMetadata` 合并回去（失败回退 SDK 原消息，不阻塞打开）；实测 69 个会话里 22 个会触发这次扫描，`loadSessionItems` 单次最慢 214ms、`a343f897` 50ms（与改前 46–56ms 同量级）。**渲染**：新增 `CompactRows.tsx`（`CompactBoundary` 渲染「上下文已压缩 · 手动/自动 · 387,736 → 4,818 tokens · 释放 382,918 tokens · 8.7 秒」；`CompactSummaryRow` **默认折叠**，折叠时不挂载正文，点「展开摘要 / 收起摘要」才渲染 `<Markdown>`，`defaultOpen` 供测试）+ `compact.css`（只用 tokens.css 已有变量）；`App.tsx` 的 `MessageRow` 加两个 case。**显式入口**：`SessionToolbar` 在归档/恢复与设置之间新增图标按钮「压缩上下文」（`compactDisabled` 时禁用并提示「先停止正在运行的会话再压缩上下文」）；`App.tsx` 的 `send` 加 `opts.keepDraft`（保留输入框草稿），新增 `runCompact()` 仅在非 `occupied` 且非 `switching` 时发 `/compact`。`exportHtml.tsx` 也带上 `compact` 行与折叠的 `compactSummary`。i18n：`i18n/parts/compact.ts` 新增 12 条英文并在 `i18n.en.ts` 合并。**测试**：新增 `npm run test:compactcore`（`scripts/test-compact-core.mjs`，13 项）、`npm run test:compactmap`（`scripts/test-compact-map.mjs`，7 项：kind 序列 `[user, assistant, compact, compactSummary, notice, notice, user]`、字段、notice 文案、无命令标记泄漏、数组摘要、**所有调用带 `includeSystemMessages: true`**）、`npm run test:compactrows`（`scripts/test-compact-rows.mjs`，7 项：手动/自动/仅 preTokens/默认折叠不挂载正文/展开渲染/5000 字折叠输出 <2000）都接入 `npm test`（README 套件数 22 → 25）；`scripts/test-session-toolbar.mjs` 改为 9 个快捷按钮并新增「压缩上下文」与禁用态断言；`scripts/check-ui.mjs` 顶栏断言改为 9 按钮 + 新增 `m60` 段（只读扫描、只点摘要折叠按钮：边界行文本正则 / 默认折叠正文未挂载 / 点开展开渲染 Markdown / 再点收起）与 4 条断言。验证：`npm run typecheck` 0 error、`node scripts/test-compact-core.mjs` → `TEST COMPACT CORE OK`、`test-compact-map.mjs` → `TEST COMPACT MAP OK`、`test-compact-rows.mjs` → `TEST COMPACT ROWS OK`、`test-session-toolbar.mjs` → `TEST SESSION TOOLBAR OK`、`npm test` 25 套全过、`npm run build` 通过、`npm run check:ui` → `CHECK UI OK`（新断言全 ✓；REPORT `m60`：`boundaryText 上下文已压缩手动387,736 → 4,818 tokens释放 382,918 tokens8.7 秒`、`meta 7699 字`、`expandedBefore false / bodyBefore false` → `expandedAfter true / actionAfter 收起摘要 / bodyAfter true / bodyLen 7400 / bodyHasMd true` → `expandedAgain false / bodyAgain false`；`settings.json` 前后一致）；真实 SDK 只读探针（会话 `a343f897-…`）→ `counts {"compact":1,"compactSummary":1,"assistant":1,"notice":2}`、`compact {trigger:'manual', preTokens:387736, postTokens:4818, durationMs:8711}`。

- 🐛 **修批量「取消全选」无效 + 压缩上下文误带草稿附件 + 斜杠命令发送后草稿残留 + 重开压缩会话状态行退回压缩前占用**（2026-12-25）：① 批量：`bulkSelection.ts` 新增纯函数 `toggleSelectAll(candidates, allSelected)`（已全选 → 清空，否则全选）；`App.tsx` 把全选判定抽成 `bulkAllSelected`（无候选 / 非批量时为 false）传给 `BulkBar`，`onSelectAll` 改用 `toggleSelectAll`，于是「取消全选」真的清空选择；`test-bulk-selection.mjs` 新增 3 项断言（25 → 28 项），`check-ui` m59 新增真实点击「取消全选」→ `已选 0 项` / 无分项 / 无选中行 / 无 aria-pressed / 按钮回「全选」断言。② 压缩上下文：`App.tsx` 的 `send(override, opts)` 新增 `opts.attachments` 覆盖草稿附件，`runCompact()` 传 `{ keepDraft: true, attachments: [] }`——不再把草稿里的图片/PDF 随 `/compact` 发给 CLI，附件仍留在输入框等待下一次正常发送。③ 斜杠命令：`pickPaletteItem` 对完整命令（exact）不再先 `setInput('/' + item + ' ')` 而是直接 `send('/' + item)`，避免 `clearSent` 拿渲染闭包的旧 `input` 与已同步改写的 `texts.current` 比较不相等导致草稿残留 `/compact `；非 exact 的补全（补空格不发送）行为不变。④ 历史用量：`main/sessionUsage.ts` 的 `TranscriptEntry` 增加 `subtype` / `compactMetadata` / `compact_metadata` / `postTokens` / `post_tokens`，新增 `compactPostTokens()` 兼容嵌套 camelCase、嵌套 snake_case 与顶层平铺（只认有限正数）；`lastTurnUsageFromTranscript` 遇 `system/compact_boundary` 把 `contextTokens` 设为 post tokens（之后若再有 assistant 仍由新 assistant 覆盖），修掉刚 `/compact` 完重开会话时消息区显示「387,736 → 4,818」而状态行仍显示压缩前占用的问题；`lastRequest` / `session` / 本轮 totals 语义不变；`test-usage-scopes.mjs` 新增 7 项断言（含真读 jsonl 时边界行不被工具结果预过滤丢弃）。
  - **验证**：`npm run typecheck` 0 error、`npm test` 25 套全过（含 `TEST BULK SELECTION OK` / `TEST USAGE SCOPES OK`）、`npm run build` 通过、`npm run check:ui` → `CHECK UI OK`（新增断言 ✓：`toggleClearClicked true / countAfterToggleClear 已选 0 项 / splitAfterToggleClear 0 / selectedRowsAfterToggleClear 0 / pressedTrueAfterToggleClear 0 / toggleBtnTextAfter 全选`）。
- 🧹 **修审阅剩余边界问题：本地命令输出 / 项目目录识别 / 浮层同步 / 提示与文案 / 导出与字数**（2026-12-25）：① `main/sessions.ts`：`mapSessionMessages` 把 `isMeta === true` 的跳过提前到 content 类型判断之前（数组 content 的 isMeta 行也跳过）；新增 `shared/compact.ts` 的 `isLocalCommandStdout` / `isLocalCommandStderr` / `parseLocalCommandStderr`，含 `<local-command-stdout>` 的行空输出也直接跳过（不再漏成带 XML 标签的 user 气泡），非空 stderr → notice(warn)；② `findProjectDirs` 改为扫描目录内全部 jsonl（原只查前 5 个），全部读不出 cwd 时才按编码目录名兜底认领，有可读 cwd 但与目标不符时不认领（防编码目录名碰撞误删）；③ `App.tsx` 实时 `compact` 事件同时更新 `usageScopes.lastTurn.contextTokens`（已展开的三档浮层立即反映压缩后占用）；④ `SessionToolbar` 新增 `compactDisabledReason`，切换会话禁用时提示「正在切换会话…」（i18n 补英文），不再误提示先停止任务；⑤ `BulkDeleteDialog` 去掉与备份矛盾的「无法撤销」文案，改为说明会话 / 项目记录各自的备份位置（i18n 同步更新）；⑥ 批量删除项目时把该项目下各会话的草稿也一并 `discardDraft`；⑦ `CompactSummaryRow` 与导出 HTML 的「N 字」改按码点计数（emoji 不再算 2 字）；`exportHtml.tsx` 的压缩边界行复用 `shared/compact` 拼出完整信息（手动/自动 · X → Y tokens · 释放 · 耗时），摘要 summary 带字数，`offline.css` 补 `.compact` / `.compact-summary` 样式。测试：`test-compact-core` 新增 2 项、`test-compact-map` 新增 1 组（空 stdout/stderr、stderr warn、isMeta 数组）、`test-compact-rows` 新增 2 项（9 项）、`test-delete-project` 新增 3 项（17 项）、`test-session-toolbar` 新增 2 项。
  - **验证**：`npm run typecheck` 0 error、`npm test` 25 套全过（含 `TEST COMPACT CORE OK` / `TEST COMPACT MAP OK` / `TEST COMPACT ROWS OK` / `TEST DELETE PROJECT OK` / `TEST SESSION TOOLBAR OK` / `TEST I18N OK`）、`npm run build` 通过、`npm run check:ui` → `CHECK UI OK`。
- 🔇 **修复未知事件弹「已忽略未知事件类型：…」+ fork 会话在界面上呈现层级关系**（2026-12-25）：① 事件噪音：`main/agent.ts` 的 `KNOWN_SYSTEM_SUBTYPES` 加入 `permission_check_status`；新增 `SILENT_MESSAGE_TYPES`（`tool_progress` / `tool_use_summary` / `auth_status` / `rate_limit_event` / `active_goal` / `keep_alive` / `control_request` / `control_response` / `control_cancel_request`，对照 SDK 的 `SDKMessage` 联合）并在 `handle` 默认分支静默忽略（导出 `isSilentMessageType` / `isKnownSystemSubtype` 供测试）；`noteUnknown` 不再发聊天区 notice，改为每遇到新类型发 `AgentEvent` 的 `ignored-event`（`{ type:'ignored-event', types }`，累计、同类只报一次），App 的 `applyEvent` 忽略该事件，`main/diagnostics.ts` 只把它记进诊断 events 环（不进 apiErrors）。② fork 层级：`main/sessions.ts` 读转录文件头 128KB 提取 `forkedFrom.sessionId`（`readHeadMeta`），把 `sessionCwdIndex` 重构为 `sessionMetaIndex`（`sessionMetaCache` 按 mtime+size 缓存 `{cwd,parentSessionId}`，cwd 回退顺序不变），`listProjectSessions` 给摘要填 `SessionSummary.parentSessionId`；渲染层新增纯函数 `sessionTree.ts`（`buildSessionTree`：父在可见集且非置顶时嵌套、DFS 保持顺序、置顶/rootIds 作根、父不可见时仍标 `forked` 并用 `titleOf` 取父标题、环保护；`storedParentMap` / `storedParentTitles` / `mergeBranchLinks`：转录派生链接与 localStorage 旧记录去重合并，优先实际 summary），`App.tsx` 侧栏按树顺序渲染并给侧栏会话传 `depth/forked/forkedFrom`，顶部分支导航改用 `mergeBranchLinks`（含终端/其他入口创建的分叉）；`SessionRow.tsx` 新增 `depth/forked/forkedFrom`，分叉行加 `.fork-child` + `--fork-depth` 缩进、标题前 `↳` 标记与「分叉自／分叉会话」提示，`styles.css` 加缩进与标记样式，i18n 补「分叉自「{title}」／分叉会话」英文；README 同步（测试套件 25 → 27，新增分叉层级说明与「编辑与分支」段落）。**测试**：新增 `npm run test:eventfilter`（`scripts/test-event-filter.mjs`，8 项：静默类型 / permission_check_status / 未知类型只发 ignored-event 不发 notice / diagnostics 记录）、`npm run test:sessiontree`（`scripts/test-session-tree.mjs`，18 项：平铺/父子孙/父不可见/stored 回退/置顶不嵌套/环/链接合并），`test:sync` 增 fork 夹具断言（9 项，含 parentSessionId 与缓存），`test:session-toolbar` 增分叉行断言；`scripts/check-ui.mjs` 新增 `m61` 段与 3 条断言（可跳过：无分叉数据时 skip）。
  - **验证**：`npm run typecheck` 0 error、`npm test` 27 套全过（含 `TEST SESSION TREE OK` / `TEST EVENT FILTER OK` / `TEST SESSION SYNC OK`）、`npm run build` 通过、`npm run check:ui` → `CHECK UI OK`（m61 实测：`.session.fork-child` depth=1、marginLeft 14、标题前 `↳` 且提示「分叉自「核对一下，当前仓库代码还有其他要修复或改进的吗？」」、父会话紧邻在前；打开分叉会话后 `branch-nav` 为 `["← 来源 · 核对一下，当前仓库代码还有其他要修复或改进的吗？"]`）。
- 🎚 **修复默认思考强度被 `maxEffortLevel` 顶成「最高」**（2026-12-25）：根因 —— SDK `Settings` 文档里 `effortLevel` 才是持久化的默认思考强度（low/medium/high/xhigh，用户可改），而 `maxEffortLevel` 只是**上限**（高于它的 `/effort` / `--effort` / 默认值会被 CLI 钳到它）；旧代码 `App.tsx` 在 `loadPreflight` 里把 `p.settings.maxEffortLevel` 直接 `setEffort`，把本机 `~/.claude/settings.json` 的 `maxEffortLevel: "max"` 当成了初始档位，同时完全没读 `effortLevel`。**改**：新增纯函数 `src/shared/effort.ts`（`EFFORT_LEVELS` / `isEffortLevel` / `isPersistedEffortLevel` / `clampEffort` / `normalizeEffort` / `parseModelEffortSettings` / `capabilityEfforts` / `resolveEffortPlan`）—— 默认值取自 `modelSettings.<模型>.effortLevel`（精确或去掉 `[1m]` 后缀的 key）→ 顶层 `effortLevel` → 回退 `high`；`maxEffortLevel`（per-model 优先，`max` 豁免顶层上限）只用于收窄可选档位并把默认/当前值向下钳制；模型能力表（`CLAUDE_CODE_MODEL_CAPABILITIES`）决定基础档位；`main/config.ts` 的 `readSettings` 增读 `effortLevel` 并解析 `modelSettings`（只留合法 `effortLevel` / `maxEffortLevel`，不带出其它字段），`shared/types.ts` 的 `SettingsSnapshot` 同步新增字段；`App.tsx` 删除「用 `maxEffortLevel` 设初始 effort」的逻辑，改用 `resolveEffortPlan` 生成默认与可选档位，并加一个 effect：每个预检结果只应用一次默认档位，之后只在模型能力/上限变化导致当前档位不可用时用 `normalizeEffort` 收敛（已启动的会话同时 IPC `setEffort`）。README 说明默认/上限语义。**测试**：新增 `npm run test:effort`（`scripts/test-effort.mjs`，20 项：用户场景 `effortLevel:high + maxEffortLevel:max` → 默认 high 而非 max、只设上限不设默认仍回退 high、上限 high/low 钳制默认可选项、能力表收敛、per-model 覆盖与 `max` 豁免、非法值忽略、`readSettings` 解析且不泄漏 apiKey），接入 `npm test`（27 → 28 套）。
  - **验证**：`npm run typecheck` 0 error、`node scripts/test-effort.mjs` → `TEST EFFORT OK`（20 项）、`npm test` 28 套全过、`npm run build` 通过、`npm run check:ui` → `CHECK UI OK`（真机 REPORT：`modelChip.level` 由「最高」变为「高」、`activeTick` 为「高」，模型支持的 5 档 `ticks` 仍齐全）。
- 🎨 **重做「编辑历史消息 / 重新生成」分支对话框样式**（2026-12-25）：原 `BranchEditor` 只有裸 `<strong>` + 段落 + 原生按钮，视觉与应用的设置/确认弹窗割裂。改为与 `.modal` 体系一致的卡片式对话框：640px 圆角 24px 弹窗（`--ds-bg-elevated-opaque` + `--ds-shadow-dialog` + 模糊 scrim），带分支图标 + 标题/说明的头部与右上角关闭按钮（×）；正文含「提问内容」标签、码点字数统计（`{n} 字`）、大号聚焦态 textarea（`--ds-field-inset-bg`、聚焦 accent 描边 + 柔光环、可纵向拉伸）、附件不可带入提示（warning 底 + 回形针图标）、错误内联提示（error 底）；底部左侧快捷键提示「Ctrl + Enter 发送 · Esc 取消」，右侧「取消」与主按钮「在新分支发送」（`button.primary`，创建中显示「创建中…」并禁用）。交互增强：`Ctrl/Cmd + Enter` 发送、`Esc` 取消、点遮罩关闭（`pending` 时阻止）、提交中禁用输入与按钮、编辑时清除旧错误、`aria-labelledby` / `aria-busy` 标注。新增 i18n 词条「提问内容 / 输入要发送的提问内容… / Ctrl + Enter 发送 · Esc 取消」。**验证**：`typecheck` 0 error、`test:i18n` 通过（803 条）、`npm run build` 通过、`npm run check:branches` → `Branch checks passed`（编辑旧提问 + 重新生成分支两条链路仍通）、`npm run check:ui` → `CHECK UI OK`；实机 CDP/Electron 截图核对浅色/深色两套主题（弹窗 640×424、圆角 24px、textarea 高 204px / 圆角 12px、按钮「取消 / 在新分支发送」、字数 36 字、快捷键提示正常）。

## Phase 1 验证记录（2026-12-26）· 外部会话增量同步 + Ctrl+K 正文搜索索引

**交付与接线**

- 搜索索引：新增 `src/main/searchIndex.ts`（`node:sqlite` 持久化增量索引、可选 FTS5 trigram）；`src/main/search.ts` 改为优先 SQLite，SQLite / 写入异常或运行时无 `node:sqlite` 时降级到内存 `(mtime, size)` 缓存；搜索前自动合并刷新，后台刷新用 `refreshSearchIndex()` 合并在飞请求并补跑一次。
- 外部同步：新增 `src/shared/sessionSync.ts`（用户按原生 `uuid`、助手按 `uuid` + 文本/思考内容块 variant、工具按 `callId` 去重合并，`findExternalUserTurnIndex` 外部新用户轮次识别、`decideSessionSync`、`createDebouncedRunner`）与 `src/main/sessionSync.ts`（`IncrementalTranscriptReader`、`SessionSyncService`）；只读监听当前打开会话的 jsonl，不写会话文件，首次读取只建基线。
- 接线：`src/main/index.ts` 启动后立即后台预热搜索索引（延迟 0）、项目目录变化时防抖 600 ms 刷新索引并通知 `SessionSyncService` / 侧栏；新增 IPC `sessions:watch` 与广播 `sessions:synced`；`src/preload/index.ts` 暴露 `watchSession` / `onSessionSynced`；`src/shared/types.ts` 给 `SessionSearchHit` 加消息级字段、给 `ChatItem` assistant 加原生 `uuid`、新增 `SessionSyncEvent`；`src/main/sessions.ts` 导出 `mapSessionMessages` / `findSessionFiles` 并写入 assistant 原生 `uuid`。
- 渲染层：`App.tsx` 按会话 token 重挂监听，`decideSessionSync` 忽略切换竞态；本地 SDK 长驻（`startedRef`）时忽略无外部新用户轮次的自身写盘，只有 `findExternalUserTurnIndex` 判定存在外部新用户轮次才在空闲时从该轮次起增量应用并只清 `startedRef`（下次发送重新 resume，不停止正在运行的任务），忙 / 切换中暂存并在空闲后合并；同步只替换消息条目，保留输入草稿与阅读位置，侧栏刷新保留已加载分页；`Library.tsx` 支持同一会话多条命中、角色标记、按 `score` / 时间排序与 `data-message-uuid`；`ThreadSearch.tsx` 打开后按 `messageUuid` 定位并高亮、居中目标消息（找不到时回退关键词），`library.css` 新增角色徽标与目标行样式。
- 测试脚本：新增 `scripts/test-search-sqlite.mjs`、`scripts/test-sync-incremental.mjs`、`scripts/test-sync-merge.mjs`、`scripts/test-sync-wiring.mjs`、`scripts/test-fts.mjs`、`scripts/test-jump-search.mjs`、`scripts/test-phase1-ui.cjs`；`package.json` 新增 `test:searchsqlite` / `test:syncinc` / `test:syncmerge` / `test:syncwiring` / `test:fts` / `test:jump`，`test:phase1` 串联以上 6 个无 GUI 纯测试，`test:phase1:ui` 单独跑界面验收。

**SQLite 路径与明文缓存**

- 路径：`~/.claude/cc-go/search-index.sqlite`（`searchDbPath()` = `path.join(os.homedir(), '.claude', 'cc-go', 'search-index.sqlite')`），每次调用实时取当前用户主目录；切换 `HOME` / `USERPROFILE` 时索引库天然隔离，不会串用户。
- 明文缓存：`messages` 表保存 `body` 与 `body_lower`（大小写折叠后的明文正文）、`message_uuid` / `role` / `timestamp` / `session_id` / `file_path` / `line_start` / `pending`；`files` 表记录 `size` / `mtime_ms` / `ino` / `offset` / `head_hash` / `tail_hash`（前缀与尾部各取 4 KB 做 SHA-256，`PREFIX_SAMPLE = 4096`）。这是由 `~/.claude/projects/*/*.jsonl` 可重建的本地明文缓存，不是加密存储。
- 增量与一致性：每文件按字节 `offset` 只读新增部分；读取后用 `stat` 校验文件未在读取期间变化，变化则回滚本次事务并保留旧记录下次重试；文件截断 / 替换 / 同长度替换 / inode 变化时清空该文件旧消息重建；删除会话文件后下一次刷新清理 `messages` 与 `files`。末尾未写完的半行不推进 offset，下次补全；无尾换行的完整 JSON 会标记 `pending = 1`，补换行后再删 pending 重读避免重复。
- 清理与重建：退出 CC Go 后删除 `~/.claude/cc-go/search-index.sqlite`（及可能存在的 `-journal` / `-wal` / `-shm`），下次启动后台刷新或搜索时自动重建；`resetSearchIndex()` / `resetSqliteSearchIndex()` 清空内存缓存并删除当前用户索引库与旁路文件（测试用临时 HOME 调用后清理）。schema `user_version = 2`：旧库（v1）原地保留数据并补建 FTS 后只 rebuild 一次，后续打开不重复 rebuild；比当前程序更新的版本先 drop 表后重建；无 fts5 环境清掉触发器保留 `instr` 路径，恢复支持后自动补建虚表并 rebuild。

**短词降级与检索语义**

- 只索引 user / assistant 行里的 `text` 正文（字符串 content 或 type=`text` 的内容块）；思考、工具入参、工具结果不索引，含纯 `tool_result` 的行在 `JSON.parse` 前预过滤。
- 支持 FTS5 trigram 时，长度 ≥ 3 个 Unicode 字符且不含 NUL 的查询走 `messages_fts MATCH` 短语（双引号转义为两个双引号）+ `instr` 精确子串复核；**少于 3 个字符**（如中文双字词「你好」、单字）自动退回 `messages` 表的 `instr(body_lower, ?)` 全表扫描，仍按字面子串匹配；FTS 查询抛错也退回 `instr`。
- 无 `fts5 / trigram` 时索引库不保留虚表 / 触发器；运行时没有 `node:sqlite` 时退回内存 `(mtime, size)` 缓存路径，不创建 SQLite 索引库。相关性按命中次数、大小写完全一致加分、用户提问略优先汇总，每会话取最佳命中消息与前后 35 / 70 字符片段。
- 边界：只扫描当前用户 `~/.claude/projects/<项目>/*.jsonl`；不做云端同步或跨用户共享；原始转录已损坏的部分无法从缓存恢复；内存路径同样会跳过读取中断的文件内容（下次重读）。

**外部同步边界**

- 只监听当前打开的会话文件，自动发现时先按 `ref.dir` 编码目录查找，找不到再扫全部项目目录；监听事件带 `token` 与内部 `generation`，切换会话后旧异步检查丢弃。
- 首次读取原 JSONL 只建立基线，不推送 `snapshot`（历史消息由 SDK / `loadMessages` 加载）；打开时文件尚不存在、打开期间新建时首次内容推送 `snapshot`。增量追加只读新增字节；末尾半行等待补全；截断 / 替换 / inode 变化 / 同大小改 mtime / mtime 回退 / 完整行损坏 / 读取中断回退全量读取并推送 `snapshot`（带 `fallback`，内容无变化时不推送）；追加改写了已有条目（如 `tool_result` 回填 / 同一 assistant 消息合并）时推送 `snapshot`；文件删除 / 移动时释放读取器，后续文件变化重新发现；`dispose()` 后不再推送。
- 渲染层策略：会话或 token 不匹配 `ignore`；本地 SDK 长驻（`startedRef`）时无外部新用户轮次的自身写盘（含快照）`ignore`，出现外部新用户轮次时空闲 `apply`（从该轮次起增量应用，随后只清 `startedRef` 让下次发送重新 resume，绝不强停任务），本地忙或切换中 `defer` 并在空闲后按 `coalesceSessionSyncEvents` 合并；非 SDK 忙 / 切换中同样 `defer`；合并时用户按 `uuid` 覆盖、助手按 `uuid` + 文本 / 思考内容块 variant 保留同 `uuid` 多块、工具按 `callId` 更新，非唯一键条目追加；快照相同内容保持原数组引用；同步只动消息列表，不清草稿、不改当前会话 id，阅读位置在应用前记住、应用后恢复。

**验证状态（只记录实际运行结果）**

| 检查 | 结果 |
|---|---|
| `npm run test:searchsqlite`（最终验收实跑，合成临时 HOME） | **18/18**，`TEST SEARCH SQLITE OK`（中文 / 代码子串、思考与工具不入索引、≥3 字 FTS 路径、相关性排序、增量追加、半行、无尾换行、截断与同长度替换、删除清理、持久化、用户目录隔离、`refreshSearchIndex` 并发、无 SQLite 降级不建库） |
| `npm run test:syncinc`（最终验收实跑，合成临时 HOME） | **23/23**，`TEST SYNC INCREMENTAL OK`（首次只建基线、reader 全量 / 增量 / 不重读，append / snapshot，半行，tool_result 回填 snapshot，截断与坏行回退，自动发现，切换竞态，dispose） |
| `npm run test:syncmerge`（最终验收实跑） | **36/36**，`TEST SYNC MERGE OK`（同 uuid 多内容块保留、外部新用户轮次识别、SDK 长驻 / 忙时 / 切换中决策、忙时暂存合并、防抖执行器） |
| `npm run test:syncwiring`（最终验收实跑） | **19/19**，`TEST SYNC WIRING OK`（消息级搜索字段、启动 / 文件变化刷新接线、`sessions:watch` / `sessions:synced`、首次只建基线、外部轮次只重置 `startedRef`、同步保留草稿与阅读位置、列表分页保留） |
| `npm run test:fts`（最终验收实跑） | **13/13**，`TEST FTS INDEX OK`（FTS 建表与触发器、MATCH 转义、≥3 字与中文短词回退、增量 / 替换 / 删除同步、v1→v2 迁移只 rebuild 一次、假阳性 `instr` 复核、无 FTS 回退与恢复重建） |
| `npm run test:jump`（最终验收实跑） | **7/7**，`TEST JUMP SEARCH OK`（按 `score` / 时间排序、时间戳缺失回退 `lastModified`、同一消息去重、角色与片段保留、比较不改写原对象） |
| `npm run typecheck`（最终验收实跑） | **通过（exit 0）**，`typecheck:node` 与 `typecheck:web` 均 0 error |
| `npm run test:phase1`（最终验收实跑） | **通过（exit 0）**，串行跑完 `test:searchsqlite` → `test:syncinc` → `test:syncmerge` → `test:syncwiring` → `test:fts` → `test:jump`，全部输出 `TEST ... OK` |
| `npm run test:search`（最终验收实跑） | **通过（exit 0）**，`TEST SEARCH INDEX OK`（13/13） |
| `npm run test:loadfallback`（最终验收实跑） | **通过（exit 0）**，`TEST SESSION LOAD FALLBACK OK`（5/5） |
| `npm run test:i18n`（最终验收实跑） | **通过（exit 0）**，`TEST I18N OK`（10/10，扫描 805 条文案） |
| `npm run build`（最终验收实跑） | **通过（exit 0）**，生成 `out/main/index.js`、`out/preload/index.mjs`、`out/renderer` |
| `npm run test:phase1:ui`（最终验收实跑，先 build，隐藏运行本地 Electron） | **通过（exit 0）**，输出 `Phase 1 UI checks passed`：隐藏窗口加载 `out/renderer`，只通过回环 HTTP 与 mock `window.cc` 使用合成数据（临时 `userData`，不 import `out/main`、不碰 `~/.claude`、不启动真实代理 / 网络）；断言外部 `append` 同步新增消息并保留输入框与 localStorage 草稿，`Ctrl+K` 命中按 `messageUuid` 定位重复词第二条（高亮并滚动可见，不落在第一条），最后 `startAgent` / `sendPrompt` 调用均为 0 |
| `git diff --check`（最终验收实跑） | **通过（exit 0）**；仅输出工作区既有 `src/main/search.ts` 的 LF→CRLF 提示，无空白错误 |

## Phase 2 开发记录（2026-12-26）· 正文优先与工具过程渐进展开

**范围与约束**

- 参考 OpenChamber 的「正文为主、工具过程渐进展开」阅读体验，在保留 Claude 原生结构（用户 / 助手 / 工具 / 思考 / 通知 / 轮次摘要的原始条目顺序，原生 `uuid` 与工具 `callId`，工具结果与失败状态，轮次边界）的前提下重做会话时间线与工具详情展示；不改变主进程会话读取、搜索索引与第一阶段外部同步协议。
- 仅使用现有 `node_modules` 与合成数据，不安装依赖、不改锁文件、不读取真实用户会话或凭证。界面新增文案使用 `T('中文键')`（`i18n/parts/app.ts`、`misc.ts` 已补对应英文条目，后续统一核对字典）；样式只引用现有主题变量，并适配窄屏。
- 只读 / 纯前端呈现：不改写会话 JSONL，不新增代理或网络行为；第二阶段 UI 验收尚未完成，本文只记录验收方法，不计为通过项。

**时间线与正文为主（`src/renderer/src/conversation.css`、`App.tsx`、`Markdown.tsx`）**

- 用户消息改为右侧气泡（`.row.user` + `.user-stack` / `.bubble`），助手正文不再套大卡片，直接按 Markdown 排版；`.message-actions` 低干扰操作只在悬停、聚焦时显现，触屏（`hover: none`）半透明常显，显隐不改变布局。
- 历史行与流式行区分：`data-timeline-state="history|streaming"`；流式助手行带 `.is-streaming`、`streaming-status`（“生成中…”圆点 + 文案），完成前不挂复制 / 重新生成操作；完成后才出现操作组与用量胶囊。
- `MessageRow` / `UserRow` 导出并保持 `React.memo`；分支入口改成稳定回调 `openBranchEdit` + 原始 `branchPrompt` / `branchRetry`，流式更新时历史行不再收到新的内联回调；`TimelineRun`、`TimelineSummary`、`TimelineQuestionRail` 使用 `memo` 与 `sameItemRefs` / `questionItemsRef`，仅末尾正在变化的行重渲染。
- 长对话保留 `content-visibility: auto` 与按行类型的 `contain-intrinsic-size`；流式行、查找命中行（`:has([data-find-target])`）和键盘焦点行强制完整渲染，行仍留在 DOM 中，查找 / 问题导航 / 按索引恢复阅读位置不变。
- `Markdown.tsx` 抽出静态 `REMARK_PLUGINS` / `REHYPE_PLUGINS` / 组件映射；流式输出用 `useDeferredValue` 合并高频更新（未传 `streaming` 时按 350 ms 静默窗口自动识别），输出 `.md-streaming`、`data-streaming`、`aria-busy`；不启用 raw HTML，链接拦截 `javascript:` / `data:` / `vbscript:` 后交给系统浏览器，离线导出图片降级为替代文字。`markdown.css` 适配窄屏表格 / 代码块、长代码折叠渐隐与流式光标，并遵循 `prefers-reduced-motion`。

**活动摘要与工具过程（`activityGroups.ts`、`Reading.tsx`、`activity.css`）**

- `readingRows` 只把**连续 2 个及以上工具调用**（可夹纯思考）折叠为执行组；单个工具、带正文的助手消息、通知、用户消息、轮次边界一律原样保留。
- 新增 `activityGroups.ts`：`toolCategory` 将工具归为「探索 / 修改 / 运行 / 联网 / 子代理 / 其他」（`TodoWrite` 归其他、`WebSearch` 归联网优先于探索）；`segmentActivity` 只合并相邻同类活动，纯思考附着在相邻工具段（开头思考并入随后工具段，整段纯思考才单独成段），正文 / 通知 / 轮次边界单独标记 `boundary` 且绝不并入活动摘要；段 key 由首条目的 `callId` / `id` 稳定推导，流式追加保持不变；`segmentSummary` / `summarizeSegments` 输出中文摘要，`activeActivity` / `describeToolActivity` / `runningActivityLabel` 生成“执行中：正在…”的当前活动文案。
- `ExecutionRun`：完成态默认折叠（`aria-expanded="false"`）且不挂载子条目（按需展开），执行中默认展开；摘要按钮带 `data-activity-summary`、语义摘要、`run-progress` 当前活动（`data-active-call-id` / `data-active-tool`）、失败徽标 `run-error` / `has-error`、非运行态未返回提示「有调用未返回」；用户手动展开 / 收起优先于运行态默认值（`resolveRunExpanded`）。展开后按原始顺序渲染，并套语义分段标题（`data-activity-kind` / `data-activity-key`），失败段单独提示。
- `activity.css` 使用主题变量实现摘要换行、当前活动脉冲、失败红色徽标、段标题色点与窄屏（≤560px）自动换行；`prefers-reduced-motion` 关闭动画。

**工具卡片 / 文件差异 / 轮次摘要（`ToolCard.tsx`、`FileDiff.tsx`、`TurnSummary.tsx`、`tool-details.css`）**

- `ToolCard` 默认单行摘要（工具名、目标、变更行数、完成 / 运行中… / 失败状态），点击才展开输入 / 结果 / 差异；多行命令与 URL 压成单行截断，`Read` 摘要含偏移与条数，`Task` 摘要含子代理类型与描述；失败卡默认折叠但红色边框、左侧强调线、失败状态和错误结果展开可见；结果区新增“复制”，`Task` 子线程仍按需加载。
- `FileDiff` 新增复制 diff（统一格式）与 `.tool-diff` / `.diff-failed` 样式，默认截断 200 行并提供展开剩余行；`ToolPreview` 仍保留权限弹窗所需的命令 / 差异 / 子代理预览。
- `TurnSummary` 折叠态头部紧凑展示文件数、`+ / −` 累计、工具调用次数、失败 / 无结果、耗时、输入 / 输出 token（`k` / `M` 缩写）与费用，并保留复制摘要；展开后才挂载 `turn-details`（文件变更、测试与构建命令、失败记录、完整用量），其中文件差异以 `limit={160}` 渲染。`tool-details.css` 统一工具卡、差异、摘要与窄屏（≤640px）样式。

**阅读位置 / 滚动 / 外部同步衔接（`useReadingPosition.ts`、`App.tsx`、`test-sync-wiring.mjs`）**

- 新增纯函数 `scrollFollowAfterMove` / `markFreshAfterItems` / `anchorScrollCorrection`：真实向上滚轮意图认领或主动上移立即停止贴底跟随（即使仍在 36 px 阈值内），折叠把 `scrollTop` 夹到底部时不误停；贴底时恢复跟随并清除「有新内容」；恢复旧书签仅在书签不贴底时点亮提示。
- `prepare(id, keepFresh = false)` 新增 `keepFresh`：同步应用新内容时 `App.tsx` 调用 `reading.prepare(view.sessionId, true)`，保留用户上滚后现有的「有新内容」状态（不因同步清掉提示），切换会话仍清空 fresh 与 `seen` 基线；`App.tsx` 同步路径只替换消息条目，仍保留草稿与阅读位置。
- 「有新内容」底部按钮通过 `data-fresh` 与文案 `T('有新内容')` 显示；点击回到底部重置 fresh 并同步 `lastTop`。真实用户点击展开 / 收起（工具卡、摘要、执行组、思考行）时按被点击行锚定视口，程序化恢复与「全部展开 / 折叠」不改滚动；展开把底部推远时停止自动跟随。历史恢复用 rAF + `ResizeObserver` + 600 ms 兜底对齐，`content-visibility` 懒布局下仍保持位置。
- 更新 `scripts/test-sync-wiring.mjs`：原 `reading.prepare(view.sessionId)` 字面量断言已过时，改为严格匹配 `reading.prepare(view.sessionId, true)`，并同时断言 `useReadingPosition.ts` 的 `prepare(id, keepFresh = false)` 与 `if (!keepFresh) setFreshState(false)`，验证「同步保留 fresh 提示」的新语义（未放宽断言，检查数仍为 19）。

**窄屏与主题**

- 新增 / 调整 `conversation.css`（≤720 / ≤480px）、`activity.css`（≤560px）、`tool-details.css`（≤640px）、`markdown.css`（≤640px）的窄屏规则；所有颜色走现有主题 / 语义变量，支持浅色 / 深色与 `prefers-reduced-motion`。
- `App.tsx` 增加 ≤700px 窄屏断点：侧栏自动收起为浮层状态，标题栏按钮切换浮层，点遮罩 / `Esc` / 选择或新建会话后收起；宽屏 `sidebarOpen` 偏好不被窄屏改写，回到宽屏恢复原状态。

**测试与接线**

- `package.json` 新增 `test:phase2`（`node scripts/test-reading.mjs && node scripts/test-activity.mjs && node scripts/test-timeline.mjs && node scripts/test-tool-details.mjs`）与 `test:phase2:ui`（`electron scripts/test-phase2-ui.cjs`）；新增 `scripts/test-activity.mjs`（活动分类、分段、摘要、当前活动、执行组 SSR，34 项）、`scripts/test-timeline.mjs`（阅读 / 滚动纯函数、时间线行渲染、memo 约束、CSS 约束，14 项）、`scripts/test-tool-details.mjs`（工具卡 / 差异 / 轮次摘要 / Markdown，21 项）与 `scripts/test-phase2-ui.cjs`（第二阶段界面验收脚本，见下）。

**第二阶段界面验收方法（进行中，尚未计为通过）**

- 先执行 `npm run build`，再运行 `npm run test:phase2:ui`（等价于 `.\node_modules\.bin\electron.cmd scripts\test-phase2-ui.cjs`）。
- 脚本启动隐藏的本地 Electron 窗口加载 `out/renderer`，通过回环 HTTP 与 mock 的 `window.cc` 注入合成数据（临时 `userData`，不 import `out/main`、不读取 `~/.claude`、不启动真实代理或网络请求，最后断言 `startAgent` / `sendPrompt` 调用均为 0）。
- 计划验收项：助手正文默认可见且完成态工具组折叠；活动摘要为语义文本并按原生顺序排列；失败在折叠态可见；摘要展开 / 收起按顺序显示工具详情，工具结果与失败输出可展开；上滚后收到外部追加不强制拉到底部且保留输入框与 localStorage 草稿；430×860 窄屏展开全部工具时页面无横向溢出；输出 `out/test/phase2-wide.png` 与 `out/test/phase2-narrow.png` 截图。当前只记录方法，验收结果待实跑后补充。

**验证状态（只记录实际运行结果）**

| 检查 | 结果 |
|---|---|
| `npm run test:phase1`（本代理实际运行，2026-12-26） | **通过（exit 0）**，`test:searchsqlite`（18/18）→ `test:syncinc`（23/23）→ `test:syncmerge`（36/36）→ `test:syncwiring`（19/19，含更新后的 `prepare(view.sessionId, true)` keepFresh 语义断言）→ `test:fts`（13/13）→ `test:jump`（7/7），全部输出 `TEST ... OK` |
| `npm run test:phase2`（本代理实际运行，2026-12-26） | **通过（exit 0）**：`Reading tests passed`、`TEST ACTIVITY OK (34/34)`、`TEST TIMELINE OK`（14/14）、`TEST TOOL DETAILS OK`（21/21） |
| `npm run typecheck`（已确认通过） | **通过（exit 0）**，`typecheck:node` 与 `typecheck:web` 均 0 error |
| `npm run test:wheel`（已确认通过） | **通过（exit 0）** |
| `npm run test:turnusage`（已确认通过） | **通过（exit 0）** |
| `npm run test:thinking`（已确认通过） | **通过（exit 0）** |
| `npm run check:md`（已确认通过） | **通过（exit 0）** |
| `npm run build`（已确认通过） | **通过（exit 0）** |
| `npm run test:phase1:ui`（已确认通过） | **通过（exit 0）**，隐藏 Electron + 合成数据 + mock IPC，不读取真实会话 |
| `npm run test:phase2:ui`（第二阶段界面验收） | **进行中**，本文只记录方法，尚未计为已验证项 |

**最终 UI 验收记录（2026-12-26）**

- 先执行 `npm run build`，再运行 `npm run test:phase2:ui`（仅用现有 `node_modules`、合成数据与 mock IPC，临时 `userData`，未读取真实会话/凭证、未启动真实代理、未改锁文件）：控制台真实输出 `Phase 2 UI checks passed (wide 2882x1802 306235B, narrow 862x1722 173525B)`，exit 0。
- 验收覆盖：正文默认可见、完成态工具组折叠、活动摘要语义与原生顺序、失败折叠态可见、工具结果/失败输出可展开、上滚后外部追加保留阅读位置与草稿、长代码块默认折叠并可经对话内查找展开居中、窄屏无横向溢出、侧栏开关后 `.chat` 至少占视口 90% 且正文可读；截图输出 `out/test/phase2-wide.png` 与 `out/test/phase2-narrow.png`。
- 本次验收未修改产品代码，未放宽任何断言。

**check:developer 回归修复记录（2026-12-26）**

- 失败定位：第二阶段 `ExecutionRun` 完成态默认折叠且折叠时不挂载子条目，旧脚本在 `q('.run-toggle').click()` 同一 tick 立即 `qa('.tool-head')`，此时工具卡尚未挂载，列表为空，随后查询 `.tool-head .change-count` 命中 `null` 导致 `executeJavaScript` 抛出通用错误（`Script failed to execute...`）。属测试脚本对旧版「工具卡常驻 DOM」的假设过时，不是产品回归。
- 修改 `scripts/check-developer.cjs`：新增 `waitFor` 轮询（50 ms，超时 3 s，保留最后错误），点击 `.run-toggle` 后先等待 `.run-steps .row.tool` 下 3 个 `.tool-head` 挂载，再点击 `.run-steps .tool-head` 展开，并等待 3 个 `.tool-body .file-change` 挂载后才继续原断言；等待选择器适配新的 `.run-steps .row.tool` 层级。原有断言、期望数值与后续点击顺序全部保留（58 行代码、`+2 −2`、`无原文`、`未应用`、290 行差异、2 个 `diff-pair .add`、文件未被改写）。
- 验证：仅使用现有 `out` 构建与脚本自带合成 mock IPC，未重新安装依赖、未改锁文件、未读取真实会话或凭证；执行 `npm run check:developer`（PowerShell）实际输出 `Developer UI checks passed`，exit 0。

## 第三阶段 · 多窗口、上下文趋势与分支树（本地开发版）

- 主进程以 WebContents ID 区分窗口，隔离 AgentHost、审批回调、会话文件观察器、窗口控制和通知。会话行菜单可以在新窗口打开指定记录，侧栏也可直接新建窗口。独立窗口槽保留同项目、同会话的不同草稿。副窗关闭时释放连接并拒绝待处理审批，主窗保留托盘行为。
- 同一进程内检查会话所有权，拦截重复启动和被占用的会话、项目删除，包含批量删除。SDK 初始化或重置会话后更新归属。状态提示区分其他窗口的执行、待审批与已连接。刷新列表时对比上次成功加载的记录，约一分钟内标示近期写入，排除首次加载和追加分页。无法据此认定外部进程身份，也不防止不同会话并行编辑相同磁盘文件。
- 上下文趋势按单次请求输入展示，包含压缩节点、已知缓存构成及窗口上限来源。当前 SDK 声明支持的 /context、/compact 可在空闲且输入区无内容时预填，仍由用户发送。分支树支持跨分页汇集、根节点和当前分支定位、键盘切换，缺失和循环关系显式标记。
- 无界面回归入口为 npm run test:phase3。先运行 npm run build，再用 npm run test:phase3:ui 执行三个独立 Electron 界面脚本。分支树与上下文测试仅挂载组件和合成数据。多窗口脚本复用第一阶段回环服务器与合成历史，只接通窗口相关的真实 IPC，预检、模型与历史数据通过 mock 提供。三个脚本均使用临时 userData。
- 本次已核验 node scripts/test-parallel.mjs、node scripts/test-sync-wiring.mjs、node scripts/test-i18n.mjs、两套 TypeScript 检查及 electron-vite build。electron scripts/test-parallel-ui.cjs 通过，两扇隐藏窗口分别保留草稿、指定会话自动打开、可查询窗口状态、关闭副窗后主窗仍可读写。并发启动、消息路由、权限隔离、停止及删除保护使用合成 AgentHost 验证，未对真实 Claude 进程或账户执行联调。

## 新对话默认权限

- 入口为「设置 → 对话 → 新对话默认权限」。应用偏好 permissionStrategy 支持 global、fixed、remember。旧配置保持 fixed + default。全局模式只读 Claude 用户设置中的 permissions.defaultMode，仅向渲染层返回校验过的模式。缺失、损坏、未知值和无记忆记录均回退到 default。
- fixedPermissionMode 与 lastPermissionMode 分开保存。仅会话顶栏或输入区成功的手动选择更新记忆值。SDK 状态回报不参与记忆。跨窗口广播仅在权限偏好变化时发出，其他窗口已有草稿、附件、会话或手动选择时保留当前模式。恢复历史先回到 default。设置页提示绕过权限确认的风险。
- 已验证 node scripts/test-permission-defaults.mjs、node scripts/test-parallel.mjs 和主进程 TypeScript 检查。仅使用临时配置和模拟窗口，未连接真实 Claude。权限专项脚本为 npm run test:permission-defaults。界面验收需先 npm run build，再运行 npm run test:permission-ui。
- 合成 Electron 界面验收和渲染层异步权限测试均已通过。test:permission-defaults 串联存储与异步测试，覆盖过期响应、手动选择优先、非法模式和 IPC 失败回退。

## 对话导航 · Pi Web 风格目录

- 右侧导航条按轮次排列，悬停展开提问与回复目录，支持锁定悬停预览和键盘定位。目录可跳转到提问、回复或具体标题。
- `minimapModel.ts` 按用户消息分轮，统计顶层工具调用。展开时按需解析已完成回复，优先显示顶层一到三级标题，回退到首段。嵌套标题计入 DOM 偏移，代码围栏内的文字不会成为标题。用弱引用复用历史消息的大纲。将锁文件中已有的 unified 与 remark-parse 声明为直接开发依赖，版本不变。
- 合成测试 `node scripts/test-minimap.mjs` 通过，覆盖空会话、连续提问、思考和工具内容隔离、Markdown 标题偏移、代码围栏、流式回复、历史复用和一万轮编号。界面验收入口为构建后的 `npm run test:minimap:ui`。

### 导航锁按钮按下时跳动与漏点
- 全局按钮按下缩放覆盖了锁按钮的居中位移。1280 像素宽的合成窗口中，锁向右移动 15.3 像素，页面宽度增加 12 像素，聊天区高度与版本栏位置变化 6 像素。在左边缘内 3 像素处按下后松开无法切换。
- 锁改为自动外边距居中，节点使用独立 translate，两个点击区域禁用按下缩放。解锁后从锁按钮移入轨道也能恢复目录。
- 验证通过 build、typecheck、test:preview、test:minimap、test:minimap:ui。Electron 合成鼠标按住 180ms，中心与左缘各单击一次均切换，按钮、聊天区、版本栏和页面宽度保持不变。
