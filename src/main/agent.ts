/**
 * M0 会话宿主：包装官方 Agent SDK 的 query()，把 stream-json 事件归一化成
 * 渲染层可直接消费的 AgentEvent，并把权限提示通过回调交回 UI。
 */
import { namesFromInit, mcpServersFromInit } from './capabilities'
import {
  query,
  type PermissionMode,
  type PermissionUpdate,
  type Query,
  type SDKUserMessage
} from '@anthropic-ai/claude-agent-sdk'
import type {
  AgentEvent,
  AttachmentPayload,
  EffortLevelName,
  OutgoingMessage,
  PermissionDecision,
  PermissionDestination,
  PermissionModeName
} from '../shared/types'
import { recordedPatch } from './recordedPatch'
import { compactMetaFrom } from '../shared/compact'
import { collectContextWindows, pickContextWindow, turnCost, type ModelUsageEntry } from './usageStats'
import { cliEnvironment } from './config'
import { attachmentBlock } from './files'

export const DEFAULT_APP_VERSION = '0.1.3'

/**
 * 构造给 CLI 子进程的环境：展开当前进程环境后注入宿主标识。
 * 注意 SDK 的 options.env 是「整体替换」子进程环境（PLAN §10.1），所以必须自己展开 process.env。
 */
export function buildChildEnv(
  appVersion: string = DEFAULT_APP_VERSION,
  base: NodeJS.ProcessEnv = process.env
): Record<string, string> {
  const env = cliEnvironment(base)
  env.CLAUDE_CODE_ENTRYPOINT = 'cc-go'
  env.CLAUDE_AGENT_SDK_CLIENT_APP = `cc-go/${appVersion}`
  return env
}

/**
 * SDK 会发的 `system` 子类型（见 node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts）。
 * init / api_error / status / thinking_tokens 在 handle() 里显式处理；下面这些是
 * 「已知但当前不在 UI 呈现」的，静默忽略，不再弹「已忽略未知事件类型」；
 * 只有真正陌生的子类型才走 noteUnknown。
 */
const KNOWN_SYSTEM_SUBTYPES = new Set([
  'api_retry',
  'background_tasks_changed',
  'commands_changed',
  'control_request_progress',
  'elicitation_complete',
  'files_persisted',
  'hook_progress',
  'hook_response',
  'hook_started',
  'informational',
  'local_command_output',
  'memory_recall',
  'mirror_error',
  'model_refusal_fallback',
  'model_refusal_no_fallback',
  'notification',
  'permission_check_status',
  'permission_denied',
  'plugin_install',
  'session_state_changed',
  'session_writes_lost',
  'task_notification',
  'task_progress',
  'task_started',
  'task_updated',
  'worker_shutting_down'
])

/**
 * 已知但当前不在 UI 呈现的顶层 SDK 消息类型（见 sdk.d.ts 的 SDKMessage 联合与相关控制消息）：
 * 静默忽略，避免每次 CLI 升级都把心跳 / 进度 / 状态类事件弹成「未知事件」。
 */
const SILENT_MESSAGE_TYPES = new Set([
  'active_goal',
  'auth_status',
  'control_cancel_request',
  'control_request',
  'control_response',
  'keep_alive',
  'rate_limit_event',
  'tool_progress',
  'tool_use_summary'
])

/** 该顶层消息类型是否属于「已知但不呈现」的 SDK 事件 */
export function isSilentMessageType(type: string): boolean {
  return typeof type === 'string' && SILENT_MESSAGE_TYPES.has(type)
}

/** 该 system 子类型是否已知（显式处理或在 KNOWN_SYSTEM_SUBTYPES 中） */
export function isKnownSystemSubtype(subtype: string): boolean {
  return typeof subtype === 'string' && KNOWN_SYSTEM_SUBTYPES.has(subtype)
}

/** 可暂停/续写的消息队列，作为 query() 的流式输入 */
class PromptStream implements AsyncIterable<SDKUserMessage> {
  private readonly items: SDKUserMessage[] = []
  private readonly waiters: Array<(r: IteratorResult<SDKUserMessage>) => void> = []
  private closed = false

