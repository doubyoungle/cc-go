# CC Desktop

把 Claude Code CLI 包成桌面 App（Electron + 官方 Agent SDK），**配置、认证、模型与供应商、会话全部直接复用 `~/.claude`**，不另存一份模型库、不需要本地模型名转换网关。

当前状态：**立项文档阶段**（M0 骨架尚未开工）。决策记录见 `docs/PLAN.md` §10。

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
