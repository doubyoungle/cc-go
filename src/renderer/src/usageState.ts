/**
 * 状态行的「用量」状态更新（纯函数，方便无 GUI 单测）。
 *
 * 两条 usage 事件语义完全不同（见 shared/types.ts 的注释与实测）：
 * - assistant：`message.usage` 是单次 API 请求的用量 → `contextTokens` 是**当前上下文占用**；
 * - result：`usage` 是整轮所有 API 请求的**累加** → 只能算整轮吞吐 / 费用，绝不能拿来当上下文占用
 *   （否则长任务里 3 次请求 × 13k 会被算成 41k，除以 200k 窗口就是几百 %）。
 */
import type { AgentEvent } from '../../shared/types'

export interface UsageSnapshot {
  contextTokens?: number
  contextWindow?: number
  /** 该快照来自哪个模型（从历史会话转录恢复时带上，用来查窗口缓存） */
  model?: string
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  /** tokens/s（来自 result 的整轮聚合） */
  throughput?: number
  durationMs?: number
  costUsd?: number
  numTurns?: number
}

type UsageEvent = Extract<AgentEvent, { type: 'usage' }>

/** 新一轮开始：清掉上一轮的耗时 / 费用 / 吞吐（避免上一轮的 result 混进这一轮的实时指标），保留上下文占用与窗口 */
export function resetTurnUsage(prev: UsageSnapshot): UsageSnapshot {
  const next: UsageSnapshot = {}
  if (prev.contextTokens !== undefined) next.contextTokens = prev.contextTokens
  if (prev.contextWindow !== undefined) next.contextWindow = prev.contextWindow
  return next
}

/** /clear 之后上下文为空：连上下文占用一起清掉，只留窗口 */
export function clearContextUsage(prev: UsageSnapshot): UsageSnapshot {
  return prev.contextWindow === undefined ? {} : { contextWindow: prev.contextWindow }
}

/** 把一条 usage 事件并进用量状态 */
export function mergeUsage(prev: UsageSnapshot, ev: UsageEvent): UsageSnapshot {
  const next: UsageSnapshot = { ...prev }
  const fromResult = ev.source === 'result'
  // 上下文占用只认 assistant（单次请求的 prompt 侧）；result 的 usage 是整轮累加值，不算上下文
  if (ev.contextTokens !== undefined && !fromResult) next.contextTokens = ev.contextTokens
  if (ev.contextWindow !== undefined) next.contextWindow = ev.contextWindow
  if (ev.inputTokens !== undefined) next.inputTokens = ev.inputTokens
  // 流式模式下 assistant 消息的 output_tokens 是 0 / 非最终值，别把已有数字刷成 0
  if (ev.outputTokens !== undefined && !(ev.source === 'assistant' && ev.outputTokens === 0)) {
    next.outputTokens = ev.outputTokens
  }
  if (ev.cacheReadTokens !== undefined) next.cacheReadTokens = ev.cacheReadTokens
  if (ev.cacheWriteTokens !== undefined) next.cacheWriteTokens = ev.cacheWriteTokens
  if (ev.durationMs !== undefined) next.durationMs = ev.durationMs
  if (ev.costUsd !== undefined) next.costUsd = ev.costUsd
  if (ev.numTurns !== undefined) next.numTurns = ev.numTurns
  // 整轮吞吐：整轮输出 token ÷ 整轮墙钟（只有 result 才有）
  if (fromResult && ev.durationMs && ev.outputTokens) {
    const sec = ev.durationMs / 1000
    if (sec > 0) next.throughput = Math.max(1, Math.round(ev.outputTokens / sec))
  }
  return next
}
