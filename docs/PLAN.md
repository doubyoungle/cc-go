# CC Go（Claude Code CLI 宿主）—— 可行性评估与实施规划

> 版本：v0.1（2026-12-18）　撰写依据：本机 Windows 11 + Claude Code CLI 2.1.348 + `@anthropic-ai/claude-agent-sdk@0.3.352` 的**实测验证**，以及对本机已安装 PI-Desktop（Electron, `app.asar`）的架构拆解。
> 相关文档：[PLAN.html](./PLAN.html)（同内容可读版）

---

## 0. 结论摘要

**可行性：高。** 不需要自建网关、不需要复刻 provider 适配层、不需要自己实现会话存储。Claude Code CLI 本身已经暴露了完整的 headless 协议（`-p --input-format stream-json --output-format stream-json`），官方 `@anthropic-ai/claude-agent-sdk` 更进一步把「会话列表 / 读取 / 改名 / 分叉 / 删除 / 设置解析 / 权限回传」都做成了正式 API。

因此本项目的核心思想一句话概括：

> **桌面端只是 CLI 的一个宿主（host），不是 CLI 的替代品。**
> 配置（`~/.claude/settings.json`、`~/.claude.json`、项目 `.claude/`）、认证、模型与供应商、会话 JSONL、技能与 MCP —— 全部由用户本机的 `claude` 读写，桌面端**只读复用**，写操作仅走官方 API 或用户显式确认的局部文件。

与 PI-Desktop 的关键差异（也就是本项目要解决的问题）：

| | PI-Desktop | 官方 Claude Desktop | **CC Go（本项目）** |
|---|---|---|---|
| Agent 内核 | 自带 `sidecar.js`（pi agent runtime）| 闭源内置 | 本机 `claude` CLI（唯一真相源）|
| 模型/供应商配置 | 自己一份 `~/.pi/agent/models.json` | 自己的界面，需 `sonnet*`/`haiku*` 前缀 | **直接读 `~/.claude/settings.json`** |
| 会话存储 | `~/.pi/agent/sessions`（自有格式）| 云端为主 | **`~/.claude/projects/**.jsonl`（与终端共用）** |
| 未登录 Claude 账号 | — | 基本不可用 | **完全可用**（走用户自己的 `ANTHROPIC_BASE_URL` / token / 网关）|
| 需要本地模型名转换网关 | — | **必须**（否则供应商不认 `sonnet` 前缀）| **不需要**，模型 id 原样传给 CLI |

---

## 1. 目标与边界

### 1.1 必须做到（MVP 范围）

1. **项目与对话管理**：读取 `~/.claude/projects/` 下全部历史会话，按项目目录分组、搜索、排序；打开任意历史会话继续对话。
2. **新建 / 继续 / 分叉 / 改名 / 归档 / 删除**会话，全部通过官方 SDK 会话 API。
3. **模型与供应商零配置复用**：模型下拉直接来自用户 `settings.json`（`modelPicker.options`、`model`、`env`）+ 可选 `/v1/models` 探测；不在应用内另存一份模型库。
4. **流式对话**：思考块、正文、工具调用、工具结果、用量与成本、上下文占用，全部实时渲染。
5. **权限审批**：`canUseTool` 回调弹窗（允许一次 / 总是允许 / 拒绝并给理由），与 `--permission-mode`（default、acceptEdits、plan、auto、bypassPermissions、dontAsk）联动。
6. **诊断**：CLI 版本、登录状态、`ANTHROPIC_BASE_URL` 连通性、模型是否被识别、上次错误原文。

### 1.2 明确不做

- 不实现自己的 LLM 调用层（不直连 Anthropic / OpenAI 兼容接口生成回答）—— 除了**可选的** `GET /v1/models` 探测，且失败不影响主流程。
- 不管理 OAuth 登录流程（交给 `claude auth login`，桌面端只展示 `claude auth status` 结果）。
- 不复刻 Claude Desktop 的 Artifacts、云端 Projects、Remote MCP 等闭源特性。
- 不打包/不修改 Claude Code CLI 二进制（合规，见 §8.9）。
- 不实现 composer 里等价于终端 REPL 的全部 slash 命令；只转发 CLI 在 `init` 事件里自报的 `slash_commands` 列表（排除 `terminal_slash_commands`）。

---

## 2. 技术可行性：现场实测证据

以下均为本机真实执行结果（Windows，`claude.exe` 2.1.348，网关 `http://127.0.0.1:3425`，token 模式）。

| # | 验证项 | 命令/方式 | 结果 |
|---|---|---|---|
| 1 | CLI 具备完整 headless 协议 | `claude --help` | 确认存在 `-p`、`--input-format stream-json`、`--output-format stream-json`、`--include-partial-messages`、`--include-hook-events`、`--replay-user-messages`、`--permission-prompts host`、`--session-id`、`--resume`、`--fork-session`、`--model`、`--effort`、`--permission-mode`、`--settings`、`--setting-sources`、`--mcp-config`、`--agents`、`--forward-subagent-text`、`--prompt-suggestions`、`--no-session-persistence` 等 |
| 2 | 流式协议端到端可用 | `claude -p "..." --output-format stream-json --verbose --include-partial-messages --model deepseek/deepseek-flash[1m]` | 输出 14 行 JSON：`system:init` → `system:status` → 9×`stream_event` → 2×`assistant` → `result:success`，正文返回「可用」 |
| 3 | `init` 事件信息量足够撑起 UI | 同上 | 含 `session_id`、`model`、`tools[27]`、`mcp_servers`、`permissionMode`、`slash_commands[50+]`、`terminal_slash_commands`、`agents`、`skills`、`apiKeySource`、`claude_code_version` |
| 4 | `result` 事件含成本/上下文 | 同上 | `total_cost_usd: 0.074`、`usage`、`modelUsage.<model>.contextWindow: 1048576`、`maxOutputTokens`、`num_turns`、`is_error`、`subtype`、`ttft_ms` |
| 5 | 会话确实落盘到与终端同一位置 | 检查 `~/.claude/projects/` | 生成了 `C--Users-Administrator--pi-desktop-scratch-...-smoke2/<uuid>.jsonl`（176 KB），`entrypoint: "sdk-cli"`、`cwd`、`sessionId` 齐全 |
| 6 | 官方 SDK 会话 API 可用 | `import { listSessions, getSessionMessages, resolveSettings } from '@anthropic-ai/claude-agent-sdk'` | `listSessions()` 返回 12 个项目的会话，字段含 `sessionId/summary/customTitle/cwd/lastModified/fileSize/createdAt/archived/tag`；`getSessionMessages()` 正常返回消息；`resolveSettings()` 返回 `effective.model`、`env` 全部键、以及**带文件路径的 provenance** |
| 7 | 权限审批可回传宿主机 | `query({ options: { canUseTool } })` 让模型写文件 + 执行 PowerShell | `canUseTool` 被调用（`Write`），授权后文件确实写入 `proof.txt=ok`，`result.subtype=success`、`num_turns=3`、文件校验通过 |
| 8 | 模型列表可自动发现（可选增强） | `GET http://127.0.0.1:3425/v1/models` | 200，返回 `id / display_name / context_window / max_output_tokens / modalities / pricing / reasoning_levels / supported_parameters / native_endpoints` |
| 9 | 认证状态可机器读取 | `claude auth status` | JSON：`loggedIn:true`、`authMethod:"oauth_token"`、`apiProvider:"firstParty"`、`configDirectory`、`projectsDirectory` |
| 10 | 用户配置形态（关键前提） | 读 `~/.claude/settings.json` | 含 `model`、**`modelPicker.options[]`（label/description/model；撰写时 7 项，随后被用户精简为 1 项）**、`env.ANTHROPIC_BASE_URL/AUTH_TOKEN/DEFAULT_*_MODEL`、`CLAUDE_CODE_MODEL_CAPABILITIES`（每模型 effort 档位）、`maxEffortLevel`、`autoCompactWindow`、`statusLine` |
| 11 | SDK + 平台二进制可安装 | `npm i @anthropic-ai/claude-agent-sdk` | 成功，装到 `claude-agent-sdk`、`claude-agent-sdk-win32-x64`（自带原生 CLI 2.1.352）、`@anthropic-ai/sdk` |
| 12 | 构建链在本机可用 | `npm config get registry` → npmmirror；探测 electron 镜像 | 200（需设 `ELECTRON_MIRROR` 走 npmmirror；`api.github.com` 本机 403）|
| 13 | PI-Desktop 架构参照 | 解析 `app.asar` | Electron + electron-vite：`out/main`(10.7 MB) / `out/preload` / `out/renderer`（React，含 `ChatSurface`、`WorkPanel`、`SettingsDestinationContent`、`PluginsPage`、`ScheduledPage`）+ `resources/agent-runtime/sidecar.js` + `resources/bin/pi-desktop-host-core.exe`(Rust) |
| 14 | 会话可见性过滤规则 | `listSessions({ dir, includeProgrammatic: false })` | 该目录里 App 建的 `sdk-cli` 会话被过滤（1 → 0）；`true` 时可见 |
| 15 | `sdk-cli` 会话能否在终端续聊 | `claude -p --resume <uuid>` 与 `claude -p --continue` | 均成功（分别返回「继续」「可」），`-c` 命中的正是 `sdk-cli` 会话 |
| 16 | 终端 `/resume` 交互列表 | 非 TTY 下运行 `claude --resume` | 被拒（「--resume starts an interactive session…」），需真实终端才能观察列表 |
| 17 | 终端 `/resume` 隐藏规则（源码） | 读 `sdk.mjs` 的 `_K()` / `Rze()` / `sK()` | 仅当 `entrypoint ∈ {sdk-cli,sdk-ts,sdk-py}`，或 `nestedSession:true`，或 `sessionKind ∈ {daemon,daemon-worker}` 时隐藏 |
| 18 | `CLAUDE_CODE_ENTRYPOINT` 可控性 | `--print` 搭配不同环境值各跑一次 | `cc-go`/`claude-desktop`/`local-agent`/`mcp`/`unknown-host-xyz` 均被原样记录；`cli` 被强制改写为 `sdk-cli` |
| 19 | 真终端 `/resume` picker（PTY 实测） | `node-pty` 起 `claude --resume`，同目录一条 `sdk-cli` + 一条 `cc-go` 会话 | 列出 `cc-go` 会话、**不列** `sdk-cli` 会话；`listSessions({includeProgrammatic:false})` 一致（1 vs 0） |
| 20 | entrypoint 对能力面与提示词的副作用 | 对比 `system:init` 与 `prompt_snapshot` | `cc-go`：28 工具（+Artifact×3）/ 6 agents（+claude-code-guide）/ 20 skills / 53 slash / 提示词 +968 字符；`sdk-cli` 基线 25/5/19/52；`local-agent` 32/6/**2**/35 |
| 21 | SDK `Options.env` 语义与宿主标识 | 读 `sdk.d.ts` | `env` **替换**整个子进程环境（非合并）；`CLAUDE_AGENT_SDK_CLIENT_APP` 用于在 User-Agent 中标识宿主 |
| 22 | **新 env 下模型选取仍读 settings.json（用户级）** | `CLAUDE_CODE_ENTRYPOINT=cc-go` 且不传 `--model`，与默认 `sdk-cli` 对照 | 两者 `system:init.model` 都是 settings.json 的 `deepseek/deepseek-flash[1m]`；`api-request-route=customEndpoint/token`（证明 settings 里的 `ANTHROPIC_BASE_URL`/`ANTHROPIC_AUTH_TOKEN` 生效）；`api-request.params` 的 `model`、`output_config.effort` 完全一致 |
| 23 | 项目级 / 本地级 settings 覆盖仍生效 | 造 `.claude/settings.json`（`project-scoped/model-x`）与 `.claude/settings.local.json`（`local-scope/model-y`） | `init.model` 依次为 `local-scope/model-y`（local 胜 project）；同目录换回 `sdk-cli` 结果相同 → 优先级链未被 entrypoint 影响 |
| 24 | **生产路径：SDK `query()` + `options.env` 注入** | 不传 `model` 选项，`env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'cc-go', CLAUDE_AGENT_SDK_CLIENT_APP: 'cc-go/0.1.0' }` | `init.model = deepseek/deepseek-flash[1m]`（= settings.json）、`tools = 28`、`result = success`、会话 `entrypoint = cc-go` |
| 25 | 模型下拉来源与 entrypoint 无关 | 读 `~/.claude/settings.json` 的 `modelPicker.options` | 应用在 host 侧直接读文件，不经过 CLI，也不受注入 env 影响；`resolveSettings()` 的 provenance 指向同一文件 |

