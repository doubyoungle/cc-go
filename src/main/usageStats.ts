/**
 * 用量统计里需要单测的纯函数（主进程侧，无 Electron / SDK 依赖）。
 *
 * 背景（实测 `@anthropic-ai/claude-agent-sdk@0.3.352` 的 result 事件）：
 * - `result.usage` 是**整轮所有 API 请求的累加**（一次 3 次请求的回合：13450 + 13779 + 13852
 *   累加成 41081），所以它只能算整轮吞吐 / 费用，**不能**当「当前上下文占用」；
 * - `result.modelUsage` 是按模型聚合的（主模型 + 子代理 / 辅助调用），且跨轮累计；
 * - `result.total_cost_usd` 在 streaming-input 会话里也是跨轮累计值（每轮带「运行到现在的总额」）。
 */

/** `result.modelUsage[模型]` 里用得到的字段 */
export interface ModelUsageEntry {
  contextWindow?: number
  inputTokens?: number
  outputTokens?: number
  cacheReadInputTokens?: number
  cacheCreationInputTokens?: number
}

/**
 * 从 `result.modelUsage` 里挑主模型的上下文窗口：
 * 1. 优先按主模型 id 精确匹配（init / model-changed 给的模型名，实测与 modelUsage 的 key 一致）；
 * 2. 对不上（别名 / 供应商改名）时取 token 用量最大的条目 —— 主循环用量远大于子代理 / 辅助调用。
 */
export function pickContextWindow(
  modelUsage: Record<string, ModelUsageEntry> | undefined,
  mainModel: string
): number | undefined {
  const entries = Object.entries(modelUsage ?? {}).filter(
    (entry): entry is [string, ModelUsageEntry] =>
      typeof entry[1]?.contextWindow === 'number' && (entry[1].contextWindow as number) > 0
  )
  if (!entries.length) return undefined
  const exact = entries.find(([model]) => model === mainModel)
  if (exact) return exact[1].contextWindow
  const weight = ([, v]: [string, ModelUsageEntry]): number =>
    (v.inputTokens ?? 0) + (v.outputTokens ?? 0) + (v.cacheReadInputTokens ?? 0) + (v.cacheCreationInputTokens ?? 0)
  return entries.reduce((best, cur) => (weight(cur) > weight(best) ? cur : best))[1].contextWindow
}

/**
 * `total_cost_usd` 折成「本轮」花费：累计值变大 → 取差值；变小（/clear 把累计值重置了）→ 这个值就是本轮。
 * 返回 `next` 供下一次调用作为 baseline。
 */

/** 收集 `result.modelUsage` 里每个模型自己的上下文窗口（模型 id → tokens；无效值跳过） */
export function collectContextWindows(
  modelUsage: Record<string, ModelUsageEntry> | undefined
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [model, entry] of Object.entries(modelUsage ?? {})) {
    const win = entry?.contextWindow
    if (typeof win === 'number' && win > 0) out[model] = Math.round(win)
  }
  return out
}
export function turnCost(cumulative: number | undefined, last: number): { cost?: number; next: number } {
  if (typeof cumulative !== 'number' || !Number.isFinite(cumulative)) return { cost: undefined, next: last }
  const cost = cumulative >= last ? cumulative - last : cumulative
  return { cost, next: cumulative }
}
