/** 主进程 / 预加载 / 渲染进程共享的类型定义 */

export type ModelSource = 'modelPicker' | 'env' | 'current'

export interface ModelOption {
  model: string
  label?: string
  description?: string
  source: ModelSource
  contextWindow?: number
}

export interface SettingsSnapshot {
  configPath: string
  exists: boolean
  /** settings.json 里的 model */
  model?: string
  /** settings.json 的 effortLevel：持久化的默认思考强度（low / medium / high / xhigh） */
  effortLevel?: string
  /** settings.json 的 maxEffortLevel：思考强度上限（只用于钳制，不是默认值） */
  maxEffortLevel?: string
  /** settings.json 的 modelSettings：按模型覆盖的 effortLevel / maxEffortLevel */
  modelSettings?: Record<string, { effortLevel?: string; maxEffortLevel?: string }>
  autoCompactWindow?: number
  baseUrl?: string
  authTokenPresent: boolean
  envKeys: string[]
  modelPicker: ModelOption[]
  envModels: string[]
  /** 原始 JSON 解析失败时的错误信息 */
  error?: string
  /** 由 env.CLAUDE_CODE_MODEL_CAPABILITIES 解析：模型 → 支持的 effort 档位 token */
  modelCapabilities: Record<string, string[]>
}

export interface AuthSnapshot {
  loggedIn?: boolean
  authMethod?: string
  apiProvider?: string
  configDirectory?: string
  projectsDirectory?: string
  error?: string
}

export interface CliSnapshot {
  /** 系统 `claude`（PATH 中）版本 */
  systemVersion?: string
  /** SDK 自带的 CLI 版本（SDK package.json 的 claudeCodeVersion） */
  bundledCliVersion?: string
  /** 平台二进制包版本 */
  platformPackageVersion?: string
  error?: string
}

export interface PreflightSnapshot {
  at: string
  claudeHome: string
  settings: SettingsSnapshot
  auth: AuthSnapshot
  cli: CliSnapshot
  models: ModelOption[]
  /** 桌面应用版本（CC Go，不是 CLI） */
  appVersion: string
  /** 应用 userData 目录（%APPDATA%\cc-go）：backups / settings.json 都在这里 */
  userData: string
}

/* ------------------------------ 会话 / 项目 ------------------------------ */

export interface SessionSummary {
  sessionId: string
  /** 展示用标题：customTitle → summary → firstPrompt → (未命名) */
  title: string
  summary?: string
  customTitle?: string
  firstPrompt?: string
  cwd?: string
  gitBranch?: string
  tag?: string
  archived?: boolean
  lastModified: number
  createdAt?: number
  fileSize?: number
  /** 分叉自哪个会话（转录里的 `forkedFrom.sessionId`；不是分叉会话则缺省） */
  parentSessionId?: string
}

export interface ProjectGroup {
  /** 项目目录（绝对路径） */
  cwd: string
  name: string
  sessions: SessionSummary[]
  /** 含空项目（~/.claude.json 里有、但当前页没有会话） */
  lastModified: number
}

export interface SessionListResult {
  projects: ProjectGroup[]
  total: number
  limit: number
  offset: number
  hasMore: boolean
}

export interface PatchHunk { oldStart: number; newStart: number; lines: string[] }
export interface FilePatch { hunks: PatchHunk[]; created?: boolean }

/**
 * 单次模型调用（一次 API 请求）的用量与耗时 —— 回复下方「Token 消耗明细」里的
 * 「模型调用明细」用。实时回合才有耗时字段；历史会话从转录推导，只有 token 与结束原因。
 */
export interface ModelCallUsage {
  /** 本次请求耗时（ms）：上一次响应结束（或本轮开始）→ 本次响应结束 */
  durationMs?: number
  /** 首字延迟（ms）：同上起点 → 本次首个流式输出 */
  firstTokenMs?: number
  /** 本次请求的 prompt 侧 token（输入 + 缓存读 + 缓存写） */
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  /** 结束原因（end_turn / tool_use / max_tokens…） */
  stopReason?: string
}