### 2.1 实测中发现的、会直接影响设计的细节

1. **第三方模型会被 CLI 打上 `unrecognized_model` 警告**（stderr）：
   `[claude-code:unrecognized_model] {"model":"bailian-token-plan/kimi-k3.1-pro[1m]","query_source":"sdk"}`。这是**非致命**警告，不能当作启动失败；UI 应把它收进诊断面板而不是弹错误框。
2. **上游 429 时 CLI 会静默重试并长时间不退出**：实测配额耗尽（`Bailian Token Plan: quota exhausted`）后进程持续重试 >2 分钟无输出。桌面端**必须**：把 `system:api_error` 事件即时显示出来、给出「中断」按钮、并设置可配置的首次响应超时。
3. **会话 JSONL 的 entry 类型远多于 `user/assistant`**：本机已观察到 `api-request-route`、`queue-operation`、`attachment`（`environment/model/deferred_tools_delta/agent_listing_delta/skill_listing/instructions/session_context/date/prompt_snapshot`）、`atis-latch`、`api-request-shape`、`api-request-blob`、`api-request`、`last-prompt`、`system:api_error`。渲染层必须**白名单消费 + 未知类型静默跳过**，否则每次 CLI 升级都会白屏。
4. **`api-request-blob` / `api-request-shape` 会把完整请求体写进 JSONL**：实测一次极短对话就产出 176 KB 会话文件，历史会话有 2 MB 级。列表与渲染必须增量解析、跳过 blob，否则内存与 IO 会失控。
5. **同一条 assistant 消息会分多条 entry 落盘**（实测同一 `message.id` 出现 2 条：一条只有 thinking、一条是正文）。`getSessionMessages()` 返回里也保留了这些重复，前端**必须按 `message.id` 合并**。
6. **`modelPicker` 不在 SDK 的 `Settings` 类型里**（SDK 侧无此字段），它是 CLI 的 UI 专属配置 → 模型下拉必须**额外直接读 `settings.json` 原文**。
7. **`getSessionMessages()` 只返回 user/assistant/system 三类**，attachment 等上下文默认被过滤（可用 `includeSystemMessages` 调整）——这正好适合聊天视图；但「原始记录」视图需要自己读 JSONL。
8. **SDK 会把整棵设置树解析出「谁提供的」**（`provenance.model → {source:"user", path:"C:\\Users\\Administrator\\.claude\\settings.json"}`）→ 可以直接做一个「当前模型来自哪个文件」的透明视图，这是 PI-Desktop 做不到的。
9. `canUseTool` 返回 `updatedPermissions: PermissionUpdate[]`（`addRules` + `destination: session/project/user`）即可实现「总是允许」，**由 CLI 自己落盘**，桌面端不必手写 `settings.local.json`。
10. 实测 `document`/`image` 属于 `SDKUserMessage.message.content` 支持的 block 类型（见 `sdk.d.ts`），图片/文件附件可行。
11. **终端 `/resume` 的隐藏规则（源码级确认）**：`sdk.mjs` 的 `_K(head, tail)` 只在这三种情况下隐藏会话 —— `entrypoint ∈ {sdk-cli, sdk-ts, sdk-py}`、`nestedSession: true`、`sessionKind ∈ {daemon, daemon-worker}`。因此用 `CLAUDE_CODE_ENTRYPOINT=cc-go` 起的会话会被终端列表正常显示（已用真 TTY 验证）。
12. **`CLAUDE_CODE_ENTRYPOINT` 可控但取值要挑**：任何非 `sdk-*` 值都会多出 Artifact 三件套与一段提示词；`local-agent` 会把 skills/slash 砍到 2/35（不可用）；`cli` 会被强制改回 `sdk-cli`；`cc-go`、`mcp` 接近基线能力集。详见 §10.1。
13. **`Options.env` 是整体替换子进程环境**（不是合并），必须自己展开 `process.env`；SDK 另提供 `CLAUDE_AGENT_SDK_CLIENT_APP` 供宿主标识自己。
14. **每发一条用户消息，CLI 都会重新发一次 `system:init`**（实测 `init` 次数 = 轮数，session id 不变）。因此 UI 不能假设 init 只出现一次；`slash_commands` / `terminal_slash_commands` 取最新一次即可。
15. **运行时切换能力**：`Query.setPermissionMode()`、`Query.setModel()`、`Query.applyFlagSettings({ effortLevel })` 都是 SDK 控制请求，**只在流式输入（长驻）模式下可用**；`effort` 也可以在 `query()` 的 options 里给初值。已接入 M2。
16. **权限建议的实际形态**（M3 实测）：默认模式下 `Write` 的 `canUseTool` 只给一条 suggestion —— `{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }`，也就是「总是允许」等价于「本会话后续自动接受编辑」，**不会**在 `~/.claude/settings.json` 里写 addRules 规则。只有 CLI 给得出 addRules 建议时才会真正落盘到 `localSettings`/`projectSettings`/`userSettings`；UI 按 `destination` 分组展示、把用户选中的那一组回传给 `updatedPermissions` 即可。
17. **子代理**：`Options.forwardSubagentText: true` 会把子代理的文本/工具调用以 `parent_tool_use_id` 转出来（M3 已接入，归到 Task 工具卡的嵌套时间线）；历史会话用 `listSubagents(sessionId, {dir})` + `getSubagentMessages(sessionId, agentId, {dir})` 按需加载（实测真实会话返回 42 条、含 tool 条目）。

---

## 3. 架构设计

