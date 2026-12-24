/**
 * 回复下方「本轮用量胶囊 + Token 消耗明细」的纯函数（无 React 依赖，方便无 GUI 单测）。
 *
 * 语义对齐 PI-Desktop（apps/desktop/src/lib/context-usage.ts、UsageDetails.tsx）：
 * - 一轮 = 用户提问 → 本轮 result 之间的所有模型调用；
 * - TurnMetrics.inputTokens 是「含缓存」的 prompt 侧总量（input + cache_read + cache_creation），
 *   与 result.usage / 历史转录的口径一致；明细里再拆成 未命中 / 缓存读 / 缓存写 三桶；
 * - 合计 = 输入（含缓存）+ 输出；命中率 = 缓存读 ÷ 输入（含缓存）；
 * - 速度 = 输出 ÷ 耗时（整轮墙钟，含等工具 / 等授权 —— PI 的「含等待」口径）。
 */
import type { ModelCallUsage, TurnMetrics, UsageScope } from '../../shared/types'

const positive = (value: number | undefined): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0

export interface TurnUsageBreakdown {
  /** 未命中缓存的输入（这次真正新读进上下文的 prompt token） */
  inputTokens: number
  /** 整轮输入（含缓存）= inputTokens + cacheReadTokens + cacheWriteTokens */
  promptTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  /** 合计 = promptTokens + outputTokens */
  totalTokens: number
}

export function turnUsageBreakdown(metrics: TurnMetrics | undefined): TurnUsageBreakdown {
  const promptTokens = positive(metrics?.inputTokens)
  const cacheReadTokens = positive(metrics?.cacheReadTokens)
  const cacheWriteTokens = positive(metrics?.cacheWriteTokens)
  const outputTokens = positive(metrics?.outputTokens)
  const inputTokens = Math.max(0, promptTokens - cacheReadTokens - cacheWriteTokens)
  return {
    inputTokens,
    promptTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens: promptTokens + outputTokens
  }
}

/** 缓存命中率（%，一位小数）：缓存读 ÷ 输入（含缓存）；没有缓存计数时 undefined */
export function calculateCacheRate(
  breakdown: Pick<TurnUsageBreakdown, 'promptTokens' | 'cacheReadTokens' | 'cacheWriteTokens'>
): number | undefined {
  if (breakdown.cacheReadTokens <= 0 && breakdown.cacheWriteTokens <= 0) return undefined
  if (breakdown.promptTokens <= 0) return undefined
  return Math.round((breakdown.cacheReadTokens / breakdown.promptTokens) * 1000) / 10
}

/** 生成速度（tokens/s）：输出 ÷ 耗时（含等待）；缺一个就 undefined */
export function calculateTokenRate(outputTokens: number, durationMs: number | undefined): number | undefined {
  if (!Number.isFinite(outputTokens) || outputTokens <= 0) return undefined
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs <= 0) return undefined
  return Math.max(1, Math.round(outputTokens / (durationMs / 1000)))
}

function trimFraction(text: string): string {
  if (!text.includes('.')) return text
  return text.replace(/0+$/, '').replace(/\.$/, '')
}

/** 紧凑 token 数：1234 → 1.2K，1_050_000 → 1.05M（同 PI-Desktop formatCompactTokenCount） */
export function formatCompactTokenCount(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0'
  if (tokens < 1000) return String(Math.round(tokens))
  const thousands = tokens / 1000
  const k = trimFraction(thousands.toFixed(1))
  if (Number(thousands.toFixed(1)) < 1000) return `${k}K`
  return `${trimFraction((tokens / 1_000_000).toFixed(2))}M`
}

export interface ModelCallLatency {
  count: number
  average: number
  earliest: number
  latest: number
}

