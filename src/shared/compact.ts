/**
 * 上下文压缩（compact）相关的纯函数与类型：
 * 同时兼容 jsonl 转录的 camelCase 与 SDK 流事件的 snake_case。
 * 不依赖 DOM / React / Node API。
 */

/** compact_boundary 元信息（同时兼容 jsonl 的 camelCase 与 SDK 事件的 snake_case） */
export interface CompactMeta {
  trigger?: string
  preTokens?: number
  postTokens?: number
  durationMs?: number
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function finiteNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

/** true 表示记录是 system / compact_boundary */
export function isCompactBoundary(record: unknown): boolean {
  if (!isRecord(record)) return false
  return record.type === 'system' && record.subtype === 'compact_boundary'
}

/**
 * 从 compact_boundary 记录里取元信息：兼容带外壳的紧凑记录（{ compactMetadata } / { compact_metadata }）
 * 与已经拍平的记录（{ trigger, preTokens, postTokens, durationMs }）。
 * 读 trigger（非空字符串）、preTokens/pre_tokens、postTokens/post_tokens、durationMs/duration_ms（有限数字）。
 * 四个字段一个都没有 → 返回 null。
 */
export function compactMetaFrom(record: unknown): CompactMeta | null {
  if (!isRecord(record)) return null
  const nested = isRecord(record.compact_metadata)
    ? record.compact_metadata
    : isRecord(record.compactMetadata)
      ? record.compactMetadata
      : null
  const pick = (snake: string, camel: string): unknown => {
    if (nested) {
      const fromNested = nested[snake] ?? nested[camel]
      if (fromNested !== undefined) return fromNested
    }
    return record[snake] ?? record[camel]
  }

  const meta: CompactMeta = {}
  const rawTrigger = pick('trigger', 'trigger')
  if (typeof rawTrigger === 'string') {
    const trigger = rawTrigger.trim()
    if (trigger) meta.trigger = trigger
  }
  const preTokens = finiteNumber(pick('pre_tokens', 'preTokens'))
  if (preTokens !== undefined) meta.preTokens = preTokens
  const postTokens = finiteNumber(pick('post_tokens', 'postTokens'))
  if (postTokens !== undefined) meta.postTokens = postTokens
  const durationMs = finiteNumber(pick('duration_ms', 'durationMs'))
  if (durationMs !== undefined) meta.durationMs = durationMs

  return Object.keys(meta).length ? meta : null
}

/** true 表示这条 user 记录是压缩摘要（顶层 isCompactSummary === true） */
export function isCompactSummaryRecord(record: unknown): boolean {
  if (!isRecord(record)) return false
  return record.type === 'user' && record.isCompactSummary === true
}

/** CLI 本地注记（内容以 <local-command-caveat> 开头，或顶层 isMeta === true）：不是用户消息 */
export function isLocalMetaText(text: string): boolean {
  return typeof text === 'string' && text.trimStart().startsWith('<local-command-caveat>')
}

/** 历史里本地命令的回显：<command-name>/compact</command-name>… → { name: '/compact', args: '' }；不是返回 null */
export function parseLocalCommand(text: string): { name: string; args: string } | null {
  if (typeof text !== 'string') return null
  const nameMatch = /<command-name>([\s\S]*?)<\/command-name>/.exec(text)
  if (!nameMatch) return null
  const name = nameMatch[1].trim()
  if (!name) return null
  const argsMatch = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)
  const args = argsMatch ? argsMatch[1].trim() : ''
  return { name, args }
}

/** ANSI 转义剥掉 + trim */
export function stripAnsi(text: string): string {
  if (typeof text !== 'string') return ''
  return text
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, '')
    .trim()
}

/** <local-command-stdout>…</local-command-stdout> → 去 ANSI、trim 的文本（空串也算没内容→null）；不是返回 null */
export function parseLocalCommandStdout(text: string): string | null {
  if (typeof text !== 'string') return null
  const match = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/.exec(text)
  if (!match) return null
  const out = stripAnsi(match[1])
  return out || null
}

/** <local-command-stderr>…</local-command-stderr> → 去 ANSI、trim 的文本（空串也算没内容→null）；不是返回 null */
export function parseLocalCommandStderr(text: string): string | null {
  if (typeof text !== 'string') return null
  const match = /<local-command-stderr>([\s\S]*?)<\/local-command-stderr>/.exec(text)
  if (!match) return null
  const out = stripAnsi(match[1])
  return out || null
}

/** 是否包含 <local-command-stdout>…</local-command-stdout> 标签（即使内容为空 / 只有 ANSI 空白） */
export function isLocalCommandStdout(text: string): boolean {
  return typeof text === 'string' && /<local-command-stdout>[\s\S]*?<\/local-command-stdout>/.test(text)
}

/** 是否包含 <local-command-stderr>…</local-command-stderr> 标签（即使内容为空 / 只有 ANSI 空白） */
export function isLocalCommandStderr(text: string): boolean {
  return typeof text === 'string' && /<local-command-stderr>[\s\S]*?<\/local-command-stderr>/.test(text)
}

/** 千分位完整数字：387736 → '387,736'；undefined / 非有限 → ''；不依赖 toLocaleString（结果必须稳定） */
export function formatFullTokenCount(n?: number): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return ''
  const neg = n < 0
  const digits = String(Math.trunc(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return neg ? '-' + digits : digits
}

/** 压缩掉的数量 = pre - post（两者都有且 pre > post 才算数），否则 undefined */
export function compactDroppedTokens(meta: { preTokens?: number; postTokens?: number }): number | undefined {
  if (!meta) return undefined
  const pre = finiteNumber(meta.preTokens)
  const post = finiteNumber(meta.postTokens)
  if (pre === undefined || post === undefined) return undefined
  return pre > post ? pre - post : undefined
}

/** 耗时秒（一位小数：8711 → '8.7'）；undefined / <= 0 → '' */
export function compactDurationSeconds(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return ''
  return (ms / 1000).toFixed(1)
}

/** trigger → i18n key：'manual' → '手动'、'auto' → '自动'、其他/空 → ''（大小写不敏感） */
export function compactTriggerKey(trigger?: string): string {
  if (typeof trigger !== 'string') return ''
  const key = trigger.trim().toLowerCase()
  if (key === 'manual') return '手动'
  if (key === 'auto') return '自动'
  return ''
}