```
┌──────────────────────────── Electron 主进程（Node，可信） ─────────────────────────────┐
│                                                                                        │
│  SettingsService        ConfigReader(只读)      SessionService        Diagnostics      │
│  (UI 偏好, 自有目录)     读 ~/.claude/settings   listSessions()        claude auth status│
│                         ~/.claude.json           getSessionMessages()  /v1/models 探测   │
│                         .claude/*.json           rename/fork/delete    CLI 版本校验      │
│                                                  fs.watch 增量索引      stderr 采集       │
│                                                                                        │
│  AgentHost（每会话一个活着的 query）                                                    │
│    ├─ SDK: query({prompt: AsyncIterable, options})                                     │
│    ├─ canUseTool → IPC 弹窗 → 用户决定 → PermissionResult(+updatedPermissions)          │
│    ├─ 事件归一化/合并/脱敏 → 批量推给渲染进程                                            │
│    └─ 进程树监管（超时、崩溃恢复、退出清理）                                             │
└────────────────────────────────────────────────────────────────────────────────────────┘
                    │ contextBridge + IPC（preload，白名单通道）
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ 渲染进程（React + TS，无 Node 权限）                                                    │
│    Sidebar（项目→会话树、搜索、归档） │ ChatSurface（消息/思考/工具卡/diff/子代理）     │
│    Composer（模型·effort·权限模式·附件·slash 面板） │ WorkPanel（文件/终端/子代理）      │
│    PermissionDialog │ DiagnosticsPanel │ SettingsDialog（UI 偏好 + 只读配置来源）        │
└────────────────────────────────────────────────────────────────────────────────────────┘
                     │ stdio（stream-json）        │ 文件系统（只读 + 官方 API 写）
              claude CLI（自带二进制或系统 CLI）  ~/.claude/**  ~/.claude.json
```

### 3.1 技术选型

| 层 | 选型 | 理由 |
|---|---|---|
| 壳 | **Electron + electron-vite + electron-builder（NSIS）** | 与 PI-Desktop 同构，可直接借鉴其 `main/preload/renderer` 分区；本机无 Rust（Tauri 需装工具链）；`ELECTRON_MIRROR=https://registry.npmmirror.com/-/binary/electron/` 已验证可达 |
| UI | React 19 + TypeScript + Tailwind + zustand | 组件化聊天界面最快；PI-Desktop 也是 React |
| 渲染 | react-markdown + shiki(代码高亮) + KaTeX | Mermaid/图表（PI-Desktop 打包了 mermaid+cytoscape，体积大）放 M4 可选 |
| 长列表 | 虚拟滚动（@tanstack/react-virtual）+ 增量解析 | 2 MB 会话必需 |
| Agent | **`@anthropic-ai/claude-agent-sdk`（推荐）** | 需要 `canUseTool` 交互权限 → 必须用 SDK 的 control 协议；自己实现 stdio control 报文成本与风险都更高。备选：自行驱动 `claude -p --permission-prompts host` 并手写协议（不推荐） |
| 持久化 | 应用自有目录存 UI 偏好（`app.getPath('userData')`），**不存模型/供应商** | 与「配置只认 `~/.claude`」原则一致 |
| 语言 | TypeScript 端到端 | 与 SDK 类型定义（694 KB `sdk.d.ts`）直接对接 |

### 3.2 执行二进制与环境注入（已定）

SDK 自带 `claude-agent-sdk-win32-x64`（CLI 2.1.352），用户系统 CLI 是 2.1.348。

- **建议默认**：用 **SDK 自带二进制**（协议与 SDK 版本严格配对，最稳）。设置项提供「跟随系统 `claude`」开关，走 `pathToClaudeCodeExecutable`。
- 无论哪个二进制，读的都是同一份 `~/.claude/**`，**配置复用不变**。
- 启动时在诊断面板显示两者版本，并提供「系统 CLI 更新了」提示。
- 子进程环境（每次 spawn 注入，依据见 §10.1）：
  - `CLAUDE_CODE_ENTRYPOINT=cc-go` → 会话记为 `cc-go`，终端 `/resume` 可列出；
  - `CLAUDE_AGENT_SDK_CLIENT_APP=cc-go/<version>` → 宿主自我标识（进 User-Agent）；
  - `Options.env` 是**整体替换**子进程环境，必须 `{ ...process.env, ... }`；
  - 首次会话落盘后校验 JSONL 的 `entrypoint`，不符则告警并回退默认 `sdk-cli`。

---

## 4. 核心模块设计要点

### 4.1 配置复用层（只读）

- 目录发现：优先 `claude auth status` 返回的 `configDirectory` / `projectsDirectory`（自动尊重 `CLAUDE_CONFIG_DIR` / 环境差异），回退到 `~/.claude`。
- 读取顺序（与 CLI 一致，低→高）：user → project → local → managed；直接调用 `resolveSettings()` 拿 `effective` + `provenance`，不要自己合并。
- 模型相关字段：`model`、`modelPicker.options[]`、`env.ANTHROPIC_MODEL`、`env.ANTHROPIC_DEFAULT_{HAIKU,SONNET,OPUS}_MODEL`、`env.ANTHROPIC_SMALL_FAST_MODEL`、`env.CLAUDE_CODE_MODEL_CAPABILITIES`（解析出每模型可用 effort 档位，直接驱动 effort 选择器）、`maxEffortLevel`、`autoCompactWindow`。
- 写入策略：**默认全只读**；仅三类允许写，且都要二次确认 + 备份 + 原子写（写临时文件后 `rename`）：
  1. 会话改名/打标签/归档/删除 → 只用 SDK 官方函数；
  2. 权限「总是允许」→ 用 `canUseTool` 返回的 `updatedPermissions`，由 CLI 落盘；
  3. 极少数用户显式勾选的高级项（如写入 `effort`）→ 写入 `settings.local.json` 优先，不碰用户级 `settings.json`。

### 4.2 模型与供应商列表（三级来源，级联降级）

1. `modelPicker.options[]`（用户已手工整理好 `label`/`description`/`model`，如「DeepSeek-V4.1-Flash 路 DeepSeek」）→ **首选，展示 label + description**；当前 `model` 高亮为默认项。
2. 从 `env` 推导默认模型（`ANTHROPIC_MODEL`、`DEFAULT_SONNET/OPUS/HAIKU`、`SMALL_FAST`）→ 以别名展示（如「默认 / 小快模型」）。
3. 可选：对 `ANTHROPIC_BASE_URL` 发 `GET /v1/models`（带同一 token）→ 若能返回，则补全为更丰富的下拉（`display_name`、`context_window`、`modalities`、`pricing`、`reasoning_levels`），并缓存（带 TTL，不落进 `~/.claude`）。
4. 始终保留「手动输入模型 id」入口：`--model` 接受任意字符串。
5. **供应商**本身不新建实体：下拉里用「分组标题」表示来源（`settings.json` 的 `ANTHROPIC_BASE_URL` 主机 / `modelPicker` 描述里的 "via magpie"）。设置页只读展示 `baseURL + 认证方式(oauth/api_key/token) + provenance 文件路径`，并提供「验证连通性」按钮。

### 4.3 会话与项目管理

- 列表：`listSessions({ dir?, limit, offset, includeWorktrees })`；桌面端作为 SDK 消费者用默认 `includeProgrammatic: true`（**必须**，否则看不到 App 自己建的 `sdk-cli` 会话，也看不到别的 headless 会话）。
- 按 `cwd` 分组为「项目」；项目也可来自 `~/.claude.json` 的 `projects` 键（含 `hasTrustDialogAccepted`，用于提示「该目录尚未在终端被信任过，首次权限行为可能与终端不同」）。
- 会话条目显示：`customTitle ?? summary`、`lastModified` 相对时间、`gitBranch`、`tag`、`archived`、大小。
- 首屏免全量扫描：先用 `limit` 分页（如 100）+ `offset` 加载更多；对 `~/.claude/projects/<encoded>` 做 `fs.watch` 触发**节流后的**列表刷新（重命名/新建时立刻反映）。
- 目录名编码规则已实测：`C:\Users\Administrator\.pi-desktop\scratch\...\smoke2` → `C--Users-Administrator--pi-desktop-scratch-...-smoke2`（非字母数字一律替换为 `-`）。仅在兜底直接读目录时使用；主路径走 SDK。
- 打开历史会话：`getSessionMessages(sessionId, { dir, limit })` 拉历史 → 归一化渲染；续聊用 `query({ options: { resume: sessionId, cwd } })`。
- 分叉：「从此处分叉」用 `forkSession()` 或在 query 上 `forkSession: true`；新建用 `--session-id`（SDK `sessionId` 选项）以支持 UI 先乐观建卡片。
- 子代理：`listSubagents()` / `getSubagentMessages()` 做可展开的内嵌视图；实时用 `--forward-subagent-text` 的等价 SDK 选项把子代理事件带 `parent_tool_use_id` 地转发出来。

### 4.4 对话执行引擎

- **单会话长驻 query**：`prompt` 传 `AsyncIterable<SDKUserMessage>`，从而支持「回合中追加消息 / 排队 / 交互式权限响应」；空闲超过 N 分钟再回收进程（保留 `session_id`，下次用 `resume` 重连）。
- 事件归一化白名单（实测存在）：
  - `system:init` → 会话元信息（model、tools、slash_commands、agents、skills、version）
  - `stream_event` → 增量 delta（文本/思考/工具参数）
  - `assistant` → 完整消息块（按 `message.id` 与 delta 合并，避免重复渲染）
  - `user` → 工具结果（`parent_tool_use_id` 归属到对应工具卡）
  - `system:api_error` → 内联错误横幅（含原文）
  - `result` → 回合结算（成本、`usage`、`contextWindow`、`num_turns`、`is_error`、`stop_reason`）
  - 其余一律**丢弃并计数**（诊断面板显示「已忽略 N 类未知事件」），不抛错。
