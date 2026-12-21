/**
 * 运行中实时指标：TTFT 与 TPS（纯函数，方便单测）。
 *
 * 思路参考 PI-Desktop 的 composer placeholder（`composer-placeholder-metrics.ts`）：
 *  - TTFT：发出消息 → 第一个流式输出（思考 / 正文 / 工具调用）的时间差；
 *  - TPS ：输出 token ÷ 流式时长（从第一个 token 算起）；
 *  - 输出 token 优先用 CLI 报告的 usage.outputTokens，没有就按已流式字符估算
 *    （每 4 个字符 ≈ 1 token，与 PI-Desktop 一致），并用 `estimated` 标出是估算；
 *  - 界面侧每秒最多刷新一次（见 COMPOSER_METRICS_REFRESH_MS）。
 */

/** 指标刷新间隔（ms） */
export const COMPOSER_METRICS_REFRESH_MS = 1000
/** 估算 token 用的「每 token 字符数」 */
export const CHARS_PER_TOKEN = 4
/** 流式时长太短时不报 TPS，避免除数过小导致数字乱跳 */
const MIN_STREAM_MS = 250

export interface ComposerRuntimeMetrics {
  /** 首个流式输出耗时（ms）；还没收到任何输出时为 undefined */
  ttftMs?: number
  /** 当前吞吐（tokens/s）；流式时长太短或没有 token 时为 undefined */
  tps?: number
  /** TPS 是否来自字符估算（没拿到 CLI 报告的 output tokens） */
  estimated: boolean
}

export interface ComposerMetricsInput {
  /** 当前是否有回合在跑 */
  busy: boolean
  /** 发出消息的时间戳（ms） */
  startedAt: number | null
  /** 第一个流式输出（思考 / 正文 / 工具调用）的时间戳（ms） */
  firstTokenAt: number | null
  /** 本轮已流式输出的字符数（正文 + 思考） */
  streamedChars: number
  /** CLI 在 assistant 消息里报告的 output tokens（可能还没到） */
  reportedOutputTokens?: number
  /** 当前时间，默认 Date.now()（测试用） */
  now?: number
}

/** 按字符数估算输出 token（每 4 个字符 1 个 token，至少 1 个） */
export function estimateTokensFromChars(chars: number): number {
  return chars > 0 ? Math.max(1, Math.ceil(chars / CHARS_PER_TOKEN)) : 0
}

/**
 * 节流判定：返回可以刷新的时间点（now），不需要刷新时返回 undefined。
 * 第一次调用（last 为 undefined）直接刷新。
 */
export function nextMetricsRefresh(now: number, last: number | undefined): number | undefined {
  if (last === undefined) return now
  if (now - last < COMPOSER_METRICS_REFRESH_MS) return undefined
  return now
}

/** 算出当前的 TTFT / TPS；不在运行中或还没开始计时返回 undefined */
export function composerRuntimeMetrics(input: ComposerMetricsInput): ComposerRuntimeMetrics | undefined {
  const { busy, startedAt, firstTokenAt, streamedChars, reportedOutputTokens } = input
  if (!busy || startedAt === null) return undefined
  const now = input.now ?? Date.now()
  const reported =
    reportedOutputTokens !== undefined && reportedOutputTokens > 0 ? reportedOutputTokens : undefined
  const estimated = reported === undefined
  const tokens = reported ?? estimateTokensFromChars(streamedChars)

  // 还没收到任何流式输出：只有「仍在等 TTFT」
  if (firstTokenAt === null || firstTokenAt < startedAt) return { estimated }

  const ttftMs = firstTokenAt - startedAt
  const streamMs = now - firstTokenAt
  const tps =
    tokens > 0 && streamMs >= MIN_STREAM_MS ? Math.max(1, Math.round(tokens / (streamMs / 1000))) : undefined
  return tps === undefined ? { ttftMs, estimated } : { ttftMs, tps, estimated }
}