export interface ModelCallSummary {
  /** 调用次数（去重后的响应条数） */
  count: number
  /** 是否每次都拿到了计时（实时回合通常为 true；历史会话为 false） */
  complete: boolean
  /** 计时调用的累计耗时 */
  durationMs?: number
  /** 平均输出速率（tokens/s，含等待） */
  average?: number
  fastest?: number
  slowest?: number
  latency?: ModelCallLatency
  /** 结束原因 → 次数（按首次出现顺序） */
  reasons: Array<[string, number]>
}

/** 汇总逐次模型调用：耗时 / 速率 / 首字延迟 / 结束原因 */
export function summarizeModelCalls(calls: ModelCallUsage[] | undefined): ModelCallSummary | undefined {
  const list = calls ?? []
  if (!list.length) return undefined
  const timed = list.filter((c) => positive(c.durationMs) > 0)
  let totalDuration = 0
  let outputSum = 0
  const rates: number[] = []
  for (const call of timed) {
    const ms = positive(call.durationMs)
    totalDuration += ms
    const out = positive(call.outputTokens)
    outputSum += out
    if (out > 0) rates.push(out / (ms / 1000))
  }
  // 首字延迟只统计落在本次调用耗时之内的样本（同 PI-Desktop 的 summarizeModelCalls）
  const latencies = list
    .filter((c) => {
      const first = positive(c.firstTokenMs)
      return first > 0 && (c.durationMs === undefined || first <= positive(c.durationMs))
    })
    .map((c) => positive(c.firstTokenMs))
  const reasons = new Map<string, number>()
  for (const call of list) {
    if (!call.stopReason) continue
    reasons.set(call.stopReason, (reasons.get(call.stopReason) ?? 0) + 1)
  }
  const summary: ModelCallSummary = {
    count: list.length,
    complete: timed.length === list.length,
    reasons: [...reasons.entries()]
  }
  if (totalDuration > 0) summary.durationMs = totalDuration
  // 平均输出速率（含等待）：计时调用的输出之和 ÷ 计时调用的耗时之和
  if (outputSum > 0 && totalDuration > 0) {
    summary.average = Math.round(outputSum / (totalDuration / 1000))
  }
  // 最快 / 最慢只在至少两次可测速率时才有意义（同 PI-Desktop）
  if (rates.length > 1) {
    summary.fastest = Math.round(Math.max(...rates))
    summary.slowest = Math.round(Math.min(...rates))
  }
  if (latencies.length) {
    summary.latency = {
      count: latencies.length,
      average: Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length),
      earliest: Math.min(...latencies),
      latest: Math.max(...latencies)
    }
  }
  return summary
}

/** 秒数文本：< 60s 保留一位小数（整数省去 .0），≥ 60s 显示「X 分 Y 秒」 */
export function formatSeconds(ms: number): { kind: 'seconds'; value: string } | { kind: 'minutes'; m: number; s: number } {
  const seconds = ms / 1000
  if (seconds >= 60) return { kind: 'minutes', m: Math.floor(seconds / 60), s: Math.round(seconds % 60) }
  const rounded = Math.round(seconds * 10) / 10
  return { kind: 'seconds', value: Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1) }
}


/* ------------------------------ 浮层定位（对齐 PI-Desktop） ------------------------------ */

export interface UsagePopoverPlacement {
  left: number
  /** 放在胶囊上方时用 bottom 锚定（浮层向上生长） */
  top?: number
  bottom?: number
  maxWidth: number
  maxHeight: number
}

/** 浮层与面板边缘的留白、与胶囊的间距、优先放上方的门槛、浮层宽度（同 PI-Desktop） */
export const POPOVER_MARGIN = 16
export const POPOVER_GAP = 8
export const POPOVER_PREFERRED_ABOVE = 152
export const POPOVER_WIDTH = 328

export interface PopoverBounds {
  left: number
  right: number
  top: number
  bottom: number
}