- 中断：`Query.interrupt()`；硬停用 `AbortController` + 进程树 kill（Windows：Job Object 或 `taskkill /T`）。
- 首次响应超时可配置（默认 90 s）→ 提示「上游可能在限流/网关无响应」，附「查看 stderr / 中断」。

### 4.5 权限与审批

- 由 `canUseTool(toolName, input, { signal, suggestions })` 驱动：
  - 弹窗内容：工具名、结构化参数（Bash/PowerShell 显示命令、Edit 显示 diff、Write 显示目标路径与大小）、风险标记；
  - 三个按钮：**允许一次** / **总是允许（写入 `destination`：本次会话 / 本项目 / 全局）** / **拒绝并附理由**；
  - 「总是允许」直接把 SDK 给出的 `suggestions` 转成 `updatedPermissions` 回传；
  - 会话级模式切换：`default / acceptEdits / plan / auto / dontAsk / bypassPermissions`（后两者需二次确认；`bypassPermissions` 还需 `allowDangerouslySkipPermissions`）。
- plan 模式：渲染 ExitPlanMode 的审批卡（允许执行 / 继续规划）。

### 4.6 体验对齐终端 REPL 的清单

| 终端能力 | 桌面端实现 |
|---|---|
| `/` 斜杠命令 | 用 `init.slash_commands` 建面板，剔除 `terminal_slash_commands` |
| `@` 文件引用 | 本地文件模糊搜索拼进正文（不依赖 CLI） |
| 图片/文档附件 | `SDKUserMessage.message.content` 里的 `image`/`document` block |
| effort 档位 | 解析 `CLAUDE_CODE_MODEL_CAPABILITIES` → 映射 `--effort`/SDK `effort` 选项 |
| `/compact` | 作为普通消息发送即可（由 CLI 处理） |
| 上下文/成本 | `result.modelUsage[model].contextWindow` + `total_cost_usd` → 环形进度 + 累计花费 |
| statusLine | 可选：M4 再支持把 `statusLine.command` 的输出显示在底栏 |
| 会话恢复 | `resume` / `forkSession`；并用「终端继续」按钮生成 `claude --resume <id>` 的一键复制命令 |

### 4.7 预检与诊断面板

- `claude auth status` → 登录方式、config dir、projects dir（本项目已实测为 JSON）。
- `claude --version` vs SDK 内置版本。
- 网关探测：`GET {ANTHROPIC_BASE_URL}/v1/models`（2 s 超时）→ 通则显示模型数；不通则提示「网关未启动，回答会失败」。
- 模型识别：捕获 stderr 的 `unrecognized_model` → 软提示。
- 保留最近 N 条 stderr 与最近一次 `system:api_error` 原文，支持一键复制上报。

---

## 5. 界面设计（对齐 ChatGPT Desktop / PI-Desktop 观感）

- **左侧栏**：顶部「新建对话（选项目）→」；项目分组折叠；会话行（标题/时间/分支/tag/归档灰显）；底部「诊断」入口与版本号。
- **窗口**：不用系统标题栏；自绘 46 px 标题栏（左：侧栏开关 / 新会话，中：当前会话标题，右：最小化 / 最大化-还原 / 关闭），整条为拖拽区、控件区 `no-drag`。会话行 hover 出「⋯」（或右键）弹菜单：重命名 / 从此处分叉 / 归档·恢复 / 删除（行内二次确认，运行中禁删）；侧栏有「显示已归档」开关。状态：**已实现**（M3 之后，见 §10.6）。
- **主区**：`ChatSurface` —— 用户消息右对齐紧凑气泡；助手消息 Markdown + 折叠思考块；工具调用为可折叠卡片（图标 + 一行摘要 + 展开参数/结果），Edit/Write 显示 diff + 文件路径；错误为红色横幅；回合结算为细灰条（耗时 / 首字 / tokens / 成本）。
- **底部 Composer**：左侧模型下拉（label + 描述，当前项打勾）、effort、权限模式徽章（带颜色）；右侧附件、发送/中断（回合中变为 ⏹）。
- **右侧 WorkPanel**（沿用 PI-Desktop 概念）：本次会话改动文件列表、命令输出、子代理树。
- **权限弹窗**：阻塞式，Enter=允许一次，Esc=拒绝。
- **主题**：auto / light / dark；字体与代码块跟随系统。
- 中文优先，预留 i18n。

---

## 6. 里程碑与工期（单人，含自测）

| 里程碑 | 内容 | 验收标准 | 估时 |
|---|---|---|---|
| **M0 骨架与冒烟** | electron-vite + React + TS 工程；主进程 SDK 接入；单会话流式对话；预检面板 | 选定目录 → 新建会话 → 看到流式回答与 `session_id`；会话文件出现在 `~/.claude/projects` | 2–3 天 |
| **M1 会话/项目管理** | 侧栏项目树、分页列表、历史加载、续聊、改名/分叉/归档/删除、`fs.watch` 刷新 | 终端里已有的 12 个项目/上百会话全部可见可续；与终端交替使用同一会话不损坏 | 4–6 天 |
| **M2 交互完备** | 长驻 query + 消息队列、中断、slash 面板、`@` 引用、图片附件、模型/effort/权限模式切换、上下文与成本 | 一个回合中追加消息、切换模型再问、发图、打断均正常 | 5–8 天 |
| **M3 权限与工具渲染** | `canUseTool` 弹窗三按钮、`updatedPermissions`、diff 卡、命令输出卡、子代理内嵌视图、未知事件容错 | 覆盖 Write/Edit/Bash-PowerShell/Read/Glob/Grep/Task 的渲染；对未知事件不崩 | 5–8 天 |
| **M4 打磨与分发** | 主题/快捷键/通知/托盘、诊断中心、NSIS 安装包、自动更新、性能（虚拟化、增量解析）、i18n（自绘标题栏 + PI-Desktop 风格会话菜单已先行完成；**主体已完成 2026-12-18，自动更新 / i18n / 真虚拟列表 / 代码签名留 M5**，见 §10.7） | 冷启动 <2 s；2 MB 会话滚动 60 fps；安装包可装可卸 | 5–7 天 |
| | | **合计** | **21–32 天**（MVP ≈ M0+M1+精简 M3 ≈ 2 周） |

---

## 7. 风险清单与缓解

| 级别 | 风险 | 已观察到的证据 | 缓解 |
|---|---|---|---|
| 高 | 会话 JSONL / 事件 schema 随 CLI 版本漂移 | 已见 `atis-latch`、`api-request-blob`、`queue-operation` 等非标准类型 | 归一化层白名单 + 未知类型计数告警 + 集成测试固定样例；锁定 SDK 版本；CI 里对 SDK 类型做编译期检查 |
| 高 | 上游限流/配额耗尽时静默重试，UI 像卡死 | 实测 429 后 >2 分钟无输出 | 展示 `system:api_error`、首响超时、可中断；把 `retry` 状态可视化 |
| 中 | SDK(0.3.352) 与系统 CLI(2.1.348) 版本错配 | 实测版本差 4 个 patch | 默认用 SDK 自带二进制；「跟随系统 CLI」作为显式开关；启动时比对版本并在诊断面板给出结论 |
| 中 | 依赖未公开的 `CLAUDE_CODE_ENTRYPOINT` 环境变量 | 实测 CLI 2.1.348 接受自定义值并原样写入 JSONL（`cc-go`、`mcp`、`unknown-host-xyz` 均可）；`cli` 会被强制改写回 `sdk-cli` | 首次会话落盘后自检 JSONL 的 `entrypoint`，不符即告警并回退 `sdk-cli`（兜底：`claude --resume <uuid>` / `claude -c`）；设置项可关闭；升级 SDK/CLI 时做回归 |
| 中 | 第三方供应商能力差异（thinking / 图片 / 工具调用 / 超长上下文） | 本机模型 `modalities.input` 含 image、`reasoning_levels` 各异 | 用 `/v1/models` 元数据做能力提示与降级；不支持时在前端禁用相应控件并说明 |
| 中 | 并发共用同一会话（终端 + 桌面同时打开） | CLI 有多处无锁写入（`.claude.json.tmp.<pid>.<hash>` 原子写是 CLI 自己的保护） | 会话「运行中」占用标记；检测到外部修改时提示并以 `fork` 继续 |
| 中 | JSONL 膨胀（`api-request-blob` 写全量请求体） | 一次极短对话 176 KB；历史会话 2 MB+ | 跳过 blob 类型、增量解析、虚拟列表；定期提示「该会话 8 MB」；不复制/不缓存全文 |
| 中 | Windows 子进程树残留（PowerShell/工具子进程） | 实测 claude 会派生多个进程（scoop shim + 真实 exe） | Job Object 绑定 + 退出时 `taskkill /T`；崩溃看门狗 |
| 中 | 用户 `~/.claude` 被写坏（影响终端） | `~/.claude.json` 156 KB，含 12 个项目的信任与 MCP 配置 | 默认只读；写前备份（CLI 已有 `backup` 目录惯例）+ 原子写；设置页可「查看 diff 后再确认」 |
| 低 | 受限网络导致 Electron/打包工具下载失败 | `api.github.com` 本机 403；npm 走 npmmirror | 固定 `ELECTRON_MIRROR` / `ELECTRON_BUILDER_BINARIES_MIRROR`；离线缓存；文档写明 |
| 低 | `modelPicker` 是 CLI 私有字段，可能变形 | SDK `Settings` 类型无此键 | 解析失败即降级到「env 推导 + `/v1/models` + 手输」，不崩溃 |
| 低 | 打包体积（SDK 平台二进制 + Electron） | 本机 PI-Desktop `app.asar` 24.8 MB + 26 MB 主程序 | 按需拆分，注意别把 19 MB 的 Rust host-core 类比组件带进来 |