export interface TurnMetrics {
  durationMs?: number
  /** 整轮输入（含缓存）：input + cache_read + cache_creation */
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  costUsd?: number
  /** 本轮模型调用次数 */
  numTurns?: number
  /** 本轮最后一次响应的结束原因 */
  stopReason?: string
  /** 逐次模型调用明细 */
  calls?: ModelCallUsage[]
  history?: boolean
  interrupted?: boolean
}

export type ChatItem =
  | { kind: 'user'; id: number; text: string; uuid?: string; before?: string; hasFiles?: boolean }
  | { kind: 'assistant'; id: number; text: string; thinking: string; uuid?: string; open?: boolean }
  | { kind: 'tool'; patch?: FilePatch; id: number; callId: string; name: string; input: unknown; result?: string; ok?: boolean; children?: ChatItem[]; subagentLoaded?: boolean; subagentIds?: string[] }
  | { kind: 'notice'; id: number; level: 'info' | 'warn' | 'error'; text: string }
  | { kind: 'result'; metrics?: TurnMetrics; id: number; text: string; isError: boolean }
  /** 上下文压缩边界（来自 CLI 的 system/compact_boundary，实时事件与历史 jsonl 共用） */
  | { kind: 'compact'; id: number; trigger?: string; preTokens?: number; postTokens?: number; durationMs?: number }
  /** 压缩摘要（历史转录里 isCompactSummary 的 user 行） */
  | { kind: 'compactSummary'; id: number; text: string }

export interface SessionRef {
  sessionId: string
  /** 项目目录；留空则由 SDK 在所有项目里查找 */
  dir?: string
}

/**
 * 从会话转录（~/.claude/projects/*.jsonl）推导出的「上一次回合的用量状态」：
 * 重开 CC Go / 打开历史会话时用它恢复状态行（上下文占用 / 生成速度 / 本轮耗时）。
 * 转录里没有费用与 result 事件，所以没有 costUsd；其余字段与实时 usage 语义一致。
 */
export interface SessionUsage {
  /** 最后一条 assistant 消息的上下文占用 = input + cache_read + cache_creation */
  contextTokens?: number
  /** 该消息模型在应用设置（modelContextWindows）里缓存的窗口 */
  contextWindow?: number
  /** 该消息的模型 id（用来再查一次窗口缓存） */
  model?: string
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  throughput?: number
  durationMs?: number
  numTurns?: number
}
/**
 * 一档用量统计（「最近请求 / 本轮 / 全会话」共用同一形状，对齐 PI-Desktop PR #2949）。
 *
 * 口径与状态行一致：`inputTokens` 是**未命中缓存**的输入，`promptTokens` = 输入 + 缓存读 + 缓存写，
 * `totalTokens` = prompt + 输出。历史转录没有观测到的字段（耗时 / 吞吐）不回填为 0，直接缺省。
 */
export interface UsageScope {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  /** prompt 侧合计 = input + cacheRead + cacheWrite */
  promptTokens: number
  /** 合计 = promptTokens + outputTokens */
  totalTokens: number
  /** 请求次数（按 message.id 去重后的响应条数） */
  requests: number
  /** 该范围的上下文占用（最近一次请求的 prompt 侧） */
  contextTokens?: number
  /** 计时跨度（ms）：历史转录只有「本轮」有观测值 */
  durationMs?: number
  /** 输出吞吐（tokens/s，含等待）：没有耗时就没有 */
  throughput?: number
}

/** 会话级三档统计：最近请求 / 本轮 / 全会话（从会话转录推导，没有数据时字段缺省） */
export interface SessionUsageScopes {
  /** 最近一次模型请求（一条 assistant 响应） */
  lastRequest?: UsageScope
  /** 最近一轮（与状态行恢复用的 SessionUsage 同口径） */
  lastTurn?: UsageScope
  /** 全会话累计（按 message.id 全局去重，子代理不计入） */
  session?: UsageScope
}

