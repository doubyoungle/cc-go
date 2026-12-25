/**
 * 从会话转录（`~/.claude/projects/<项目>/<sessionId>.jsonl`）推导「上一次回合结束时的用量状态」，
 * 让重开 CC Go / 打开历史会话时状态行依旧显示上次的上下文占用与生成速度。
 *
 * 纯函数（入参是解析后的 jsonl 行对象），方便无 GUI 单测。
 *
 * 实测转录结构（CLI 2.1.352，见 DEVELOPMENT.md 的用量统计条目）：
 * - `user`：真实提问带文本块 / 图片 / 文档；工具结果也是 `type:'user'`（content 里只有 tool_result），不算新回合；
 * - `assistant`：一条模型响应按 content block 拆成多条，同一条响应共享 `message.id` 与 `message.usage`；
 *   与流式事件不同，转录里存的是**最终值**（`output_tokens` 不为 0），
 *   - 上下文占用 = 最后一条 assistant 的 `input + cache_read + cache_creation`；
 *   - 一轮的 input / output / cache = 按 `message.id` 去重后累加；
 * - 子代理消息 `isSidechain:true`（或 `parent_tool_use_id` 非空）→ 不属于主会话，跳过；
 * - 转录里没有 `result` 记录，所以拿不到费用；轮次 = 本轮去重后的 assistant 条数（= 模型往返次数）。
 */
import type { SessionUsage, SessionUsageScopes, UsageScope } from '../shared/types'

/** 转录行里用得到的字段（其余类型——ai-title / api-request / mode 等——忽略） */
export interface TranscriptEntry {
  type?: unknown
  subtype?: unknown
  isSidechain?: unknown
  parent_tool_use_id?: unknown
  timestamp?: unknown
  message?: unknown
  /** 上下文压缩边界（system/compact_boundary）的元信息：jsonl camelCase / SDK snake_case / 顶层平铺 */
  compactMetadata?: unknown
  compact_metadata?: unknown
  postTokens?: unknown
  post_tokens?: unknown
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * compact_boundary 记录的压缩后 token 数（postTokens / post_tokens）。
 * 兼容 jsonl 的嵌套 compactMetadata、SDK 的 compact_metadata 以及顶层平铺字段；无效/缺省返回 undefined。
 */
function compactPostTokens(entry: TranscriptEntry): number | undefined {
  const nested = isRecord(entry.compact_metadata)
    ? entry.compact_metadata
    : isRecord(entry.compactMetadata)
      ? entry.compactMetadata
      : null
  const raw = nested?.postTokens ?? nested?.post_tokens ?? entry.postTokens ?? entry.post_tokens
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : undefined
}

interface Agg {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

const EMPTY: Agg = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

/** 是否是一条「真实用户提问」（而不是工具结果回传） */
function isRealPrompt(message: unknown): boolean {
  const content = (message as { content?: unknown } | undefined)?.content
  if (typeof content === 'string') return content.trim().length > 0
  if (!Array.isArray(content)) return false
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    const b = block as { type?: unknown; text?: unknown }
    if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) return true
    if (b.type === 'image' || b.type === 'document') return true
  }
  return false
}

function addTo(target: Agg, delta: Agg, sign = 1): void {
  target.input += sign * delta.input
  target.output += sign * delta.output
  target.cacheRead += sign * delta.cacheRead
  target.cacheWrite += sign * delta.cacheWrite
}

function numbersOf(usage: Record<string, unknown>): Agg {
  const n = (k: string): number => (typeof usage[k] === 'number' && Number.isFinite(usage[k] as number) ? (usage[k] as number) : 0)
  return {
    input: n('input_tokens'),
    output: n('output_tokens'),
    cacheRead: n('cache_read_input_tokens'),
    cacheWrite: n('cache_creation_input_tokens')
  }
}

/**
 * 计算「上一次回合」的用量快照。没有可用数据时返回空对象。
 * @param modelWindows 模型 id → 上下文窗口（应用设置里缓存的 modelContextWindows）
 */