  push(message: SDKUserMessage): void {
    if (this.closed) return
    const waiter = this.waiters.shift()
    if (waiter) waiter({ value: message, done: false })
    else this.items.push(message)
  }

  close(): void {
    this.closed = true
    for (const waiter of this.waiters.splice(0)) {
      waiter({ value: undefined as unknown as SDKUserMessage, done: true })
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: (): Promise<IteratorResult<SDKUserMessage>> => {
        const head = this.items.shift()
        if (head) return Promise.resolve({ value: head, done: false })
        if (this.closed) return Promise.resolve({ value: undefined as unknown as SDKUserMessage, done: true })
        return new Promise((resolve) => this.waiters.push(resolve))
      },
      return: (): Promise<IteratorResult<SDKUserMessage>> => {
        this.close()
        return Promise.resolve({ value: undefined as unknown as SDKUserMessage, done: true })
      }
    }
  }
}

export interface PermissionPrompt {
  toolName: string
  input: Record<string, unknown>
  suggestions?: PermissionUpdate[]
}

export interface PermissionDecisionResult {
  decision: PermissionDecision
  /** 选中的落盘范围（仅 allow-always 有意义） */
  destination?: PermissionDestination
}

export interface AgentHostOptions {
  cwd: string
  /** 传入则续聊该会话（SDK query options.resume）；不传则新建会话 */
  resume?: string
  model?: string
  effort?: EffortLevelName
  permissionMode?: PermissionModeName
  appVersion?: string
  /** 指向要使用的 claude 可执行文件；留空用 SDK 自带二进制 */
  executablePath?: string
  onEvent: (event: AgentEvent) => void
  requestPermission: (prompt: PermissionPrompt) => Promise<PermissionDecisionResult>
}

// 能力清单（mcp_servers / agents / skills）的归一化在 ./capabilities，见文件顶部 import

export class AgentHost {
  private readonly queue = new PromptStream()
  private q?: Query
  private started = false
  private disposed = false
  private readonly abort = new AbortController()
  private readonly unknownTypes = new Set<string>()
  private sessionId = ''
  /** 上一条 assistant 消息是否收到过流式 text_delta（本地斜杠命令没有 delta，只有整段 assistant 文本） */
  private streamedTextSinceAssistant = false
  /** 上一次通过 session_title_changed 报给渲染层的标题（CLI 会重复发同一条） */
  private lastSessionTitle = ''
  /** 主循环当前模型（init / setModel 更新）：result.modelUsage 按模型聚合，用它挑主模型的上下文窗口 */
  private mainModel = ''
  /** 上一次 result 的 total_cost_usd（SDK 给的是整条 query 的累计值，要取差值才是本轮花费） */
  private lastCumulativeCost = 0

  constructor(private readonly opts: AgentHostOptions) {}

  getSessionId(): string {
    return this.sessionId
  }

  start(): void {
    if (this.started) throw new Error('AgentHost 已经启动')
    this.started = true
    this.q = query({
      prompt: this.queue,
      options: {
        cwd: this.opts.cwd,
        env: buildChildEnv(this.opts.appVersion),
        includePartialMessages: true,
        forwardSubagentText: true,
        // Claude Code 自带的「下一句提示」预测（每轮 result 之后最多一条 prompt_suggestion）
        promptSuggestions: true,
        permissionMode: (this.opts.permissionMode ?? 'default') as PermissionMode,
        abortController: this.abort,
        stderr: (data: string) => this.emit({ type: 'stderr', text: data }),
        ...(this.opts.model ? { model: this.opts.model } : {}),
        ...(this.opts.effort ? { effort: this.opts.effort as never } : {}),
        ...(this.opts.resume ? { resume: this.opts.resume } : {}),
        ...(this.opts.executablePath ? { pathToClaudeCodeExecutable: this.opts.executablePath } : {}),
        canUseTool: async (
          toolName: string,
          input: Record<string, unknown>,
          extra: { suggestions?: PermissionUpdate[] }
        ) => {
          try {
            const decision = await this.opts.requestPermission({
              toolName,
              input,
              suggestions: extra.suggestions
            })
            if (decision.decision === 'deny') {
              return { behavior: 'deny' as const, message: '用户在 CC Go 中拒绝了该工具调用。' }
            }
            if (decision.decision === 'allow-always' && extra.suggestions?.length) {
              const picked = decision.destination
                ? extra.suggestions.filter(
                    (s) => (s as { destination?: string }).destination === decision.destination
                  )
                : extra.suggestions
              const rules = picked.length ? picked : extra.suggestions
              return {
                behavior: 'allow' as const,
                updatedInput: input,
                updatedPermissions: rules
              }
            }
            return { behavior: 'allow' as const, updatedInput: input }
          } catch (err) {
            return { behavior: 'deny' as const, message: `权限处理失败：${(err as Error).message}` }
          }
        }
      }
    })
    void this.pump()
  }