/**
 * 「Token 消耗明细」浮层的定位（移植 PI-Desktop 的 placeTurnUsage / placeContextInspector）：
 * - 横向夹在对话面板（cc-go 里是 .chat）内，不跨到侧栏（pane 只用于横向，纵向按视口）；
 * - 纵向优先放在胶囊上方（上方空间 ≥ 152px 或比下方宽裕），否则放下方；
 * - maxHeight 取所选方向的实际可用高度：内容再长（例如展开「模型调用明细」）也在浮层内部滚动，
 *   不会顶出窗口被裁掉；触发按钮滚出视口或没空间时返回 null（调用方收起浮层）。
 */
export function placeTurnUsagePopover(
  trigger: { left: number; top: number; bottom: number },
  pane: PopoverBounds | null,
  viewport: { width: number; height: number }
): UsagePopoverPlacement | null {
  const bounds = pane ?? { left: 0, right: viewport.width, top: 0, bottom: viewport.height }
  const left = Math.max(0, bounds.left) + POPOVER_MARGIN
  const right = Math.min(viewport.width, bounds.right) - POPOVER_MARGIN
  const maxWidth = Math.floor(right - left)
  if (maxWidth <= 0) return null
  // 触发按钮已经被滚出视口
  if (trigger.bottom <= 0 || trigger.top >= viewport.height) return null

  const width = Math.min(POPOVER_WIDTH, maxWidth)
  const maximumLeft = Math.max(left, right - width)
  const clampedLeft = Math.min(Math.max(left, trigger.left), maximumLeft)

  // 纵向按整个视口算（同 PI-Desktop：浮层可以盖住顶栏，但不能出窗口上下边）
  const spaceAbove = Math.floor(trigger.top - POPOVER_GAP - POPOVER_MARGIN)
  const spaceBelow = Math.floor(viewport.height - POPOVER_MARGIN - (trigger.bottom + POPOVER_GAP))
  if (Math.max(spaceAbove, spaceBelow) <= 0) return null

  if (spaceAbove >= POPOVER_PREFERRED_ABOVE || spaceAbove >= spaceBelow) {
    return { left: clampedLeft, bottom: viewport.height - trigger.top + POPOVER_GAP, maxWidth, maxHeight: spaceAbove }
  }
  return { left: clampedLeft, top: trigger.bottom + POPOVER_GAP, maxWidth, maxHeight: spaceBelow }
}

/* ------------------------- 状态行浮层的三档统计（对齐 PI-Desktop PR #2949） ------------------------- */

/**
 * 把状态行的用量快照（实时事件或历史转录恢复出来的那一份）折成一档统计。
 *
 * 快照里没有观测到的字段不补 0：耗时 / 吞吐缺省，上下文占用只在有 prompt 侧计数时给出。
 */
export function scopeFromUsage(snapshot: {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  contextTokens?: number
  durationMs?: number
  throughput?: number
  numTurns?: number
}): UsageScope | undefined {
  const hasCounts =
    snapshot.inputTokens !== undefined ||
    snapshot.outputTokens !== undefined ||
    snapshot.cacheReadTokens !== undefined ||
    snapshot.cacheWriteTokens !== undefined
  if (!hasCounts && snapshot.contextTokens === undefined) return undefined
  const input = positive(snapshot.inputTokens)
  const cacheRead = positive(snapshot.cacheReadTokens)
  const cacheWrite = positive(snapshot.cacheWriteTokens)
  const output = positive(snapshot.outputTokens)
  const prompt = input + cacheRead + cacheWrite
  const scope: UsageScope = {
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    promptTokens: prompt,
    totalTokens: prompt + output,
    requests: positive(snapshot.numTurns)
  }
  if (snapshot.contextTokens !== undefined) scope.contextTokens = positive(snapshot.contextTokens)
  if (snapshot.durationMs !== undefined && snapshot.durationMs > 0) {
    scope.durationMs = Math.round(snapshot.durationMs)
  }
  if (snapshot.throughput !== undefined && snapshot.throughput > 0) {
    scope.throughput = Math.round(snapshot.throughput)
  }
  return scope
}