export interface MutationResult {
  ok: boolean
  error?: string
}

/** 删除项目的返回：附带删掉了多少会话记录、是否改动了 ~/.claude.json */
export interface ProjectDeleteResult extends MutationResult {
  /** 被删除的会话记录（.jsonl）数量 */
  removedSessions?: number
  /** 被删除的 ~/.claude/projects/<项目> 目录数量 */
  removedDirs?: number
  /** 是否从 ~/.claude.json 的 projects 里移除了该项目 */
  registryRemoved?: boolean
  /** ~/.claude.json 的备份路径 */
  backupPath?: string
  /** 会话记录目录（~/.claude/projects/<项目>）的备份路径：删除项目前会整体复制过去 */
  backupPaths?: string[]
}

/** 删除会话的返回：传入备份目录且磁盘上找到记录时，带删除前的备份目录 */
export interface SessionDeleteResult extends MutationResult {
  /** 删除前会话记录（.jsonl + 同名子目录）的备份目录 */
  backupPath?: string
}

/** 批量操作里单条目的结果（id = 会话 sessionId 或项目 cwd） */
export interface BulkItemResult {
  id: string
  ok: boolean
  error?: string
}

/** 批量归档 / 恢复会话的结果 */
export interface BulkArchiveResult extends MutationResult {
  /** 成功条数 */
  done: number
  /** 失败条目（附原因） */
  failed: BulkItemResult[]
}

/** 批量删除（会话 + 项目）的结果 */
export interface BulkDeleteResult extends MutationResult {
  /** 成功删除的条目数（会话 + 项目） */
  done: number
  failed: BulkItemResult[]
  /** 被跳过的条目 id（例如没有本地目录的「(未知项目)」） */
  skipped: string[]
}
/**
 * 一份「已删除会话」的备份：
 * <userData>/backups/deleted-sessions/<项目目录名>-<sessionId 前 8 位>-<时间戳>/
 */
export interface DeletedSessionBackup {
  /** 备份目录名，恢复时用它定位 */
  name: string
  sessionId: string
  /** 原 ~/.claude/projects 下的项目目录名（空串 = 认不出，不能恢复） */
  projectDir: string
  /** 删除（备份）时间，ms 时间戳 */
  deletedAt: number
  /** 会话标题（custom-title / ai-title；没有则为空串） */
  title: string
  /** 备份里 jsonl 的大小（字节） */
  bytes: number
  /** 该会话是否已回到 ~/.claude/projects（恢复过，或同名记录仍在） */
  restored: boolean
}

/** 从备份恢复一个已删除会话的结果 */
export interface SessionRestoreResult extends MutationResult {
  sessionId?: string
  projectDir?: string
  /** 恢复出的 jsonl 路径 */
  path?: string
}

export interface ForkResult extends MutationResult {
  sessionId?: string
}

/* ------------------------------ 会话执行 ------------------------------ */

export interface StartAgentInput {
  cwd: string
  /** 传入则续聊该会话（resume）；不传则新建 */
  resume?: string
  model?: string
  effort?: EffortLevelName
  permissionMode?: PermissionModeName
}

export type PermissionModeName =
  | 'default'
  | 'acceptEdits'
  | 'plan'
  | 'auto'
  | 'dontAsk'
  | 'bypassPermissions'

export type PermissionDecision = 'allow' | 'allow-always' | 'deny'

/** 一条权限建议里可落盘的目标范围 */
export type PermissionDestination = 'session' | 'localSettings' | 'projectSettings' | 'userSettings' | 'cliArg'

export interface PermissionDestinationOption {
  destination: PermissionDestination
  /** 该 destination 下的建议条数 */
  count: number
  /** 人类可读的规则摘要，如「允许 Bash(git status)」 */
  summary: string
}

export interface PermissionRequestPayload {
  id: string
  toolName: string
  input: Record<string, unknown>
  hasSuggestions: boolean
  /** 「总是允许」时可选的落盘范围（来自 SDK 的 suggestions） */
  destinations: PermissionDestinationOption[]
}