---

## 8. 测试与验收

- **单元**：事件归一化（用实测样例做 fixture：`init`/`stream_event`/`assistant`/`result`/`api_error`；JSONL 的 `attachment`/`api-request-blob`/`queue-operation`）；`message.id` 合并；设置解析与 provenance；模型来源级联。
- **集成**（需要真实网关）：新建会话→流式→权限弹窗→授权→落盘→重连续聊；429 路径；网关未启动路径；`--model` 无效 id 路径。
- **共用性回归**（核心验收）：桌面端建的会话在终端 `/resume` 列表可见（JSONL `entrypoint` 应为 `cc-go`，非 `sdk-cli`）且可续；终端建的会话在桌面端可见/可续；改名后两端一致；同一份 `settings.json` 改动后两端同时生效。
- **性能**：2 MB 会话首屏 <300 ms；流式渲染 60 fps；冷启动 <2 s。
- **手工验收清单**：见 §1.1 六条，逐条打勾。

---

## 9. 合规与分发

- Claude Code CLI 是 Anthropic 的**专有软件**（经 npm / `claude install` 分发），`@anthropic-ai/claude-agent-sdk` 的许可证为 `SEE LICENSE IN README.md`（Anthropic 商业条款）。
- 建议：**不把 CLI 二进制打进安装包**；安装向导检测本机 `claude`，缺失时引导用户自行安装并 `claude auth login`；应用只做本地宿主。
- 不绕过计费/配额/遥测；不伪装身份；不逆向协议（本方案全程用官方公开的 stream-json 与官方 SDK 类型）。
- 若将来要**公开分发**，需复核 Agent SDK 的再分发条款（很可能不允许把 SDK 内的 CLI 一并再分发）。**自用/团队内部使用无此顾虑。**

---

## 10. 决策记录（2026-12-18 已拍板）

