/**
 * 思考过程「尾部实时摘录」的纯函数（对齐 PI-Desktop PR #2773 的 use-thinking-excerpt）。
 *
 * 语义：
 *  - 流式期间的摘录按 24 字符块落地：攒不满一块就不动，避免每个 delta 都抖一次；
 *  - 提交节流：最快每 100ms 落地一次，100ms 内的多个块合并成一次提交；
 *  - 每次提交只上浮一次（渲染层拿已提交长度当 key，换 key 才重播动画）；
 *  - 思考结束后补上最后一个不完整块，之后保持静止。
 */

/** 摘录落地的块大小（字符） */
export const THINKING_EXCERPT_BLOCK = 24
/** 提交节流间隔（ms） */
export const THINKING_EXCERPT_INTERVAL_MS = 100
/** 尾部摘录窗口（显示已提交前缀的最后这么多字符） */
export const THINKING_EXCERPT_WINDOW = 48

export interface ThinkingExcerptCommit {
  /** 已提交（可见）到的字符数；0 表示还没有可显示的摘录 */
  length: number
  /** 提交时间（ms）：下一次提交按它做节流 */
  at: number
}

/** 按块向下对齐的「可提交字符数」：不足一块返回 0 */
export function alignedExcerptLength(totalLength: number): number {
  if (!Number.isFinite(totalLength) || totalLength < THINKING_EXCERPT_BLOCK) return 0
  return Math.floor(totalLength / THINKING_EXCERPT_BLOCK) * THINKING_EXCERPT_BLOCK
}

/**
 * 尾部摘录：取「已提交前缀」的最后 THINKING_EXCERPT_WINDOW 个字符。
 * committedLength 省略时按整段文本算（已结束的思考用它取最终尾巴）。
 */
export function thinkingExcerpt(text: string, committedLength?: number): string {
  if (!text) return ''
  const end = Math.min(text.length, committedLength ?? text.length)
  if (end <= 0) return ''
  return text.slice(Math.max(0, end - THINKING_EXCERPT_WINDOW), end)
}

/**
 * 下一次该提交的摘录。返回 null 表示「这一刻不提交」：还在攒块，或被 100ms 节流挡住。
 * @param previous 上一次提交（null＝还没提交过）
 * @param totalLength 目前已流式到达的思考字符数
 * @param now 当前时间（ms，测试注入）
 * @param settled 思考是否已结束（结束后补最后一个不完整块，且立即落地）
 */
export function nextThinkingExcerpt(
  previous: ThinkingExcerptCommit | null,
  totalLength: number,
  now: number,
  settled: boolean
): ThinkingExcerptCommit | null {
  if (!Number.isFinite(totalLength) || totalLength <= 0) return null
  const committed = previous?.length ?? 0
  if (totalLength <= committed) return null
  // 思考结束：补上最后一个不完整块，立即落地；之后 totalLength 不再增长 → 静止
  if (settled) return { length: totalLength, at: now }
  const target = alignedExcerptLength(totalLength)
  if (target <= committed) return null
  const lastAt = previous?.at
  if (lastAt !== undefined && now - lastAt < THINKING_EXCERPT_INTERVAL_MS) return null
  return { length: target, at: now }
}

/**
 * 被节流挡住时还要等多久（ms）才该再试一次；不需要定时器时返回 undefined。
 * 渲染层用它在节流窗口末尾补一次提交，否则流式停顿时摘录会永远停在旧值。
 */
export function thinkingExcerptDelay(
  previous: ThinkingExcerptCommit | null,
  totalLength: number,
  now: number,
  settled: boolean
): number | undefined {
  if (!Number.isFinite(totalLength) || totalLength <= 0) return undefined
  const committed = previous?.length ?? 0
  if (totalLength <= committed) return undefined
  if (settled) return 0
  const target = alignedExcerptLength(totalLength)
  if (target <= committed) return undefined
  const lastAt = previous?.at
  if (lastAt === undefined) return 0
  const wait = THINKING_EXCERPT_INTERVAL_MS - (now - lastAt)
  return wait > 0 ? wait : 0
}