/** 当前会话 init 事件报告的能力清单（MCP 服务器 / 子代理 / 技能） */
export interface SessionCapabilities {
  mcpServers: Array<{ name: string; status?: string }>
  agents: string[]
  skills: string[]
}

export type AgentEvent =
  | {
      type: 'init'
      sessionId: string
      model?: string
      cwd: string
      tools: string[]
      slashCommands: string[]
      terminalSlashCommands: string[]
      permissionMode?: string
      cliVersion?: string
      apiKeySource?: string
      /** CLI 报告的 MCP 服务器（来自 init 的 mcp_servers） */
      mcpServers?: Array<{ name: string; status?: string }>
      /** init 里的 agents 名字 */
      agents?: string[]
      /** init 里的 skills 名字 */
      skills?: string[]
    }
  | { type: 'text-delta'; text: string }
  | { type: 'thinking-delta'; text: string }
  | { type: 'tool-use'; id: string; name: string; input: unknown; parentToolUseId?: string | null }
  | { type: 'tool-result'; patch?: FilePatch; id: string; ok: boolean; preview: string; parentToolUseId?: string | null }
  | { type: 'subagent-text'; parentToolUseId: string; text: string }
  | { type: 'notice'; level: 'info' | 'warn' | 'error'; text: string }
  | { type: 'stderr'; text: string }
  | {
      /**
       * 用量（Token 计数）：
       * - source='assistant'：assistant 消息的 message.usage（单次 API 请求）。
       *   此时 contextTokens = input + cache_read + cache_creation，就是「当前上下文占用」。
       * - source='result'：整轮结算。result 的 usage 是整轮所有 API 请求的**累加**
       *   （实测：3 次请求 13450 + 13779 + 13852 → usage 里 input+cache_read = 41081），
       *   不是当前上下文，所以这条**不带** contextTokens，只带耗时/费用/轮次/上下文窗口。
       */
      type: 'usage'
      source?: 'assistant' | 'result'
      /** assistant 事件：这条用量所属的 API 响应 id（同一响应的多个 content block 同 id） */
      messageId?: string
      /** assistant 事件：这次响应的结束原因（end_turn / tool_use / max_tokens…） */
      stopReason?: string
      inputTokens?: number
      outputTokens?: number
      cacheReadTokens?: number
      cacheWriteTokens?: number
      /** 仅 assistant 事件：本次请求的上下文 token 数 = input + cache_read + cache_creation */
      contextTokens?: number
      contextWindow?: number
      /** result 事件附带：modelUsage 里每个模型的上下文窗口（键是模型 id），渲染层存进设置缓存 */
      modelContextWindows?: Record<string, number>
      /** 整轮耗时（result 时给出），用来算 tokens/s */
      durationMs?: number
      /** 本轮费用（SDK 的 total_cost_usd 是整条 query 的累计值，主进程已算成单轮差值） */
      costUsd?: number
      numTurns?: number
    }
  | {
      /** system:status —— 压缩上下文 / 请求中 等阶段提示（null 表示阶段结束） */
      type: 'status'
      status: string | null
      compactResult?: string
      compactError?: string
    }
  | {
      /** system:compact_boundary —— 上下文压缩完成（CLI 自己决定压缩，这里只做只读透传） */
      type: 'compact'
      trigger?: string
      preTokens?: number
      postTokens?: number
      durationMs?: number
    }
  | {
      /** system:thinking_tokens —— 思考阶段（redacted thinking）的估算 token 进度 */
      type: 'thinking-tokens'
      estimated: number
      delta: number
    }
  | {
      /** Claude Code 自带的「下一句提示」预测（options.promptSuggestions → prompt_suggestion） */
      type: 'prompt-suggestion'
      text: string
    }
  | {
      /** /rename 之后 CLI 发的会话改名（system:session_title_changed） */
      type: 'session-title'
      title: string
    }
  | {
      /** /clear 等触发的会话重置（conversation_reset） */
      type: 'conversation-reset'
      newSessionId: string
      trigger?: string
    }
  | {
      type: 'result'
      subtype: string
      inputTokens?: number
      outputTokens?: number
      isError: boolean
      costUsd?: number
      durationMs?: number
      numTurns?: number
      contextWindow?: number
      stopReason?: string
      /** 本地斜杠命令（num_turns=0 且无 modelUsage）造成的回合 */
      local?: boolean
      text?: string
    }
  | {
      /** 未知 / 未呈现的 SDK 事件类型：只进诊断中心，不在聊天区弹「已忽略…」提示 */
      type: 'ignored-event'
      types: string[]
    }
  | { type: 'closed'; reason: 'idle' | 'error' | 'disposed' }
  | { type: 'mode-changed'; permissionMode: string }
  | { type: 'model-changed'; model: string }
  | { type: 'effort-changed'; effort: string }