| # | 议题 | 结论 | 说明 |
|---|---|---|---|
| 10.1 | 执行二进制 | **按建议**：默认用 SDK 自带二进制（`@anthropic-ai/claude-agent-sdk-win32-x64`，CLI 2.1.352）；设置项提供「跟随系统 `claude`」开关（`pathToClaudeCodeExecutable`） | 两者读同一份 `~/.claude/**`，配置复用不受影响；诊断面板同时显示两个版本 |
| 10.2 | `/v1/models` 探测 | **按建议**：允许向用户配置的 `ANTHROPIC_BASE_URL` 发只读 `GET /v1/models`，2 s 超时，设置里可关闭 | 只用于补全模型元数据（context_window / modalities / pricing / reasoning_levels）；失败不影响主流程 |
| 10.3 | 会话可见性（用户要求双向可见） | **方案 C**：启动 CLI 时注入 `CLAUDE_CODE_ENTRYPOINT=cc-go`（+ `CLAUDE_AGENT_SDK_CLIENT_APP=cc-go/0.1.0`），会话记为 `cc-go` → 终端 `/resume` 可见；反向可见无需处理 | 真 TTY 验证 picker 列出 `cc-go` 会话、过滤 `sdk-cli`；详见 §10.1；附带获得与终端一致的工具面 |
| 10.4 | 应用命名（用户委托给建议） | 见 §10.2 命名表：**CC Go / CC 桌面**，包名 `cc-go`，appId `com.ccgo.app` | 若将来公开分发，优先使用不含 Anthropic 商标的名字 |
| 10.5 | 终端原文对拍 | **采用轻量替代**：① 诊断面板保留最近 N 条原始 stream-json 事件（可一键复制）；② 「在终端续聊」按钮。不做逐行原文抽屉 | 需要逐行对拍时，M4 之后再补抽屉即可 |
| 10.6 | 标题栏与会话管理观感 | **自绘标题栏**（`frame:false` + `autoHideMenuBar:true` + `useContentSize:true`；win32 **保留默认 `thickFrame:true`** 以拿到原生阴影 / 窗口动画 / 拖边缩放，见 §10.13）：46 px 拖拽条 + 左侧导航按钮 + 右侧 120 px 窗口控制区；会话操作走「⋯」/右键菜单（重命名 / 从此处分叉 / 归档·恢复 / 删除带行内二次确认，运行中禁删），侧栏「显示已归档」开关 | 对齐 PI-Desktop / ChatGPT Desktop，不引入 Windows 原生标题栏；IPC `window:control` + 事件 `window:maximized`；分叉标题沿用 PI-Desktop 的 `原标题 (branch)` |
| 10.7 | M4 交付范围 | **已完成**：应用自身设置 `%APPDATA%\\cc-go\\settings.json`（theme/notifications/minimizeToTray，不写 `~/.claude`）；主题 auto/light/dark（`data-theme` + CSS 变量）；全局快捷键 Ctrl+N/B/K/./D；托盘（显示/新会话/诊断/退出）；回合结束未聚焦时系统通知；诊断中心（200 事件 / 60 stderr / 20 API 错误环形缓冲 + 复制报告 + `claude --resume`）；性能（`memo` + `content-visibility` + 智能自动滚动）；零依赖图标脚本 + NSIS 安装包。**未做**：自动更新（electron-updater 需发布源）、i18n、真正虚拟列表、代码签名 | 启动时 `applyThemeSource(getSettings())`；设置只写 userData；`check:ui` 作为回归门槛（dev 与打包版各 19 项）；`release/cc-go-0.1.0-setup.exe` 为未签名产物 |
| 10.8 | 对话界面信息密度 | **对齐 PI-Desktop / ChatGPT Desktop 的重排**：两栏布局（侧栏 268 + 对话），删除右侧预检栏与顶部控件条（预检移入诊断中心第 4 个 tab）；对话流 `max-width:820px` 居中、输入壳 `max-width:768px` 圆角 20px 悬浮（模型/effort/权限/附件/目录/中断/发送都在壳内）；消息去「你/助手/提示」标签，用户右对齐气泡、助手纯正文、提示小条、结算胶囊；工具卡单行摘要 + 展开详情；样式表整体重写并同步浅色主题 | 参照 PI-Desktop 的 `thread-content`/`composer-stack`/`composer-shell`/`tool-row-summary` 实测值；`check:ui` 增加 6 项布局/风格断言（共 25 项）；不改变任何会话/权限/协议行为 |
| 10.9 | 助手消息渲染 | **真实 Markdown**：`react-markdown` + `remark-gfm` + `rehype-highlight`（devDependencies，由 Vite 打进 renderer）；流式增量也实时解析；代码块头部带语言标签 + 复制按钮；GFM 表格包横向滚动容器；外链经 IPC `app:openExternal` 交系统浏览器；样式独立在 `markdown.css`（深/浅两套 token）；用户气泡保持纯文本 | `check:md` 16 项无 GUI 断言 + `check:ui` 3 项真实会话断言（`.md` 9 块 / 20 标题 / 44 段落 / 6 代码块全高亮）；KaTeX 数学公式随后在 §10.10 接入 |
| 10.10 | 数学公式（KaTeX） | **接入 `remark-math` + `rehype-katex` + `katex`**（devDependencies；`katex` 锁 0.16.47 与 rehype-katex 的 `^0.16` 对齐，避免两份实例错配）；行内 `$...$`、块级 `$$...$$` 与 ` ```math ` 围栏，`strict: 'ignore'`；解析失败由 rehype-katex 回退成 `.katex-error`；自定义 remark 插件把「以数字开头且含空白 / 中日韩字符」的行内公式还原成原文，避免 `$5 和 $10` 被当成公式；构建期插件 `katexWoff2Only` 去掉 `@font-face` 的 woff / ttf 兜底项（60 文件 1.07 MB → 19 个 woff2 256 kB）；块级公式 `overflow-x: auto`；CSP 不改动 | `check:md` 20 项（+4 项公式断言）+ `check:ui` 2 项运行期断言（`.katex` 命中 `KaTeX_Main`、`.katex-display` 为 block、`document.fonts.load('1em KaTeX_Main')` 成功）；renderer 2,083.84 kB js / 60.99 kB css |
| 10.11 | 项目右键菜单（对齐 PI-Desktop） | **1:1 复刻 PI-Desktop 的 `project.openActions`**：打开文件夹（`shell.openPath`）/ 编辑项目（显示名称别名 + 项目路径）/ 置顶项目·取消置顶 / 归档项目·恢复项目（应用设置 `archivedProjects`，由侧栏「显示已归档」控制显隐）/ 复制 ▸ 复制项目名称·复制项目路径（`clipboard.writeText`）/ 危险操作 ▸ 删除项目（PI 原文案确认框 + 运行中「停止任务并删除」）；项目行悬停 ＋ = 在项目中新建会话（对应 `projectNewTask`）。**未复刻**：Git 子菜单（PI-Desktop 的会话 worktree 机制，CC Go 没有） | 删除项目 = 删 `~/.claude/projects/<项目>` 目录（归属按 jsonl 里的 `cwd` 校验，不靠目录名猜；只允许删 projects 之内的路径）+ 从 `~/.claude.json` 的 `projects` 移除该项目（先备份到 `%APPDATA%\\cc-go\\backups`，临时文件 + 原子 rename，保持 2 空格缩进），**不删**源码目录；新 IPC `sessions:deleteProject` / `app:openPath` / `app:copyText`；`test:delproj` 9 项 + `check:ui` +4 项（共 34 项） |
| 10.12 | 窗口边框分隔线 | **独立浮层 `.window-border`**（`position:fixed; inset:0; z-index:200; border:1px solid var(--window-border); pointer-events:none`），而不是 `.app` 的 inset box-shadow（会被铺满边缘的标题栏 / 侧栏盖住）；新 token `--window-border`：深色 `#3a4354` / 浅色 `#c3cad4`；125% 缩放下 Chromium 把 1px 吸附为 1 物理像素（computed `0.8px`） | `check:ui` +2 项（1px 实线 / 覆盖视口 / 不吃事件 / z-index≥200 / 深浅两套颜色），共 36 项；截图 `window-border-dark.png`、`window-border-light.png` |
| 10.13 | 高 DPI 边框 + Windows 原生阴影 | **根因**：125% 缩放下 Chromium 把客户区物理像素换算成 CSS 像素时向上取整（1477 ÷ 1.25 = 1181.6 → 1182 CSS → 1478 px），视口比客户区多 1 个物理像素，最外圈 1px 边框在右 / 下被裁（`GetClientRect` 1477×1027 vs 视口 1478×1028）。**修复**：`denom` = 缩放比的既约分母（125% → 4），`alignDip()` 把内容尺寸向上取到 denom 的整数倍（1180→1184、820→824 → 1184×1.25=1480 整数物理像素）+ `useContentSize:true` + `ready-to-show` / `resized` 再校。**阴影**：M4 误设 `thickFrame:false`（Electron 文档：会移除窗口阴影与动画并禁用拖边缩放）→ 恢复默认 `thickFrame:true` + `hasShadow:true`，同时恢复拖边缩放、最小化 / 还原动画、Win+方向键贴边 | 实测：`GWL_STYLE = 0x14C70000`（含 `WS_THICKFRAME`）、客户区 1480×1030 = 视口、屏幕抓取四边均为边框色、窗口外 1..40px 采样到阴影渐变、双击标题栏 `IsZoomed` False→True；`check:ui` 36 项不变（DOM 断言） |
| 10.14 | 设置浮窗（对齐 PI-Desktop 设置窗口） | **标题栏齿轮 + `Ctrl+,` 开关；左侧 7 分类（通用 / 对话 / 侧栏与项目 / 快捷键 / 模型与供应商 / 路径与数据 / 关于）+ 右侧内容，`role=dialog`、Esc / 遮罩关闭**。可写项全部落应用设置（新增 `showArchived`、`sendKey`；主题 / 通知 / 托盘沿用）；「模型与供应商」只读展示 `~/.claude/settings.json` 预检值；「路径与数据」提供打开目录与清空诊断缓冲；「关于」显示版本并可打开 GitHub 仓库。**刻意未放**：界面缩放（会破坏 §10.13 的物理像素对齐）、代理（需 `session.setProxy`）、i18n / 自动更新 / 自定义快捷键（能力尚不存在） | 新 `SettingsDialog.tsx` + `settings.css`；发送键带 IME 组合态保护；`check:ui` +4 项（共 40 项，dev 与打包版各跑一遍）；截图 `settings-dark.png`、`settings-provider-light.png` |
| 10.15 | 输入框改 PI-Desktop 风格 + 状态行 + 输入建议 | **去掉 3 个原生 `<select>`**：左下角保留 附件 ＋ / 工作目录，新增**权限芯片**（彩色圆点 + 短标签，菜单 6 档 + ✓）；右下角改为**「模型 + 思考强度」合并芯片**，弹出面板 = 搜索筛选 + 按来源分组（`settings.json 的 modelPicker` / 环境变量 / 网关 / 当前默认，带 `ctx` 徽标与 ✓）+ 底部**思考强度分格滑块 5 档**（低/中/高/极高/最高 = `low/medium/high/xhigh/max`，档位按模型能力过滤）。输入框加**占位建议**（空输入时的历史提词 + `Tab 接受 · Esc 忽略` + `‹1/N›`，`↑`/`↓` 翻候选）与**幽灵补全**（镜像层与 textarea 同字体 / 同 padding，已输入部分 `visibility:hidden`，后缀变淡）；`Tab` / `→`（光标在行尾）采纳、`Esc` 忽略、斜杠与 `@` 面板仍优先、IME 组合态不拦截。输入框下方新增**状态行**：SVG 环 + 百分比 + `上下文 X% · N/M tokens` + `生成速度 N tokens/s`（+ 本轮费用），点击展开用量详情（上下文用量 / 输入 / 输出 / 缓存读写 / 速度 / 耗时 / 轮次 · 费用）。 | 数据全部来自 SDK 事件，不额外请求：`agent.ts` 从 assistant 的 `message.usage` 发 `usage`（`contextTokens = input + cache_read + cache_creation`），从 `result` 的 `usage` + `modelUsage[].contextWindow` + `duration_ms` / `total_cost_usd` / `num_turns` 再发一条（渲染层算吞吐）；流式期用 `text-delta` 字符数 ÷ 3 估速并标「≈」。候选提词存应用设置新字段 `promptHistory`（最近 40 条），不写 `~/.claude`。新 `ComposerControls.tsx` + `composer.css`；`check:ui` +10 项（共 51 项，dev 与打包版均过）；实测一次真实回合拿到 `contextTokens=21165`、`contextWindow=4194304`、`durationMs=851`、`outputTokens=81` |
| 10.15a | 模型面板点选模型后不自动关闭 | 点选模型后面板保持打开（焦点回到筛选框），方便接着调思考强度；点面板外或按 `Esc` 才关闭。 | [ComposerControls.tsx](C:/Users/Administrator/Documents/cc-go/src/renderer/src/ComposerControls.tsx) 模型选项 `onClick` 去掉 `setOpen(false)` 并回焦筛选框；`check:ui` 新增 1 项（共 52 项）：点选后仍开 → `Esc` 关 → 点外部关。 |
| 10.16 | fix(packaging)：打包版无法启动 claude 原生二进制 | 打包版发消息时报 `Claude Code native binary at ...\app.asar\node_modules\@anthropic-ai\claude-agent-sdk-win32-x64\claude.exe exists but failed to launch`：SDK 在 asar 内 `require.resolve` 得到的是 asar 虚拟路径，文件“存在”但无法 spawn（`asarUnpack` 已把二进制解到 `app.asar.unpacked`）。 | 新增 `src/main/binary.ts` 的 `resolveClaudeExecutable(appPath, resourcesPath)`：`CC_GO_CLAUDE_PATH` 覆盖 → `resources/app.asar.unpacked/node_modules/@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe`（打包）→ `<appPath>/node_modules/...`（开发）；`index.ts` 的 `agent:start` 以 `pathToClaudeCodeExecutable` 传给 SDK。实测：打包版（`electron-builder --dir` + NSIS 安装到 `%LOCALAPPDATA%\Programs\cc-go`）发消息成功拿到回复。 |
| 10.17 | fix(system 事件)：`system:status` / `system:thinking_tokens` 不再报「未知事件类型」 | 这两类 system 事件原先落进 `noteUnknown`，界面弹「已忽略未知事件类型：system:status, system:thinking_tokens」。 | `agent.ts`：`status` → 新 `status` 事件（`compacting` / `requesting` / `null`，压缩失败再发 `warn` 通知）；`thinking_tokens` → 新 `thinking-tokens` 事件（`estimated` / `delta`）；SDK 里其余 26 个 `system` 子类型进 `KNOWN_SYSTEM_SUBTYPES` 静默忽略。`types.ts` 扩展 `AgentEvent`；`App.tsx` 新增 `phase` / `thinkingTokens` 状态并在发送 / 出正文 / 结果 / 关闭时清空；`ContextStatusLine` 末尾显示阶段或「思考中 ≈ N tokens」。探针 `sys-events-probe.mjs` 6 项断言全过；`check:ui` 仍 52/52。 |
| 10.18 | 输入建议改用 Claude Code 自带提示（删除本地历史提词） | 用户指出输入框建议应是 Claude Code 自己的提示而不是本地历史。SDK 支持 `options.promptSuggestions: true`，CLI 在每轮 `result` 后发 `prompt_suggestion`（最多一条）。 | `agent.ts` 开 `promptSuggestions: true` 并把 `prompt_suggestion` 归一化成 `prompt-suggestion` 事件；`types.ts` 加该事件、删掉 `AppSettings.promptHistory`；`settings.ts` 去掉默认值与 `coerce`；`App.tsx` 删除发送时写 `promptHistory` 的逻辑，`suggestionList` 只由 `prompt-suggestion` + `/` 斜杠命令派生（空输入 = 该建议作占位，前缀匹配 = 幽灵补全）。实测：单元探针 PASS；真实回合拿到 `prompt-suggestion`（`review those changes`）；`check:ui` 50 项全过。 |
| 10.19 | 删除项目前先备份会话记录（兜底误删） | 原实现只备份 `~/.claude.json`（0.15 MB 登记表），会话 `jsonl` 直接 `rm -rf`；误删某项目后对话不可恢复（2026-12-18 SpaceMit 事故靠卷影副本才找回）。 | `sessions.ts`：`deleteProjectByCwd` 在 `rm` 之前把 `~/.claude/projects/<项目>` 整体 `cp` 到 `<backupDir>/deleted-projects/<目录名>-<YYYYMMDD-HHmmss>/`；**复制失败直接抛错 → 返回 `{ok:false}` 且不删**；`pruneProjectBackups` 保留最近 10 份且不超过 30 天（按 mtime 倒序）；返回值加 `backupPaths`。界面：`DeleteProjectDialog` 文案注明已自动备份，`SettingsDialog` 路径与数据新增「已删除项目的会话备份」+ 打开目录（`PreflightSnapshot.userData`）。`npm run test:delproj` 9 → 14 项全过。 |
| 10.20 | 单实例限制：不允许同时打开多个 cc-go | 用户要求一个系统里只跑一个 CC Go，第二次启动应把已有窗口抬到前台。 | `index.ts`：`app.isPackaged` 时 `app.requestSingleInstanceLock()`；拿不到锁 → `app.quit()` 且 `whenReady` 直接 return（不注册 IPC / 不建窗口与托盘）；拿到锁则监听 `second-instance` → `showMainWindow()`（还原最小化、从托盘显示、聚焦）。开发模式不加锁，避免阻塞 `check:ui`。实测（打包版）：第二次启动主进程数恒为 1、窗口 1 个、第二进程退出码 0；最小化后再启动 → `IsIconic` true→false；dev 与打包版 `check:ui` 均 50/50。 |
| 10.21 | 输入框支持斜杠命令（/compact /rename /cost /context /clear …） | 用户反馈输入框「无法识别」这些命令。实为 CLI 已执行、但输出被吞：本地命令的回复是整段 `assistant` 文本（无流式 `text_delta`），旧代码只处理带 `parent_tool_use_id` 的 assistant 文本。 | `agent.ts`：`streamedTextSinceAssistant` 标记本轮是否收到过 `text_delta`，没收到就把顶层 assistant 文本补发成 `text-delta`；`system:local_command_output` 也发正文；synthetic 消息（用量全 0）跳过 `usage`；`result.local = num_turns===0 && 无 modelUsage`；新增 `conversation_reset` → `conversation-reset`（含 `newSessionId`）、`session_title_changed` → `session-title`（去重）。`types.ts` 扩展事件；`App.tsx`：`/clear` 清空消息流并切新会话 id、`/rename` 提示、本地命令不显示「回合结束」行也不发通知；命令面板里命令敲完整时回车直接执行。验证：`slash-probe.mjs` 实测 CLI 会执行 `/compact /rename /cost /context /model /clear`；`slash-agent-probe.mjs` 5 项断言全过；`check:ui` 50/50。 |
| 10.22 | 修会话列表分组（同一项目两分组 / 会话「不全」） | 用户发现侧栏有两个 SpaceMit（其一空）、SpaceMit 下会话不全（有的在 CLI/Desktop 能看到）。根因：① `~/.claude.json` 登记键是 `C:/…/SpaceMit` 正斜杠、会话 `cwd` 是 `C:\…\SpaceMit` 反斜杠，分组键只 `toLowerCase()` → 拆成两个项目；② SDK `listSessions` 对 20 个开头被填 0 的 jsonl 返回 `cwd: undefined`（靠侧车 `custom-title.json` 才列出），旧逻辑归到「(未知项目)」。 | `sessions.ts`：分组键统一 `normCwd()`；登记项转反斜杠显示并合并；`sessionCwdIndex()` 用首行 → 整文件 → 目录名对照登记项三层补 cwd（带 mtime 缓存），摘要 cwd 同步补上；`test-session-grouping.mjs`（`npm run test:sync`）6 项断言。实测：SpaceMit 分组 12 → 31（另有子目录项目 1 个），(未知项目) 0；安装版 UI `SpaceMit | 31`，`732dc2c9` 在首位。 |
| 10.23 | 项目 / 应用更名：CC Desktop / cc-desktop → CC Go / cc-go | 用户要求把项目名和应用名都改为 cc go。 | 全仓标识替换：`package.json`（`name` / `author`）、`electron-builder.yml`（`productName` / `artifactName` / `executableName` / `appId: com.ccgo.app` / `shortcutName` / `uninstallDisplayName`）、`CLAUDE_CODE_ENTRYPOINT=cc-go`、`CLAUDE_AGENT_SDK_CLIENT_APP=cc-go/<version>`、`CC_DESKTOP_CLAUDE_PATH` → `CC_GO_CLAUDE_PATH`、userData `%APPDATA%\cc-go`（旧 `settings.json` 与 `backups` 已手工迁移）、临时文件后缀 `.cc-go.tmp`、界面 / 托盘 / 窗口标题 / 诊断报告 / `check:ui` 断言文案；README、PLAN、DEV-ENV 同步并重建 HTML（`docs/CONVERSATION.*` 是历史对话导出，保留原文）。验证：`typecheck`、`build`、dev 与安装版 `check:ui`、`smoke`（新会话 `entrypoint=cc-go`）、`test:sync`、`test:delproj`、`check:md` 全过；新 NSIS 包 `release/cc-go-0.1.0-setup.exe` 静默安装到 `%LOCALAPPDATA%\Programs\cc-go`（桌面 `CC Go.lnk`）。 |

