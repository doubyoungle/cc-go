/**
 * 上下文压缩的只读展示（对齐 PI-Desktop #2981 的「降级适配」）：
 * - CompactBoundary：一条分隔行「上下文已压缩 · 手动/自动 · 387,736 → 4,818 tokens · 释放 382,918 tokens · 8.7 秒」
 * - CompactSummaryRow：压缩摘要，默认折叠，只显示「压缩摘要 · N 字」与「展开摘要 / 收起摘要」按钮，展开后渲染 Markdown 正文
 */
import { useState } from 'react'
import type { ChatItem } from '../../shared/types'
import {
  compactDroppedTokens,
  compactDurationSeconds,
  compactTriggerKey,
  formatFullTokenCount
} from '../../shared/compact'
import { T } from './i18n'
import { Markdown } from './Markdown'
import './compact.css'

export interface CompactBoundaryProps {
  item: Extract<ChatItem, { kind: 'compact' }>
}

const isFiniteNumber = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

export function CompactBoundary(props: CompactBoundaryProps): React.JSX.Element {
  const { item } = props
  const triggerKey = compactTriggerKey(item.trigger)
  const pre = item.preTokens
  const post = item.postTokens
  const hasPre = isFiniteNumber(pre)
  const hasPost = isFiniteNumber(post)
  const dropped = compactDroppedTokens(item)
  const secs = compactDurationSeconds(item.durationMs)

  return (
    <div className="row compact" data-compact="boundary">
      <div className="compact-line">
        <span className="compact-rule" aria-hidden="true" />
        <span className="compact-label">
          <span className="compact-title">{T('上下文已压缩')}</span>
          {triggerKey && <span className="compact-tag">{T(triggerKey)}</span>}
          {hasPre && hasPost && (
            <span className="compact-tokens">
              {T('{before} → {after} tokens', {
                before: formatFullTokenCount(pre),
                after: formatFullTokenCount(post)
              })}
            </span>
          )}
          {hasPre && !hasPost && (
            <span className="compact-tokens">
              {T('压缩前 {n} tokens', { n: formatFullTokenCount(pre) })}
            </span>
          )}
          {dropped !== undefined && (
            <span className="compact-dropped">
              {T('释放 {n} tokens', { n: formatFullTokenCount(dropped) })}
            </span>
          )}
          {secs && <span className="compact-duration">{T('{seconds} 秒', { seconds: secs })}</span>}
        </span>
        <span className="compact-rule" aria-hidden="true" />
      </div>
    </div>
  )
}

export interface CompactSummaryProps {
  item: Extract<ChatItem, { kind: 'compactSummary' }>
  /** 测试 / 以后「展开全部」用；默认折叠（false） */
  defaultOpen?: boolean
}

export function CompactSummaryRow(props: CompactSummaryProps): React.JSX.Element {
  const [open, setOpen] = useState(props.defaultOpen === true)

  return (
    <div className="row compact-summary" data-compact="summary">
      <button
        type="button"
        className="compact-summary-toggle"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
      >
        <span className="compact-summary-title">{T('压缩摘要')}</span>
        <span className="compact-summary-meta">
          {T('{n} 字', { n: Array.from(props.item.text).length })}
        </span>
        <span className="compact-summary-action">{open ? T('收起摘要') : T('展开摘要')}</span>
      </button>
      {open && (
        <div className="compact-summary-body">
          <Markdown text={props.item.text} />
        </div>
      )}
    </div>
  )
}