/** Ctrl+K 正文搜索的一次命中（主进程按会话聚合） */
export interface SessionSearchHit {
  sessionId: string
  /** 命中处的片段（前后各取若干字符） */
  snippet: string
  /** 命中的消息条数 */
  count: number
  /** 命中的原生消息 uuid（用于打开会话后定位到对应消息） */
  messageUuid?: string
  /** 命中消息的角色 */
  role?: 'user' | 'assistant'
  /** 命中消息的时间戳（转录里的原始值） */
  timestamp?: string
  /** 相关度分数（可选，越大越相关） */
  score?: number
}

/** 当前打开会话的外部文件同步事件（主进程读 jsonl 追加内容后推送） */
export interface SessionSyncEvent {
  sessionId: string
  /** 监听令牌：渲染层用来丢弃切换会话后迟到的旧事件 */
  token?: number
  /** append = 只包含新增/更新的条目；snapshot = 完整条目列表（首次或安全回退） */
  mode: 'append' | 'snapshot'
  items: ChatItem[]
  /** true = 仅增量读取了文件追加部分；false = 首次读取或全量回退 */
  incremental: boolean
  /** 文件被截断/替换/解析失败后触发的全量回退 */
  fallback?: boolean
  /** 本次同步后的文件字节数 */
  fileSize?: number
}

export interface ParallelActivity { id: string; busy: boolean; waiting: boolean }
export interface CcApi {
  windowSlot?: number
  newWindow?: (ref?: SessionSummary) => Promise<void>
  initialSession?: () => Promise<SessionSummary | undefined>
  onParallel?: (cb: (activity: ParallelActivity[]) => void) => () => void
  getPreflight: () => Promise<PreflightSnapshot>
  pickDirectory: () => Promise<string | null>