  /** 发送一条用户消息；带附件时组装成 image/document + text 内容块（M2） */
  send(input: string | OutgoingMessage): void {
    if (!this.started || this.disposed) throw new Error('会话尚未启动或已结束')
    const text = typeof input === 'string' ? input : input.text
    const attachments: AttachmentPayload[] = typeof input === 'string' ? [] : (input.attachments ?? [])

    if (attachments.length) {
      const blocks: Record<string, unknown>[] = attachments.map((a) => attachmentBlock(a.mediaType, a.dataBase64))
      if (text.trim()) blocks.push({ type: 'text', text })
      this.queue.push({
        type: 'user',
        message: { role: 'user', content: blocks as unknown as SDKUserMessage['message']['content'] },
        parent_tool_use_id: null
      })
      return
    }

    this.queue.push({
      type: 'user',
      message: { role: 'user', content: text },
      parent_tool_use_id: null
    })
  }

  async interrupt(): Promise<void> {
    await this.q?.interrupt()
  }

  /** 运行时切换权限模式（SDK 控制请求，仅流式输入模式可用） */
  async setPermissionMode(mode: PermissionModeName): Promise<void> {
    if (!this.q) throw new Error('会话尚未启动')
    await this.q.setPermissionMode(mode as PermissionMode)
    this.emit({ type: 'mode-changed', permissionMode: mode })
  }

  /** 运行时切换模型 */
  async setModel(model: string): Promise<void> {
    if (!this.q) throw new Error('会话尚未启动')
    this.mainModel = model
    await this.q.setModel(model)
    this.emit({ type: 'model-changed', model })
  }

  /** 运行时调整 effort（走 applyFlagSettings 的 effortLevel，与终端 /effort 等价） */
  async setEffort(effort: EffortLevelName): Promise<void> {
    if (!this.q) throw new Error('会话尚未启动')
    await this.q.applyFlagSettings({ effortLevel: effort } as never)
    this.emit({ type: 'effort-changed', effort })
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    try {
      this.queue.close()
    } catch {
      /* 忽略 */
    }
    try {
      await this.q?.return(undefined)
    } catch {
      /* 忽略 */
    }
    try {
      this.abort.abort()
    } catch {
      /* 忽略 */
    }
    this.emit({ type: 'closed', reason: 'disposed' })
  }

  private emit(event: AgentEvent): void {
    try {
      this.opts.onEvent(event)
    } catch {
      /* 渲染层已销毁时忽略 */
    }
  }

  private async pump(): Promise<void> {
    try {
      for await (const message of this.q!) this.handle(message)
    } catch (err) {
      if (!this.disposed) this.emit({ type: 'notice', level: 'error', text: describe(err) })
    } finally {
      this.emit({ type: 'closed', reason: this.disposed ? 'disposed' : 'idle' })
    }
  }

