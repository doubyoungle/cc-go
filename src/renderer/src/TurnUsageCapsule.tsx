import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { TurnMetrics } from '../../shared/types'
import { T } from './i18n'
import {
  calculateCacheRate,
  calculateTokenRate,
  formatCompactTokenCount,
  formatSeconds,
  placeTurnUsagePopover,
  summarizeModelCalls,
  turnUsageBreakdown,
  type UsagePopoverPlacement
} from './turnUsage'
import './usage-details.css'
import { useHover } from './useHover'

/**
 * 回复下方的一行「本轮用量」胶囊 + 点开后的「Token 消耗明细」浮层。
 * 视觉与文案对齐 PI-Desktop（TurnUsageCapsule.tsx / UsageDetails.tsx）。
 */

type Tone = 'input' | 'output' | 'hit' | 'miss' | 'write'

function Metric({
  label,
  children,
  tone,
  sub = false
}: {
  label: string
  children?: React.ReactNode
  tone?: Tone
  sub?: boolean
}): React.JSX.Element {
  return (
    <div className="usage-metric" data-sub={sub}>
      <span>
        {tone && <i data-tone={tone} />}
        {label}
      </span>
      <span>{children}</span>
    </div>
  )
}

/** 秒数文案：< 60s 走「{s} 秒」，≥ 60s 走「{m} 分 {s} 秒」（复用 TurnSummary 已有的词条） */
function seconds(ms: number): string {
  const value = formatSeconds(ms)
  return value.kind === 'minutes'
    ? T('{m} 分 {s} 秒', { m: value.m, s: value.s })
    : T('{s} 秒', { s: value.value })
}

/** 结束原因 → 中文标签（与 PI-Desktop 的 reason 词条一致） */
function stopReasonLabel(reason: string): string {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
      return T('正常结束')
    case 'tool_use':
      return T('调用工具')
    case 'max_tokens':
      return T('达到长度限制')
    default:
      return reason
  }
}

function ModelCallDetails({ metrics }: { metrics: TurnMetrics }): React.JSX.Element | null {
  const calls = useMemo(() => summarizeModelCalls(metrics.calls), [metrics.calls])
  // 二级明细：悬停 130ms 展开、离开 140ms 宽限收起；点击 / Enter 钉住（对齐 PI-Desktop PR #2949）
  const [hover, dispatch] = useHover(2)
  const expanded = hover.open
  const id = useId()
  if (!calls) return null
  const { latency, reasons, fastest, slowest, average, durationMs, count } = calls
  // 历史会话没有逐次计时：那种情况下整份记录都是「无耗时」，不必强调「已计时」
  const partialTiming = durationMs !== undefined && !calls.complete
  return (
    <>
      <button
        type="button"
        className="usage-call-toggle"
        aria-expanded={expanded}
        aria-controls={id}
        onPointerEnter={(e) => { if (e.pointerType !== 'touch') dispatch('pointer-enter') }}
        onPointerLeave={(e) => { if (e.pointerType !== 'touch') dispatch('pointer-leave') }}
        onFocus={() => dispatch('focus')}
        onBlur={() => dispatch('blur')}
        onClick={() => dispatch('activate')}
      >
        <span>{T(partialTiming ? '已计时的模型调用' : '模型调用明细')}</span>
        <span>
          {T('{n} 次', { n: count })}
          {!expanded && durationMs !== undefined && ` · ${seconds(durationMs)}`}
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M6 3.5 10.5 8 6 12.5" />
          </svg>
        </span>
      </button>
      <div
        id={id}
        className="usage-call-body"
        aria-hidden={!expanded}
        onPointerEnter={(e) => { if (e.pointerType !== 'touch') dispatch('pointer-enter') }}
        onPointerLeave={(e) => { if (e.pointerType !== 'touch') dispatch('pointer-leave') }}
      >
        <div>
          {durationMs !== undefined && <Metric label={T('总耗时')}>{seconds(durationMs)}</Metric>}
          {average !== undefined && (
            <Metric label={T('平均输出速率（含等待）')}>
              {T('{count} tokens/s', { count: formatCompactTokenCount(average) })}
            </Metric>
          )}
          {fastest !== undefined && slowest !== undefined && (
            <>
              <Metric sub label={T('最快')}>
                {T('{count} tokens/s', { count: formatCompactTokenCount(fastest) })}
              </Metric>
              <Metric sub label={T('最慢')}>
                {T('{count} tokens/s', { count: formatCompactTokenCount(slowest) })}
              </Metric>
            </>
          )}
          {latency && (
            <Metric label={T('首字延迟（平均）')}>
              {latency.count < count && `${T('{n} 次', { n: latency.count })} · `}
              {seconds(latency.average)}
            </Metric>
          )}
          {latency && latency.count > 1 && (
            <Metric sub label={T('延迟范围')}>
              {seconds(latency.earliest)} – {seconds(latency.latest)}
            </Metric>
          )}
          {reasons.length > 0 && <Metric label={T('结束原因')} />}
          {reasons.map(([reason, amount]) => (
            <Metric sub key={reason} label={stopReasonLabel(reason)}>
              {T('{n} 次', { n: amount })}
            </Metric>
          ))}
        </div>
      </div>
    </>
  )
}

