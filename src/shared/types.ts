/** 主进程 / 预加载 / 渲染进程共享的类型定义 */

export type ModelSource = 'modelPicker' | 'env' | 'gateway' | 'current'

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
  maxEffortLevel?: string
  autoCompactWindow?: number
  baseUrl?: string
  authTokenPresent: boolean
  envKeys: string[]
  modelPicker: ModelOption[]
  /** 原始 JSON 解析失败时的错误信息 */
  error?: string
}

export interface AuthSnapshot {
  loggedIn?: boolean
  authMethod?: string
  apiProvider?: string
  configDirectory?: string
  projectsDirectory?: string
  error?: string
}

export interface GatewaySnapshot {
  baseUrl?: string
  reachable: boolean
  httpStatus?: number
  modelCount: number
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
  gateway: GatewaySnapshot
  cli: CliSnapshot
  models: ModelOption[]
}

export interface StartAgentInput {
  cwd: string
  model?: string
  permissionMode?: PermissionModeName
}

export type PermissionModeName = 'default' | 'acceptEdits' | 'plan' | 'auto' | 'dontAsk' | 'bypassPermissions'

export type PermissionDecision = 'allow' | 'allow-always' | 'deny'

export interface PermissionRequestPayload {
  id: string
  toolName: string
  input: Record<string, unknown>
  hasSuggestions: boolean
}

export type AgentEvent =
  | {
      type: 'init'
      sessionId: string
      model?: string
      cwd: string
      tools: string[]
      slashCommands: string[]
      permissionMode?: string
      cliVersion?: string
      apiKeySource?: string
    }
  | { type: 'text-delta'; text: string }
  | { type: 'thinking-delta'; text: string }
  | { type: 'tool-use'; id: string; name: string; input: unknown }
  | { type: 'tool-result'; id: string; ok: boolean; preview: string }
  | { type: 'notice'; level: 'info' | 'warn' | 'error'; text: string }
  | { type: 'stderr'; text: string }
  | {
      type: 'result'
      subtype: string
      isError: boolean
      costUsd?: number
      durationMs?: number
      numTurns?: number
      contextWindow?: number
      stopReason?: string
      text?: string
    }
  | { type: 'closed'; reason: 'idle' | 'error' | 'disposed' }

export interface CcApi {
  getPreflight: () => Promise<PreflightSnapshot>
  pickDirectory: () => Promise<string | null>
  startAgent: (input: StartAgentInput) => Promise<{ ok: boolean; error?: string }>
  sendPrompt: (text: string) => Promise<{ ok: boolean; error?: string }>
  interrupt: () => Promise<void>
  stopAgent: () => Promise<void>
  answerPermission: (id: string, decision: PermissionDecision) => Promise<void>
  onAgentEvent: (cb: (event: AgentEvent) => void) => () => void
  onPermissionRequest: (cb: (req: PermissionRequestPayload) => void) => () => void
}