> **基线说明**：`npm run check:ui` 的断言数随提交变化，上表各条目里的数字是**当时值**；2026-12-21 实测为 **48 项全过**（dev 模式）。

### 10.1 关于 10.3 的结论：方案 C（`CLAUDE_CODE_ENTRYPOINT` 覆盖）实现双向可见

**目标**：桌面 App 与终端 CLI 的会话互相可见。找到的办法不改任何文件、也不伪造 `cli`。

**隐藏规则（源码级确认）**：SDK 与 CLI 共用的判定函数 `_K(head, tail)`（`sdk.mjs` 内）只在以下任一条件成立时才把会话从默认列表中隐藏：

1. `entrypoint ∈ { sdk-cli, sdk-ts, sdk-py }`；
2. 会话带 `nestedSession: true`（另一个会话的工具启动的子会话）；
3. `sessionKind ∈ { daemon, daemon-worker }`。

只要 entrypoint 不是那三个值，终端 `/resume` 就会列出该会话。

**方案**：启动 CLI 时向子进程环境注入 `CLAUDE_CODE_ENTRYPOINT=cc-go`，同时设 `CLAUDE_AGENT_SDK_CLIENT_APP=cc-go/0.1.0`（SDK 文档给出的宿主自报名方式）。实测（CLI 2.1.348）：

| 注入值 | JSONL 记录值 | 终端 `/resume` 可见 | 能力面（tools / agents / skills / slash） |
|---|---|---|---|
| 不设（默认） | `sdk-cli` | 否 | 25 / 5 / 19 / 52 |
| **`cc-go`** | **`cc-go`** | **是** | 28 / 6 / 20 / 53（多 `Artifact`、`ArtifactComments`、`ArtifactData` 与 `claude-code-guide` agent，提示词 +≈968 字符） |
| `cli` | `sdk-cli`（被 CLI 强制改写） | 否 | 同基线 |
| `local-agent` | `local-agent` | 是 | 32 / 6 / **2** / 35（能力大幅缩水，不可用） |
| `mcp` | `mcp` | 是 | 25 / 6 / 19 / 52（无 Artifact，接近基线） |

**真 TTY 交互式 picker 验证**（`node-pty` 起 `claude --resume`，同目录两条会话，一条默认 `sdk-cli`、一条 `cc-go`）：

```
  Resume session
  ❯ PTYTEST-B 只回复：好  1 minute ago · HEAD · 246.3KB
  space to preview · enter to resume · ctrl+a to show all projects · ctrl+r to rename · esc to close
```

`sdk-cli` 那条**未出现**，`cc-go` 那条**被列出**；`listSessions({ includeProgrammatic: false })` 结果一致（1 vs 0）。

**结论与实现要点**：

- 采用 `CLAUDE_CODE_ENTRYPOINT=cc-go`。反向（终端 `cli` 会话 → 桌面端可见）本来就通（`listSessions` 默认 `includeProgrammatic: true`）。**双向可见达成。**
- 附带收益：桌面端拿到与终端一致的工具面（Artifact 三件套、`claude-code-guide` agent、多 1 skill / 1 slash）。
- 需要接受的小代价：提示词多一段 Artifact 编辑说明（≈968 字符）+ 3 个 Artifact 工具。Artifact 依赖 Anthropic 云端能力，第三方网关下多为无意义调用 —— UI 上把 Artifact 工具卡片降级渲染即可，不影响主线。
- `cli` 值会被强制改写回 `sdk-cli`（CLI 不允许 print 模式冒充终端），「记为 cli」这条路不通，也不需要。
- `Options.env` 是**整体替换**子进程环境（`sdk.d.ts` 原文：it REPLACES the subprocess environment entirely），必须 `{ ...process.env, ... }`。
- 自检：首次会话落盘后读该 JSONL 的 `entrypoint`；若不是 `cc-go`（未来版本改行为），诊断面板告警并自动回退默认 `sdk-cli`，此时兜底用 `claude --resume <uuid>` / `claude -c`（两者已实测可续）。设置项「让会话在终端 /resume 里可见」可关闭。
- 终端 `/resume` 默认只列**当前目录**的会话（`ctrl+a` 才展开全部项目）—— 与桌面端「按项目分组」的展示方式一致。