function UsageDetails({ metrics }: { metrics: TurnMetrics }): React.JSX.Element {
  const breakdown = useMemo(() => turnUsageBreakdown(metrics), [metrics])
  const { inputTokens, promptTokens, outputTokens, cacheReadTokens, cacheWriteTokens, totalTokens } = breakdown
  const cacheRate = calculateCacheRate(breakdown)
  const n = (value: number): string => value.toLocaleString()
  const percent = (value: number): string => (promptTokens > 0 ? `${((value / promptTokens) * 100).toFixed(1)}%` : '0%')
  const cache = [
    { tone: 'hit' as const, label: T('命中'), tokens: cacheReadTokens },
    { tone: 'write' as const, label: T('写入'), tokens: cacheWriteTokens },
    { tone: 'miss' as const, label: T('未命中'), tokens: inputTokens }
  ]
  return (
    <section className="usage-details">
      <div className="usage-details-heading">
        <span>{T('Token 消耗明细')}</span>
        <span>
          <small>{T('合计')}</small>
          <strong>{n(totalTokens)}</strong>
        </span>
      </div>
      <div className="usage-group">
        <Metric tone="input" label={T('输入')}>
          {n(promptTokens)}
        </Metric>
        {metrics.cacheReadTokens !== undefined && (
          <>
            <Metric sub tone="hit" label={T('缓存命中')}>
              {n(cacheReadTokens)}
            </Metric>
            <Metric sub tone="miss" label={T('缓存未命中')}>
              {n(inputTokens)}
            </Metric>
          </>
        )}
        {metrics.cacheWriteTokens !== undefined && (
          <Metric sub tone="write" label={T('缓存写入')}>
            {n(cacheWriteTokens)}
          </Metric>
        )}
      </div>
      <div className="usage-group">
        <Metric tone="output" label={T('输出')}>
          {n(outputTokens)}
        </Metric>
      </div>
      {cacheRate !== undefined && (
        <div className="usage-group">
          <div className="usage-metric usage-cache-rate">
            <span>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8l1-5.5Z" />
              </svg>
              {T('缓存命中率')}
            </span>
            <strong>{cacheRate.toFixed(1)}%</strong>
          </div>
          <div className="usage-cache-bar" aria-hidden="true">
            {cache.map(({ tone, tokens }) =>
              tokens > 0 ? <span key={tone} data-tone={tone} style={{ flexGrow: tokens }} /> : null
            )}
          </div>
          <div className="usage-cache-legend">
            {cache.map(({ tone, tokens, label }) => (
              <span key={tone}>
                <i data-tone={tone} />
                {label} {percent(tokens)}
              </span>
            ))}
          </div>
        </div>
      )}
      {metrics.costUsd !== undefined && (
        <div className="usage-group turn-usage-cost">
          <Metric label={T('费用')}>
            <strong>${metrics.costUsd.toFixed(4)}</strong>
          </Metric>
          <p className="turn-usage-cost-help">{T('SDK 报告的本轮费用。')}</p>
        </div>
      )}
      <ModelCallDetails metrics={metrics} />
    </section>
  )
}