  // 会话与项目
  listSessions: (opts?: { limit?: number; offset?: number }) => Promise<SessionListResult>
  searchSessions: (query: string) => Promise<SessionSearchHit[]>
  saveCode: (language: string, code: string) => Promise<boolean>
  openSource: (file: string, editor: 'default' | 'vscode') => Promise<MutationResult>
  saveConversation: (title: string, html: string) => Promise<string | null>
  loadMessages: (ref: SessionRef) => Promise<ChatItem[]>
  /** 监听当前打开会话的转录文件（外部 CLI 追加内容时推送增量同步事件；传 null 取消） */
  watchSession: (ref: (SessionRef & { token?: number }) | null) => Promise<void>
  onSessionSynced: (cb: (event: SessionSyncEvent) => void) => () => void
  /** 历史会话上一次用量状态（从会话转录推导；没有数据时返回空对象） */
  loadUsage: (ref: SessionRef) => Promise<SessionUsage>
  /** 历史会话的三档用量统计（最近请求 / 本轮 / 全会话，从会话转录推导；读整条转录，按需调用） */
  loadUsageScopes: (ref: SessionRef) => Promise<SessionUsageScopes>
  renameSession: (ref: SessionRef & { title: string }) => Promise<MutationResult>
  forkSession: (ref: SessionRef & { title?: string; upToMessageId?: string }) => Promise<ForkResult>
  setArchived: (ref: SessionRef & { archived: boolean }) => Promise<MutationResult>
  /** 批量归档 / 恢复会话：串行执行，单条失败不影响其余 */
  bulkSetArchived: (payload: { refs: SessionRef[]; archived: boolean }) => Promise<BulkArchiveResult>
  /** 批量删除会话与项目：串行执行，删除前各自备份到 userData/backups */
  bulkDelete: (payload: { sessions: SessionRef[]; projects: string[] }) => Promise<BulkDeleteResult>
  deleteSession: (ref: SessionRef) => Promise<SessionDeleteResult>
  /** 已删除会话的备份列表（设置 → 路径与数据 → 已删除的会话） */
  deletedSessions: () => Promise<DeletedSessionBackup[]>
  /** 把某份备份恢复回 ~/.claude/projects */
  restoreDeletedSession: (name: string) => Promise<SessionRestoreResult>
  deleteProject: (ref: { cwd: string }) => Promise<ProjectDeleteResult>
  registryBackups: () => Promise<string[]>
  previewRegistry: (name:string) => Promise<RegistryPreview>
  restoreRegistry: (keys:string[],version:string,name:string) => Promise<string>
  scanProjects: () => Promise<ProjectScan>
  cleanProjects: (keys:string[], version:string) => Promise<string>
  openRecord: (ref:SessionRef) => Promise<string>
  openPath: (target: string) => Promise<MutationResult>
  copyText: (text: string) => Promise<void>
  onSessionsChanged: (cb: () => void) => () => void

  // 会话执行
  startAgent: (input: StartAgentInput) => Promise<MutationResult>
  sendPrompt: (input: OutgoingMessage) => Promise<MutationResult>
  interrupt: () => Promise<void>
  stopAgent: () => Promise<void>
  setPermissionMode: (mode: PermissionModeName) => Promise<MutationResult>
  setModel: (model: string) => Promise<MutationResult>
  setEffort: (effort: EffortLevelName) => Promise<MutationResult>
  searchFiles: (input: FileSearchInput) => Promise<string[]>
  pickAttachments: () => Promise<AttachmentPayload[]>
  answerPermission: (id: string, decision: PermissionDecision, destination?: PermissionDestination) => Promise<void>
  onAgentEvent: (cb: (event: AgentEvent) => void) => () => void
  onPermissionRequest: (cb: (req: PermissionRequestPayload) => void) => () => void
  /** M3：子代理记录（历史会话按需加载） */
  listSubagents: (ref: SessionRef) => Promise<string[]>
  loadSubagentMessages: (ref: SessionRef & { agentId: string }) => Promise<ChatItem[]>

  // 自绘标题栏的窗口控制
  platform: string
  windowControl: (action: WindowControlAction) => Promise<{ maximized: boolean }>
  onWindowMaximized: (cb: (state: { maximized: boolean }) => void) => () => void

  // M4：应用自身设置 / 通知 / 诊断中心
  getSettings: () => Promise<AppSettings>
  resolveNewPermission: () => Promise<PermissionModeName>
  onPermissionPreferencesChanged: (cb: (settings: AppSettings) => void) => () => void
  setSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>
  notify: (payload: { title: string; body: string }) => Promise<void>
  getDiagnostics: () => Promise<DiagnosticsSnapshot>
  clearDiagnostics: () => Promise<void>
  /** 用系统浏览器打开 Markdown 里的外链 */
  openExternal: (url: string) => Promise<void>
  onMenuAction: (cb: (action: MenuAction) => void) => () => void
  // 自动更新（electron-updater）
  getUpdateState: () => Promise<UpdateState>
  checkForUpdates: () => Promise<UpdateState>
  downloadUpdate: () => Promise<UpdateState>
  installUpdate: () => Promise<void>
  onUpdateState: (cb: (state: UpdateState) => void) => () => void
}

export type WindowControlAction = 'getState' | 'minimize' | 'toggleMaximize' | 'close'

export type ThemeMode = 'auto' | 'light' | 'dark'