### 10.2 关于 10.4 的命名建议

| 项 | 建议值 | 备注 |
|---|---|---|
| 显示名 / 产品名 | **CC Go**，中文「CC 桌面」，副标题「Claude Code CLI 宿主」 | 中性、不冒充 Anthropic 官方；「Claude Code Desktop」最直白但含 Anthropic 商标，仅自用可接受 |
| npm 包名 / 仓库名 | `cc-go` | 与可执行文件名一致，便于识别 |
| electron-builder `appId` | `com.ccgo.app` | 反向域名，决定 Windows 任务栏分组与通知身份 |
| 可执行文件名 | `cc-go.exe` | 安装向导显示「CC Go」 |
| 用户数据目录 | `%APPDATA%\cc-go`（用 `app.setPath('userData')` 固定） | 与 `~/.claude` 完全分离，只存 UI 偏好（主题、窗口位置、最近项目） |
| 版本号 | 从 `0.1.0` 起步 | 里程碑 M0 结束时即可出 0.1.0 内测包 |
| 图标 | 深色圆角方块（#1F1F1F）+ 橙色终端提示符 `>_`（#D97757）+ 右下角小对话气泡；导出 16/32/48/64/128/256 的 `.ico`；托盘图标用单色线稿 | 不使用 Anthropic 官方 logo / 「A」字标，避免误导 |
| 备选名 | `Claude Desk`、`CC Studio` | 若将来公开分发，优先用不含 Anthropic 商标的名字 |

### 10.3 复检：新 entrypoint 方案下模型/供应商仍来自 Claude Code 的 settings.json

**结论：完全不受影响。** 注入 `CLAUDE_CODE_ENTRYPOINT=cc-go` 只改变会话的 `entrypoint` 标记与随之而来的能力面，**不改变设置加载**。实测（当前 settings.json：`model = deepseek/deepseek-flash[1m]`、`env.ANTHROPIC_BASE_URL = http://127.0.0.1:3425`、`env.ANTHROPIC_AUTH_TOKEN = magpie`）：

| 场景 | `system:init.model` | 请求路由 | 备注 |
|---|---|---|---|
| `cc-go`，不传 `--model` | `deepseek/deepseek-flash[1m]` | `customEndpoint/token` | 与 `sdk-cli` 对照逐字段一致 |
| `sdk-cli`（对照），不传 `--model` | `deepseek/deepseek-flash[1m]` | `customEndpoint/token` | 相同 |
| `.claude/settings.json` 写 `project-scoped/model-x` | `project-scoped/model-x` | — | 项目级覆盖生效 |
| 再加 `.claude/settings.local.json` 写 `local-scope/model-y` | `local-scope/model-y` | — | local 胜过 project；换 `sdk-cli` 结果相同 |
| **SDK `query()` + `options.env` 注入**（生产路径，不传 `model`） | `deepseek/deepseek-flash[1m]` | `customEndpoint/token` | `tools=28`、`result=success`、会话 `entrypoint=cc-go` |

要点：

- CLI 的设置加载顺序（user → project → local → managed）与 `--setting-sources` 默认值**不随 entrypoint 变化**。
- `settings.json` 的 `env`（baseURL / token / 默认模型别名 / 能力表）照常注入请求，`api-request-route` 记录为 `customEndpoint/token` 即证明走了用户自己的网关而不是 Anthropic 官方端点。
- 模型**下拉列表**由应用在 host 侧直接读 `~/.claude/settings.json` 的 `modelPicker.options`（另有 `env` 推导与可选的 `GET /v1/models`），与 CLI 子进程的 env 注入无关。
- 留给 M0 的回归断言：在 `cc-go` 注入下运行 `resolveSettings()` 与一次真实对话，断言 `init.model` 等于 `effective.model`、且 provenance 指向 `~/.claude/settings.json`。
---

## 附录 A：实测命令（可复跑）

```powershell
# 1) 协议冒烟（把模型换成本机有额度的）
claude -p "请只回复两个字：可用" --output-format stream-json --verbose --include-partial-messages `
  --model "deepseek/deepseek-flash[1m]"

# 2) 认证与目录发现
claude auth status

# 3) 网关模型元数据（可选能力）
Invoke-WebRequest "http://127.0.0.1:3425/v1/models" -Headers @{Authorization="Bearer magpie"} | % Content

# 4) 官方 SDK 会话 API
node -e "import('@anthropic-ai/claude-agent-sdk').then(async m=>{console.log((await m.listSessions({limit:5})).map(s=>s.sessionId+' | '+s.summary).join('\n')); console.log(JSON.stringify((await m.resolveSettings()).provenance.model))})"
```

```js
// 5) 权限回传 + 流式（最小宿主示例，已实测通过）
import { query } from '@anthropic-ai/claude-agent-sdk';
const q = query({
  prompt: '写 proof.txt 内容 ok，再执行 echo',
  options: {
    cwd,
    model: 'deepseek/deepseek-flash[1m]',
    permissionMode: 'default',
    canUseTool: async (toolName, input) => {
      console.log('need permission:', toolName, input);
      return { behavior: 'allow', updatedInput: input };
    },
  },
});
for await (const m of q) { /* init / stream_event / assistant / user / result */ }
```

## 附录 B：数据与事件速查

**stream-json 输出事件（实测）**

| 事件 | 关键字段 | UI 用途 |
|---|---|---|
| `system:init` | `session_id`、`cwd`、`model`、`tools[]`、`mcp_servers`、`permissionMode`、`slash_commands[]`、`terminal_slash_commands[]`、`agents[]`、`skills[]`、`apiKeySource`、`claude_code_version` | 会话元信息、命令面板、工具栏 |
| `stream_event` | 增量 delta（文本/思考/工具入参） | 打字机效果 |
| `assistant` | `message{id, model, content[]}`、`uuid`、`parent_tool_use_id`、`thinking_duration_ms` | 消息块（按 `id` 合并） |
| `user` | `message.content[]`（`tool_result`）、`parent_tool_use_id` | 工具结果归属 |
| `system:api_error` | `error.message`（含上游 HTTP 原文） | 错误横幅 |
| `result` | `subtype`、`is_error`、`num_turns`、`total_cost_usd`、`usage`、`modelUsage.*.contextWindow`、`stop_reason`、`duration_ms`、`ttft_ms` | 回合结算 |
| `system:status`、`system:thinking_tokens` 等 | 进度类 | 忽略或做微弱指示 |

**会话 JSONL entry（实测）**

`user`、`assistant`、`attachment`（`environment`/`model`/`instructions`/`skill_listing`/`agent_listing_delta`/`deferred_tools_delta`/`session_context`/`date`/`prompt_snapshot`）、`system`（含 `subtype:"api_error"`）、`queue-operation`、`api-request-route`、`api-request-shape`、`api-request-blob`、`api-request`、`last-prompt`、`atis-latch`、`custom-title` 等。
公共字段：`parentUuid`、`isSidechain`、`uuid`、`timestamp`、`cwd`、`sessionId`、`version`、`userType`、`entrypoint`（`cli` / `sdk-cli`）。

**目录布局（实测）**

```
~/.claude/
  settings.json                 # 用户级：model / modelPicker / env / maxEffortLevel / statusLine ...
  projects/<encoded-cwd>/
      <session-uuid>.jsonl      # 主会话记录
      <session-uuid>/tool-results/... , subagents/...（子代理与工具产物）
  history.jsonl                 # 提示词历史（含 project/sessionId）
  sessions/ jobs/ file-history/ plugins/ skills/ ...
~/.claude.json                  # 全局状态：projects{ }（含信任标记/settings）、mcpServers、onboarding 等
<project>/.claude/settings.json|settings.local.json   # 项目级模型/权限/MCP
```

## 附录 C：与 PI-Desktop 的架构对照（借鉴点）

| PI-Desktop 组件 | 说明 | 本项目对应 |
|---|---|---|
| `out/main/index.js`（3 MB） | Electron 主进程，含所有 provider SDK chunk（anthropic-messages / openai-completions / google-* …） | 我们**不要**这一层：调用全部交给 CLI，主进程只做进程与状态编排 |
| `resources/agent-runtime/sidecar.js`（419 KB）+ `bin/pi-desktop-host-core.exe`（19 MB，Rust） | 自有 agent 运行时 + 本机 host core | 用 `@anthropic-ai/claude-agent-sdk` 替代；不再需要 Rust 侧车 |
| `resources/models.dev/api.json`（6.6 MB） | 内置模型价格/能力库 | 不需要内置：模型能力从 `settings.json` + `/v1/models` 取 |
| `out/renderer/assets/ChatSurface-*.js`、`WorkPanel-*.js`、`SettingsDestinationContent-*.js`、`PluginsPage-*.js`、`ScheduledPage-*.js` | React 界面模块划分 | 直接借鉴其界面分区与交互密度 |
| `resources/plugins/pi.browser`、`pi.file-manager`、`pi.official-enhancements` | 插件体系 | M5 之后可考虑（Claude Code 侧等价物是 skills/plugins/MCP，已由 CLI 负责） |