export function lastTurnUsageFromTranscript(
  entries: TranscriptEntry[],
  modelWindows: Record<string, number> = {}
): SessionUsage {
  const turn = new Map<string, Agg>()
  const totals: Agg = { ...EMPTY }
  let turnStart: number | undefined
  let turnEnd: number | undefined
  /** 最后一条 assistant 消息的 prompt 侧 token（= 当前上下文占用）与模型 */
  let contextTokens: number | undefined
  let model = ''
  /** 当前回合还没有 assistant 响应时（例如最后一条提问还没答复），回退到上一回合的汇总 */
  let prev: { totals: Agg; durationMs?: number; rounds: number } | undefined
  let anon = 0

  const spanMs = (): number | undefined =>
    turnStart !== undefined && turnEnd !== undefined && turnEnd > turnStart
      ? Math.round(turnEnd - turnStart)
      : undefined

  const resetTurn = (start: number | undefined): void => {
    if (turn.size) prev = { totals: { ...totals }, durationMs: spanMs(), rounds: turn.size }
    turn.clear()
    totals.input = totals.output = totals.cacheRead = totals.cacheWrite = 0
    turnStart = start
    turnEnd = undefined
  }

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue
    const ts = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : NaN
    const time = Number.isFinite(ts) ? ts : undefined
    if (entry.type === 'system') {
      // 上下文压缩完成：压缩后的上下文占用以边界记录的 post tokens 为准
      // （否则重开刚压缩过的会话时，状态行会退回最后一条 assistant 的压缩前占用）。
      if (entry.subtype === 'compact_boundary') {
        const post = compactPostTokens(entry)
        if (post !== undefined) contextTokens = post
      }
      continue
    }
    if (entry.type === 'user') {
      if (isRealPrompt(entry.message)) resetTurn(time)
      continue
    }
    if (entry.type !== 'assistant') continue
    if (entry.isSidechain === true) continue
    const raw = entry.message
    if (!raw || typeof raw !== 'object') continue
    const message = raw as Record<string, unknown>
    if (message.parent_tool_use_id) continue
    const usage = message.usage
    if (!usage || typeof usage !== 'object') continue
    const agg = numbersOf(usage as Record<string, unknown>)
    const prompt = agg.input + agg.cacheRead + agg.cacheWrite
    // 本地斜杠命令等 synthetic 消息全为 0，跳过
    if (prompt + agg.output <= 0) continue

    if (turnStart === undefined) turnStart = time
    if (time !== undefined) turnEnd = time
    contextTokens = prompt > 0 ? prompt : contextTokens
    if (typeof message.model === 'string' && message.model) model = message.model

    const id = typeof message.id === 'string' && message.id ? message.id : `anon:${++anon}`
    const old = turn.get(id)
    if (old) addTo(totals, old, -1)
    turn.set(id, agg)
    addTo(totals, agg, 1)
  }

  const used = turn.size ? { totals, durationMs: spanMs(), rounds: turn.size } : prev
  if (!used && contextTokens === undefined) return {}

  const out: SessionUsage = {}
  if (contextTokens !== undefined) out.contextTokens = contextTokens
  if (model) out.model = model
  const window = model ? modelWindows[model] : undefined
  if (typeof window === 'number' && window > 0) out.contextWindow = window
  if (used) {
    out.inputTokens = used.totals.input
    out.outputTokens = used.totals.output
    out.cacheReadTokens = used.totals.cacheRead
    out.cacheWriteTokens = used.totals.cacheWrite
    if (used.rounds > 0) out.numTurns = used.rounds
    if (used.durationMs !== undefined) {
      out.durationMs = used.durationMs
      if (used.totals.output > 0) out.throughput = Math.max(1, Math.round(used.totals.output / (used.durationMs / 1000)))
    }
  }
  return out
}

/* ------------------------- 会话级统计三档（对齐 PI-Desktop PR #2949） ------------------------- */

/** 三档统计的类型定义在 shared/types（渲染层也要用），这里只做转发 */
export type { SessionUsageScopes, UsageScope }
function scopeOf(agg: Agg, requests: number): UsageScope {
  const prompt = agg.input + agg.cacheRead + agg.cacheWrite
  return {
    inputTokens: agg.input,
    outputTokens: agg.output,
    cacheReadTokens: agg.cacheRead,
    cacheWriteTokens: agg.cacheWrite,
    promptTokens: prompt,
    totalTokens: prompt + agg.output,
    requests
  }
}

/**
 * 一次扫描算出三档统计：
 *  - `lastRequest`：最后一条 assistant 响应的用量（同一 message.id 的多条 content block 共用一份 usage，去重）；
 *  - `lastTurn`：最近一轮（直接复用 lastTurnUsageFromTranscript，语义与状态行恢复完全一致）；
 *  - `session`：全会话累计（按 message.id 全局去重，子代理不计入主会话）。
 */
export function sessionUsageScopes(
  entries: TranscriptEntry[],
  modelWindows: Record<string, number> = {}
): SessionUsageScopes {
  const out: SessionUsageScopes = {}
  const seen = new Map<string, Agg>()
  const allTotals: Agg = { ...EMPTY }
  let lastRequest: Agg | undefined
  let anon = 0

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue
    if (entry.type !== 'assistant') continue
    if (entry.isSidechain === true) continue
    const raw = entry.message
    if (!raw || typeof raw !== 'object') continue
    const message = raw as Record<string, unknown>
    if (message.parent_tool_use_id) continue
    const usage = message.usage
    if (!usage || typeof usage !== 'object') continue
    const agg = numbersOf(usage as Record<string, unknown>)
    const prompt = agg.input + agg.cacheRead + agg.cacheWrite
    // 本地斜杠命令等 synthetic 消息全为 0，跳过
    if (prompt + agg.output <= 0) continue
    const id = typeof message.id === 'string' && message.id ? message.id : `anon:${++anon}`
    const old = seen.get(id)
    if (old) addTo(allTotals, old, -1)
    seen.set(id, agg)
    addTo(allTotals, agg, 1)
    lastRequest = agg
  }

  if (lastRequest) {
    out.lastRequest = {
      ...scopeOf(lastRequest, 1),
      contextTokens: lastRequest.input + lastRequest.cacheRead + lastRequest.cacheWrite
    }
  }
  if (seen.size) out.session = scopeOf(allTotals, seen.size)

  const turn = lastTurnUsageFromTranscript(entries, modelWindows)
  if (turn.inputTokens !== undefined || turn.outputTokens !== undefined) {
    const scope = scopeOf(
      {
        input: turn.inputTokens ?? 0,
        output: turn.outputTokens ?? 0,
        cacheRead: turn.cacheReadTokens ?? 0,
        cacheWrite: turn.cacheWriteTokens ?? 0
      },
      turn.numTurns ?? 0
    )
    if (turn.contextTokens !== undefined) scope.contextTokens = turn.contextTokens
    if (turn.durationMs !== undefined) scope.durationMs = turn.durationMs
    if (turn.throughput !== undefined) scope.throughput = turn.throughput
    out.lastTurn = scope
  }
  return out
}