/** 界面语言（只影响渲染层文案，不改 ~/.claude） */
export type Locale = 'zh-CN' | 'en-US'

/** 自动更新状态机 */
export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'
  | 'disabled'

export interface UpdateState {
  status: UpdateStatus
  /** 当前应用版本 */
  currentVersion: string
  /** 可用更新 / 已下载的版本号 */
  version?: string
  /** 下载进度百分比（0–100） */
  percent?: number
  /** 错误信息或其它说明 */
  message?: string
  /** 最近一次检查的时间（ms 时间戳） */
  checkedAt?: number
}

/** 应用自身设置（%APPDATA%/cc-go/settings.json；不写 ~/.claude） */
export interface AppSettings {
  /** 新对话权限，旧版未设置时维持固定 default。 */
  permissionStrategy?: 'global' | 'fixed' | 'remember'
  fixedPermissionMode?: PermissionModeName
  lastPermissionMode?: PermissionModeName
  /** 主题：auto 跟随系统 / light / dark */
  theme: ThemeMode
  /** 回合结束且窗口未聚焦时发系统通知 */
  notifications: boolean
  /** 关闭窗口时最小化到托盘而不是退出 */
  minimizeToTray: boolean
  /** 置顶的项目目录（cwd），侧栏排在最前 */
  pinnedProjects: string[]
  /** 置顶的会话 ID：会话顶栏星标高亮，侧栏同一项目内置顶的会话排在最前 */
  pinnedSessions: string[]
  /** 归档的项目目录（cwd）：侧栏默认隐藏，打开「显示已归档」才可见 */
  archivedProjects: string[]
  /** 项目显示别名：cwd → 名称（只影响本应用显示，不改 ~/.claude） */
  projectAliases: Record<string, string>
  /** 侧栏是否显示已归档的会话与项目 */
  showArchived: boolean
  projectSort: 'recent' | 'asc' | 'desc'
  showEmptyProjects: boolean
  sidebarWidth: number
  compactSessions: boolean
  /** 在消息流里显示思考过程：关闭后已完成的思考隐藏，只在生成时保留一条实时摘录 */
  showThinking: boolean
  /** 发送键：enter = Enter 发送（Shift+Enter 换行）；ctrl-enter = Ctrl+Enter 发送（Enter 换行） */
  sendKey: 'enter' | 'ctrl-enter'
  /** 界面语言 */
  language: Locale
  /** 启动时自动检查更新 */
  autoCheckUpdates: boolean
  /**
   * 每个模型的上下文窗口（模型 id → tokens）。SDK 只在 result.modelUsage 里给，
   * 这里缓存上一次拿到的值，任务一开始就能显示「上下文占比」而不是等回合结束。
   */
  modelContextWindows: Record<string, number>
}

export interface DiagnosticsEntry {
  at: string
  kind: string
  text: string
}

/** 诊断中心快照：环境版本 + 最近事件 / stderr 原文 / API 错误（环形缓冲） */
export interface DiagnosticsSnapshot {
  at: string
  appVersion: string
  electron: string
  chrome: string
  node: string
  platform: string
  claudeHome: string
  settingsPath: string
  sessionId: string
  stderr: DiagnosticsEntry[]
  apiErrors: DiagnosticsEntry[]
  events: DiagnosticsEntry[]
}

export type MenuAction = 'new-session' | 'open-diagnostics'

export type EffortLevelName = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** 附件（图片 / PDF），由主进程读文件转 base64 */
export interface AttachmentPayload {
  name: string
  mediaType: string
  dataBase64: string
  sizeBytes: number
}

export interface OutgoingMessage {
  text: string
  attachments?: AttachmentPayload[]
}

export interface FileSearchInput {
  cwd: string
  query: string
  limit?: number
}

export interface ProjectScan {
  version:string
  rows:Array<{key:string;files:number;folder:boolean;memory:number;trusted:boolean;mcp:number}>
}

export interface RegistryPreview {
  version:string
  rows:Array<{key:string;trusted:boolean;mcp:boolean}>
}