  /** 把 SDK 事件归一化成 AgentEvent；未知类型只计数，不抛错（PLAN §2.1 第 3 条） */
  private handle(raw: unknown): void {
    const m = raw as Record<string, unknown>
    const type = String(m?.type ?? '')
    switch (type) {
      case 'prompt_suggestion': {
        const text = typeof m.suggestion === 'string' ? m.suggestion.trim() : ''
        if (text) this.emit({ type: 'prompt-suggestion', text })
        return
      }
      case 'conversation_reset': {
        // /clear 等触发的会话重置：CLI 会给一个新的 conversation id，累计费用也从头算
        const next = String(m.new_conversation_id ?? '')
        if (next) this.sessionId = next
        this.lastCumulativeCost = 0
        this.emit({ type: 'conversation-reset', newSessionId: next, trigger: String(m.trigger ?? '') })
        return
      }
      case 'system': {
        const subtype = String(m.subtype ?? '')
        if (subtype === 'init') {
          this.sessionId = String(m.session_id ?? '')
          if (typeof m.model === 'string' && m.model) this.mainModel = m.model
          this.emit({
            type: 'init',
            sessionId: this.sessionId,
            model: m.model as string | undefined,
            cwd: String(m.cwd ?? this.opts.cwd),
            tools: Array.isArray(m.tools) ? (m.tools as string[]) : [],
            slashCommands: Array.isArray(m.slash_commands) ? (m.slash_commands as string[]) : [],
            terminalSlashCommands: Array.isArray(m.terminal_slash_commands)
              ? (m.terminal_slash_commands as string[])
              : [],
            permissionMode: m.permissionMode as string | undefined,
            cliVersion: m.claude_code_version as string | undefined,
            apiKeySource: m.apiKeySource as string | undefined,
            mcpServers: mcpServersFromInit(m.mcp_servers),
            agents: namesFromInit(m.agents),
            skills: namesFromInit(m.skills)
          })
        } else if (subtype === 'api_error') {
          const error = m.error as { message?: string } | undefined
          this.emit({ type: 'notice', level: 'error', text: String(error?.message ?? 'api_error') })
        } else if (subtype === 'status') {
          // 阶段提示：status 为 'compacting' | 'requesting' | null，null 表示阶段结束
          const compactResult = typeof m.compact_result === 'string' ? m.compact_result : undefined
          const compactError = typeof m.compact_error === 'string' ? m.compact_error : undefined
          this.emit({
            type: 'status',
            status: typeof m.status === 'string' ? m.status : null,
            compactResult,
            compactError
          })
          if (compactResult === 'failed' && compactError) {
            this.emit({ type: 'notice', level: 'warn', text: `上下文压缩失败：${compactError}` })
          }
        } else if (subtype === 'compact_boundary') {
          // 上下文压缩完成：CLI 自己压缩，这里只把元信息透传给渲染层（/compact 显式入口与自动压缩都会走）
          const meta = compactMetaFrom(m) ?? {}
          this.emit({
            type: 'compact',
            trigger: meta.trigger,
            preTokens: meta.preTokens,
            postTokens: meta.postTokens,
            durationMs: meta.durationMs
          })
        } else if (subtype === 'thinking_tokens') {
          const estimated = Number(m.estimated_tokens ?? 0)
          if (Number.isFinite(estimated)) {
            this.emit({
              type: 'thinking-tokens',
              estimated,
              delta: Number(m.estimated_tokens_delta ?? 0) || 0
            })
          }
        } else if (subtype === 'local_command_output') {
          // 本地斜杠命令（/voice、/usage…）的输出：当作助手正文显示
          const text = typeof m.content === 'string' ? m.content : ''
          if (text.trim()) this.emit({ type: 'text-delta', text })
        } else if (subtype === 'session_title_changed') {
          // /rename 之后 CLI 发的会话改名（侧栏由 watchProjects 自动刷新）；同一标题只发一次
          const title = String(m.title ?? '')
          if (title && title !== this.lastSessionTitle) {
            this.lastSessionTitle = title
            this.emit({ type: 'session-title', title })
          }
        } else if (KNOWN_SYSTEM_SUBTYPES.has(subtype)) {
          // 已知但当前不在 UI 呈现，静默忽略
        } else {
          this.noteUnknown(`system:${subtype}`)
        }
        return
      }
      case 'stream_event': {
        const ev = m.event as { type?: string; delta?: Record<string, unknown> } | undefined
        if (ev?.type === 'content_block_delta') {
          const delta = ev.delta
          if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
            this.streamedTextSinceAssistant = true
            this.emit({ type: 'text-delta', text: delta.text })
          } else if (delta?.type === 'thinking_delta' && typeof delta.thinking === 'string') {
            this.emit({ type: 'thinking-delta', text: delta.thinking })
          }
        }
        return
      }
      case 'assistant': {
        const content = (m.message as { content?: unknown[] } | undefined)?.content
        const parentId = (m.parent_tool_use_id as string | null | undefined) ?? null
        if (Array.isArray(content)) {
          for (const block of content as Array<Record<string, unknown>>) {
            if (block?.type === 'tool_use') {
              this.emit({
                type: 'tool-use',
                id: String(block.id ?? ''),
                name: String(block.name ?? 'tool'),
                input: block.input,
                parentToolUseId: parentId
              })
            } else if (
              block?.type === 'text' &&
              parentId &&
              typeof block.text === 'string' &&
              block.text.trim()
            ) {
              this.emit({ type: 'subagent-text', parentToolUseId: parentId, text: block.text })
            }
          }
        }
        // 本地斜杠命令（/compact、/cost、/rename…）直接给整段 assistant 文本、没有流式 delta；
        // 补发成 text-delta，渲染层才显示得出命令输出
        if (!parentId && !this.streamedTextSinceAssistant && Array.isArray(content)) {
          const joined = (content as Array<Record<string, unknown>>)
            .filter((b) => b?.type === 'text' && typeof b.text === 'string')
            .map((b) => String(b.text))
            .join('\n')
            .trim()
          if (joined) this.emit({ type: 'text-delta', text: joined })
        }
        this.streamedTextSinceAssistant = false
        // 用量：assistant 消息的 message.usage 是「这一次 API 请求」的用量，
        // contextTokens = input + cache_read + cache_creation 就是当前上下文占用。
        // 子代理（parent_tool_use_id 非空）有自己的上下文，不能覆盖主会话的上下文用量。
        // 流式模式（includePartialMessages）下 CLI 每个 content block 发一条 assistant 消息，
        // 其 output_tokens 是 0 / 非最终值，只有 prompt 侧计数可信。
        const u = parentId ? undefined : (m.message as { usage?: Record<string, unknown> } | undefined)?.usage
        if (u) {
          const num = (k: string): number | undefined => (typeof u[k] === 'number' ? (u[k] as number) : undefined)
          const input = num('input_tokens')
          const out = num('output_tokens')
          const cr = num('cache_read_input_tokens')
          const cw = num('cache_creation_input_tokens')
          const ctx = (input ?? 0) + (cr ?? 0) + (cw ?? 0)
          // 本地命令的 synthetic 消息全是 0，别把状态行里的用量清零
          if (ctx + (out ?? 0) > 0) {
            this.emit({
              type: 'usage',
              source: 'assistant',
              messageId: typeof (m.message as { id?: unknown } | undefined)?.id === 'string' ? ((m.message as { id: string }).id) : undefined,
              stopReason: typeof (m.message as { stop_reason?: unknown } | undefined)?.stop_reason === 'string' ? ((m.message as { stop_reason: string }).stop_reason) : undefined,
              inputTokens: input,
              outputTokens: out,
              cacheReadTokens: cr,
              cacheWriteTokens: cw,
              contextTokens: ctx > 0 ? ctx : undefined
            })
          }
        }
        return
      }
      case 'user': {
        const content = (m.message as { content?: unknown } | undefined)?.content
        const parentId = (m.parent_tool_use_id as string | null | undefined) ?? null
        if (Array.isArray(content)) {
          const singleResult = content.filter(b => b?.type === 'tool_result').length === 1
          for (const block of content as Array<Record<string, unknown>>) {
            if (block?.type === 'tool_result') {
              this.emit({
                type: 'tool-result',
                patch: !block.is_error && singleResult
                  ? recordedPatch(m.tool_use_result) : undefined,
                id: String(block.tool_use_id ?? ''),
                ok: !block.is_error,
                preview: previewOf(block.content),
                parentToolUseId: parentId
              })
            } else if (
              block?.type === 'text' &&
              parentId &&
              typeof block.text === 'string' &&
              block.text.trim()
            ) {
              this.emit({ type: 'subagent-text', parentToolUseId: parentId, text: block.text })
            }
          }
        }
        return
      }
      case 'result': {
        const modelUsage = (m.modelUsage as Record<string, ModelUsageEntry> | undefined) ?? {}
        const modelEntries = Object.values(modelUsage)
        // 整轮聚合用量（= 整轮所有 API 请求的累加）+ 耗时 → 渲染层只拿它算整轮 tokens/s；
        // 上下文占用（contextTokens）只能来自 assistant 消息（单次请求的 prompt 侧），这里不给。
        const ru = m.usage as Record<string, unknown> | undefined
        const numTurns = typeof m.num_turns === 'number' ? m.num_turns : undefined
        const localTurn = numTurns === 0 && modelEntries.length === 0
        const contextWindow = pickContextWindow(modelUsage, this.mainModel)
        // 每个模型自己的窗口都发给渲染层缓存（转录里记的是响应模型名，可能和主模型别名不同）
        const modelWindows = collectContextWindows(modelUsage)
        const durationMs = typeof m.duration_ms === 'number' ? m.duration_ms : undefined
        // SDK 的 total_cost_usd 是整条 query 的累计值（流式输入会话里跨轮累加），取差值才是本轮花费
        const { cost: costUsd, next: cumulativeCost } = turnCost(
          typeof m.total_cost_usd === 'number' ? m.total_cost_usd : undefined,
          this.lastCumulativeCost
        )
        this.lastCumulativeCost = cumulativeCost
        if (ru && !localTurn) {
          const num = (k: string): number | undefined =>
            typeof ru[k] === 'number' ? (ru[k] as number) : undefined
          this.emit({
            type: 'usage',
            source: 'result',
            inputTokens: num('input_tokens'),
            outputTokens: num('output_tokens'),
            cacheReadTokens: num('cache_read_input_tokens'),
            cacheWriteTokens: num('cache_creation_input_tokens'),
            contextWindow,
            modelContextWindows: Object.keys(modelWindows).length ? modelWindows : undefined,
            durationMs,
            costUsd,
            numTurns
          })
        }
        this.emit({
          type: 'result',
          inputTokens: typeof ru?.input_tokens === 'number'
            ? ru.input_tokens + Number(ru.cache_read_input_tokens ?? 0) + Number(ru.cache_creation_input_tokens ?? 0) : undefined,
          outputTokens: typeof ru?.output_tokens === 'number' ? ru.output_tokens : undefined,
          subtype: String(m.subtype ?? ''),
          isError: Boolean(m.is_error),
          costUsd,
          durationMs,
          numTurns,
          contextWindow,
          stopReason: m.stop_reason as string | undefined,
          text: typeof m.result === 'string' ? m.result : undefined,
          /** 本地斜杠命令（/cost、/rename…）造成的“回合”：渲染层不显示「回合结束」行 */
          local: localTurn
        })
        return
      }
      default:
        if (isSilentMessageType(type)) return
        this.noteUnknown(type || '(empty)')
    }
  }

  private noteUnknown(type: string): void {
    if (this.unknownTypes.has(type)) return
    this.unknownTypes.add(type)
    // 未知事件只进诊断中心（ignored-event），不在聊天区弹「已忽略未知事件类型」提示
    this.emit({ type: 'ignored-event', types: [...this.unknownTypes] })
  }
}

function previewOf(content: unknown): string {
  let text = ''
  if (typeof content === 'string') text = content
  else if (Array.isArray(content)) {
    text = content
      .map((c) => (c && typeof c === 'object' && 'text' in (c as object) ? String((c as { text?: unknown }).text ?? '') : ''))
      .join(' ')
  } else if (content != null) text = JSON.stringify(content)
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 400 ? flat.slice(0, 400) + '…' : flat
}

function describe(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`
  return String(err)
}