export function TurnUsageCapsule({ metrics }: { metrics?: TurnMetrics }): React.JSX.Element | null {
  // 悬停展开：进入 100ms、离开 140ms 宽限；点击 / Enter / 空格钉住（对齐 PI-Desktop PR #2949）
  const [hover, dispatch] = useHover(1)
  const open = hover.open
  const [placement, setPlacement] = useState<UsagePopoverPlacement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  /** Escape 关闭后要把焦点还给胶囊，但别让这次 focus 又把面板打开 */
  const focusGuard = useRef(false)
  const panelId = useId()
  const breakdown = useMemo(() => turnUsageBreakdown(metrics), [metrics])
  const total = breakdown.totalTokens
  const speed = metrics ? calculateTokenRate(breakdown.outputTokens, metrics.durationMs) : undefined
  const segments = [
    { key: 'cache', tokens: breakdown.cacheReadTokens },
    { key: 'input', tokens: breakdown.inputTokens },
    { key: 'output', tokens: breakdown.outputTokens },
    { key: 'write', tokens: breakdown.cacheWriteTokens }
  ].filter((segment) => segment.tokens > 0)

  const place = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    // 横向夹在对话面板（.chat）里，纵向优先放上方并按可用高度限高（同 PI-Desktop）
    const pane = trigger.closest('.chat')?.getBoundingClientRect() ?? null
    const next = placeTurnUsagePopover(trigger.getBoundingClientRect(), pane, {
      width: window.innerWidth,
      height: window.innerHeight
    })
    if (!next) {
      setPlacement(null)
      dispatch('escape')
      return
    }
    setPlacement(next)
  }, [dispatch])

  useLayoutEffect(() => {
    if (!open) return
    place()
    const onChange = (): void => place()
    window.addEventListener('resize', onChange)
    window.addEventListener('scroll', onChange, true)
    return () => {
      window.removeEventListener('resize', onChange)
      window.removeEventListener('scroll', onChange, true)
    }
  }, [open, place])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return
      dispatch('escape')
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      focusGuard.current = true
      dispatch('escape')
      triggerRef.current?.focus()
      focusGuard.current = false
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, dispatch])

  // 本轮没有任何 token 计数：不占位置（历史消息或本地命令回合）
  if (!metrics || total <= 0) return null

  const compactTotal = formatCompactTokenCount(total)
  const speedText = speed === undefined ? '—' : T('{count} tokens/s', { count: formatCompactTokenCount(speed) })
  const popover =
    open && placement
      ? createPortal(
          <div
            ref={popoverRef}
            id={panelId}
            className="turn-usage-popover"
            role="dialog"
            aria-label={T('本轮合计')}
            data-below={placement.top !== undefined}
            data-pinned={hover.pinned}
            onPointerEnter={(e) => { if (e.pointerType !== 'touch') dispatch('pointer-enter') }}
            onPointerLeave={(e) => { if (e.pointerType !== 'touch') dispatch('pointer-leave') }}
            onBlur={(e) => {
              const next = e.relatedTarget as Node | null
              if (popoverRef.current?.contains(next) || triggerRef.current?.contains(next)) return
              dispatch('blur')
            }}
            style={{
              left: placement.left,
              top: placement.top,
              bottom: placement.bottom,
              maxWidth: placement.maxWidth,
              maxHeight: placement.maxHeight
            }}
          >
            <UsageDetails metrics={metrics} />
          </div>,
          document.body
        )
      : null

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="turn-usage-capsule"
        data-open={open}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={T('本轮：平均 {speed}，共 {count} tokens，查看明细', { speed: speedText, count: compactTotal })}
        title={T('Token 消耗明细')}
        onPointerEnter={(e) => { if (e.pointerType !== 'touch') dispatch('pointer-enter') }}
        onPointerLeave={(e) => { if (e.pointerType !== 'touch') dispatch('pointer-leave') }}
        onFocus={() => { if (focusGuard.current) return; dispatch('focus') }}
        onBlur={(e) => {
          const next = e.relatedTarget as Node | null
          if (popoverRef.current?.contains(next)) return
          dispatch('blur')
        }}
        onClick={() => dispatch('activate')}
      >
        <span className="turn-usage-bar" aria-hidden="true">
          {segments.map((segment) => (
            <span key={segment.key} className={`turn-usage-seg ${segment.key}`} style={{ flexGrow: segment.tokens }} />
          ))}
        </span>
        <span className="turn-usage-speed">{speedText}</span>
        <span className="turn-usage-separator" aria-hidden="true">
          ·
        </span>
        <span className="turn-usage-total">{compactTotal}</span>
        {metrics.costUsd !== undefined && (
          <>
            <span className="turn-usage-separator" aria-hidden="true">
              ·
            </span>
            <span className="turn-usage-cost-value">${metrics.costUsd.toFixed(4)}</span>
          </>
        )}
        <svg className="turn-usage-chevron" width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M3.5 6 8 10.5 12.5 6" />
        </svg>
      </button>
      {popover}
    </>
  )
}