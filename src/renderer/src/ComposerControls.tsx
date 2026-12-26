/**
 * M5.7：输入框控件（对齐 PI-Desktop 的 composer）
 *  - ModelThinkingChip：一个芯片同时显示「模型 + 推理等级」，点击弹出「筛选 + 模型列表 + 思考强度滑块」面板
 *  - PermissionChip：权限模式芯片 + 菜单
 *  - ContextStatusLine：输入框下方状态行（上下文窗口环 + 百分比 + tokens、生成速度 tokens/s），点击展开用量详情
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { EffortLevelName, ModelOption, PermissionModeName, SessionUsageScopes } from '../../shared/types'
import { T } from './i18n'
import { streamingTps, type StreamSegment } from './composerMetrics'
import type { UsageSnapshot } from './usageState'
import { scopeFromUsage } from './turnUsage'
import './composer.css'

export const EFFORT_LABEL: Record<EffortLevelName, string> = {
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最高'
}

export const EFFORT_DESC: Record<EffortLevelName, string> = {
  low: '最快，思考最少',
  medium: '平衡',
  high: '默认，较深思考',
  xhigh: '深度思考',
  max: '最深度思考'
}

const SOURCE_LABEL: Record<ModelOption['source'], string> = {
  modelPicker: 'settings.json 的 modelPicker',
  env: 'settings.json 的 env',
  current: '当前默认'
}
const SOURCE_ORDER: Array<ModelOption['source']> = ['current', 'modelPicker', 'env']

const PERM_LABEL: Record<PermissionModeName, string> = {
  default: '默认（逐次询问）',
  acceptEdits: '自动接受编辑',
  plan: '计划模式',
  auto: '自动（分类器判定）',
  dontAsk: '不询问（拒绝未授权）',
  bypassPermissions: '跳过全部权限'
}
const PERM_SHORT: Record<PermissionModeName, string> = {
  default: '默认',
  acceptEdits: '自动接受编辑',
  plan: '计划模式',
  auto: '自动',
  dontAsk: '不询问',
  bypassPermissions: '跳过权限'
}
const PERM_ORDER: PermissionModeName[] = ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions']

export function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  if (n < 1000) return String(Math.round(n))
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`
  return `${(n / 1_000_000).toFixed(2)}M`
}

/** 通用：点外部 / Esc 关闭 */
function useDismiss(open: boolean, close: () => void, ref: React.RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      const el = e.target as HTMLElement | null
      if (el && ref.current && ref.current.contains(el)) return
      if (el && el.closest('.cm-popover')) return
      close()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        close()
      }
    }
    const onResize = (): void => close()
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', onResize)
    }
  }, [open, close, ref])
}

function popoverStyle(rect: DOMRect, width: number, maxHeight: number): React.CSSProperties {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const left = Math.max(8, Math.min(rect.right - width, vw - width - 8))
  const bottom = Math.min(vh - rect.top + 8, Math.max(8, vh - maxHeight - 8))
  return { position: 'fixed', left, bottom, width, maxHeight }
}

/* ------------------------------ 模型 + 推理等级 ------------------------------ */

export interface ModelThinkingChipProps {
  model: string
  effort: EffortLevelName
  effortOptions: EffortLevelName[]
  models: ModelOption[]
  onModel: (model: string) => void
  onEffort: (effort: EffortLevelName) => void
  disabled?: boolean
}

export function ModelThinkingChip(props: ModelThinkingChipProps): React.JSX.Element {
  const { model, effort, effortOptions, models, onModel, onEffort, disabled } = props
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [style, setStyle] = useState<React.CSSProperties>({})
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)

  const close = useMemo(() => () => setOpen(false), [])
  useDismiss(open, close, wrapRef)

  useEffect(() => {
    if (!open) return
    const id = window.setTimeout(() => searchRef.current?.focus(), 30)
    return () => window.clearTimeout(id)
  }, [open])

  const current = models.find((m) => m.model === model)
  const modelLabel = current?.label || model || T('（未设置模型）')

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = models.filter((m) => {
      if (!q) return true
      return `${m.label ?? ''} ${m.model} ${m.description ?? ''}`.toLowerCase().includes(q)
    })
    const by = new Map<ModelOption['source'], ModelOption[]>()
    for (const m of filtered) {
      const arr = by.get(m.source) ?? []
      arr.push(m)
      by.set(m.source, arr)
    }
    return SOURCE_ORDER.filter((s) => (by.get(s) ?? []).length > 0).map((s) => ({
      source: s,
      label: SOURCE_LABEL[s],
      models: by.get(s) ?? []
    }))
  }, [models, query])

  const toggle = (): void => {
    if (open) {
      setOpen(false)
      return
    }
    const rect = btnRef.current?.getBoundingClientRect()
    if (rect) setStyle(popoverStyle(rect, 320, 420))
    setQuery('')
    setOpen(true)
  }

  return (
    <div className="composer-model-thinking" ref={wrapRef}>
      <button
        ref={btnRef}
        type="button"
        className={`composer-chip composer-model-thinking-chip ${open ? 'active' : ''}`}
        title={T('{model} · 推理等级：{level}（{desc}）', {
          model: modelLabel,
          level: T(EFFORT_LABEL[effort]),
          desc: T(EFFORT_DESC[effort])
        })}
        aria-label={T('模型：{model}。推理等级：{level}', {
          model: modelLabel,
          level: T(EFFORT_LABEL[effort])
        })}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={toggle}
      >
        <span className="composer-model-thinking-model">{modelLabel}</span>
        <span className="composer-model-thinking-level" title={T('推理等级：{desc}', { desc: T(EFFORT_DESC[effort]) })}>
          {T(EFFORT_LABEL[effort])}
        </span>
        <svg className="composer-model-thinking-chevron" width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M3 7.5 6 4.5l3 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <div
          className="cm-popover composer-model-menu composer-model-thinking-menu"
          role="menu"
          aria-label={T('模型与推理等级')}
          style={style}
        >
          <div className="composer-menu-root">
            <div className="composer-model-search">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="7" cy="7" r="4.2" stroke="currentColor" strokeWidth="1.3" />
                <path d="m10.4 10.4 3 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
              </svg>
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={T('筛选模型')}
                aria-label={T('筛选模型')}
              />
              {query && (
                <button
                  type="button"
                  className="composer-model-search-clear"
                  onClick={() => setQuery('')}
                  aria-label={T('清空筛选')}
                >
                  ×
                </button>
              )}
            </div>

            <div className="composer-model-body">
              <div className="composer-model-list">
                {groups.map((g) => (
                  <div key={g.source} className="composer-model-group" role="group" aria-label={T(g.label)}>
                    <div className="composer-model-group-label">{T(g.label)}</div>
                    {g.models.map((m, i) => {
                      const active = m.model === model
                      return (
                        <button
                          key={`${g.source}:${m.model}:${i}`}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          className={`composer-model-option ${active ? 'active' : ''}`}
                          title={m.description || m.model}
                          onClick={() => {
                            onModel(m.model)
                            // 选完模型不关面板：方便继续调思考强度；点外部 / Esc 才关闭
                            searchRef.current?.focus()
                          }}
                        >
                          <span className="composer-model-check-slot" aria-hidden="true">
                            {active ? '✓' : ''}
                          </span>
                          <span className="composer-model-option-main">
                            <span className="composer-model-label">{m.label || m.model}</span>
                            {m.label && <span className="composer-model-option-provider">{m.model}</span>}
                          </span>
                          <span className="composer-model-option-meta">
                            {typeof m.contextWindow === 'number' && (
                              <span className="composer-model-option-ctx">{fmtTokens(m.contextWindow)}</span>
                            )}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                ))}
                {groups.length === 0 && <div className="composer-model-empty">{T('没有匹配的模型')}</div>}
              </div>
            </div>

            <div className="composer-model-reasoning">
              <span className="composer-model-reasoning-label">{T('思考强度')}</span>
              <ThinkingSlider levels={effortOptions} level={effort} label={T('思考强度')} commit={onEffort} />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** 思考强度滑块（PI-Desktop：按档位分格的轨道 + 滑块 + 刻度文字） */
function ThinkingSlider(props: {
  levels: EffortLevelName[]
  level: EffortLevelName
  label: string
  commit: (level: EffortLevelName) => void
}): React.JSX.Element {
  const { levels, level, label, commit } = props
  const idx = Math.max(0, levels.indexOf(level))
  const n = Math.max(1, levels.length)
  return (
    <div
      className="composer-thinking-slider"
      style={
        {
          '--stop-count': String(n),
          '--composer-thinking-progress': `${(idx / n) * 100}%`
        } as React.CSSProperties
      }
    >
      <div className="composer-thinking-rail">
        <span className="composer-thinking-thumb" aria-hidden="true" />
        <div className="composer-thinking-ticks" aria-hidden="true">
          {levels.map((l, i) => (
            <span key={l} className={`composer-thinking-tick ${i === idx ? 'active' : ''}`}>
              {T(EFFORT_LABEL[l])}
            </span>
          ))}
        </div>
        <input
          type="range"
          className="composer-thinking-range"
          min={0}
          max={n - 1}
          step={1}
          value={idx}
          aria-label={label}
          aria-valuetext={T(EFFORT_LABEL[levels[idx] ?? level])}
          title={T(EFFORT_DESC[level])}
          onChange={(e) => {
            const next = levels[Number(e.target.value)]
            if (next && next !== level) commit(next)
          }}
        />
      </div>
    </div>
  )
}

/* ------------------------------ 权限模式芯片 ------------------------------ */

export function PermissionChip(props: {
  mode: PermissionModeName
  onChange: (mode: PermissionModeName) => void
  disabled?: boolean
}): React.JSX.Element {
  const { mode, onChange, disabled } = props
  const [open, setOpen] = useState(false)
  const [style, setStyle] = useState<React.CSSProperties>({})
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const close = useMemo(() => () => setOpen(false), [])
  useDismiss(open, close, wrapRef)

  const toggle = (): void => {
    if (open) {
      setOpen(false)
      return
    }
    const rect = btnRef.current?.getBoundingClientRect()
    if (rect) setStyle(popoverStyle(rect, 220, 320))
    setOpen(true)
  }

  return (
    <div className="composer-permission" ref={wrapRef}>
      <button
        ref={btnRef}
        type="button"
        className={`composer-chip composer-permission-chip perm-${mode} ${open ? 'active' : ''}`}
        title={T('权限模式：{mode}', { mode: T(PERM_LABEL[mode]) })}
        aria-label={T('权限模式：{mode}', { mode: T(PERM_LABEL[mode]) })}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={toggle}
      >
        <span className="composer-perm-dot" aria-hidden="true" />
        <span className="composer-permission-label">{T(PERM_SHORT[mode])}</span>
      </button>
      {open && (
        <div className="cm-popover composer-permission-menu" role="menu" aria-label={T('权限模式')} style={style}>
          {PERM_ORDER.map((m) => {
            const active = m === mode
            return (
              <button
                key={m}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={`composer-permission-option perm-${m} ${active ? 'active' : ''}`}
                onClick={() => {
                  onChange(m)
                  setOpen(false)
                }}
              >
                <span className="composer-perm-dot" aria-hidden="true" />
                <span className="composer-permission-option-label">{T(PERM_LABEL[m])}</span>
                <span className="composer-model-check-slot" aria-hidden="true">
                  {active ? '✓' : ''}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* ------------------------------ 状态行（上下文窗口 / 生成速度） ------------------------------ */

export type { UsageSnapshot }


/** 状态行浮层的统计范围（对齐 PI-Desktop PR #2949 的三档） */
type UsageScopeKey = 'lastRequest' | 'lastTurn' | 'session'
const SCOPE_TABS: Array<{ key: UsageScopeKey; label: string }> = [
  { key: 'lastRequest', label: '最近请求' },
  { key: 'lastTurn', label: '本轮' },
  { key: 'session', label: '全会话' }
]

export interface ContextStatusLineProps {
  visual?: React.ReactNode
  usage: UsageSnapshot
  busy: boolean
  /** 当前 / 上一次模型响应的流式片段：实时生成速度按片段算，不按整轮墙钟 */
  streamSegment?: StreamSegment | null
  /** system:status 阶段提示（如「压缩上下文…」），null 表示无 */
  phase?: string | null
  /** system:thinking_tokens 估算的思考 token 数（0 表示未在思考） */
  thinkingTokens?: number
  /** 会话级三档统计（最近请求 / 本轮 / 全会话，从转录推导）：展开浮层时按需读取 */
  scopes?: SessionUsageScopes
  /** 展开浮层时的回调：让上层去读一次最新的三档统计 */
  onRequestScopes?: () => void
}

export function ContextStatusLine(props: ContextStatusLineProps): React.JSX.Element | null {
  const { usage, busy, streamSegment, phase, thinkingTokens, scopes, onRequestScopes } = props
  const [scope, setScope] = useState<UsageScopeKey>('lastTurn')
  const [open, setOpen] = useState(false)
  const [, setTick] = useState(0)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const [style, setStyle] = useState<React.CSSProperties>({})
  const close = useMemo(() => () => setOpen(false), [])
  useDismiss(open, close, wrapRef)

  // 展开浮层时读一次最新的三档统计（要读整条转录，只在这里按需调用）
  useEffect(() => {
    if (open) onRequestScopes?.()
  }, [open, onRequestScopes])
  // 「本轮」优先用转录推导那一档（历史会话也有）；没有就退回实时用量快照
  const liveScope = useMemo(() => scopeFromUsage(usage), [usage])
  const activeScope = scope === 'lastTurn' ? (scopes?.lastTurn ?? liveScope) : scopes?.[scope]

  // 流式期间每 500ms 重算一次估算速度
  useEffect(() => {
    if (!busy) return
    const id = window.setInterval(() => setTick((t) => t + 1), 500)
    return () => window.clearInterval(id)
  }, [busy])

  const ctxTokens = usage.contextTokens
  const ctxWindow = usage.contextWindow
  const ratio = ctxTokens && ctxWindow ? Math.min(1, ctxTokens / ctxWindow) : 0
  const percent = Math.round(ratio * 100)
  const level = percent >= 90 ? 'high' : percent >= 70 ? 'warn' : 'ok'
  // 窗口未知时不显示「0%」这种假比例
  const percentText = ctxTokens === undefined || !ctxWindow ? '—' : `${percent}%`

  // 运行中的实时速度：当前（或刚结束的）模型响应片段 = 本段字符估算 token ÷ 本段流式时长。
  // 不能按整轮墙钟算：整轮里夹着工具执行 / 等授权的时间，长任务会被算成 1 tokens/s。
  // 流式模式下 assistant 消息的 output_tokens 为 0（非最终值），所以这个数字始终是估算值。
  const liveRate = busy ? (streamingTps(streamSegment) ?? 0) : 0
  const rate = busy ? liveRate : (usage.throughput ?? 0)
  const rateEstimated = busy && liveRate > 0

  const ctxText =
    ctxTokens !== undefined
      ? ctxWindow
        ? T('上下文 {percent}% · {used} / {total} tokens', {
            percent,
            used: fmtTokens(ctxTokens),
            total: fmtTokens(ctxWindow)
          })
        : T('上下文 {used} tokens', { used: fmtTokens(ctxTokens) })
      : T('上下文 —')
  const rateText =
    rate > 0
      ? T('生成速度 {approx}{rate} tokens/s', { approx: rateEstimated ? '≈ ' : '', rate })
      : busy
        ? T('生成中…')
        : T('生成速度 —')

  if (!props.visual && !busy && ctxTokens === undefined && !rate && !usage.costUsd) return null

  const R = 9
  const C = 2 * Math.PI * R

  const toggle = (): void => {
    if (open) {
      setOpen(false)
      return
    }
    const rect = btnRef.current?.getBoundingClientRect()
    if (rect) setStyle(popoverStyle(rect, 320, 420))
    setOpen(true)
  }

  return (
    <div className="composer-statusline" role="status" aria-live="polite" ref={wrapRef}>
      {ctxTokens !== undefined && <div className="context-inspector" data-level={level}>
        <button
          ref={btnRef}
          type="button"
          className="context-inspector-trigger"
          aria-label={
            ctxWindow
              ? T('上下文已用 {percent}%，共 {total} tokens', { percent, total: fmtTokens(ctxWindow) })
              : T('上下文 {used} tokens', { used: fmtTokens(ctxTokens) })
          }
          aria-haspopup="dialog"
          aria-expanded={open}
          title={T('{text}（点击查看用量详情）', { text: ctxText })}
          onClick={toggle}
        >
          <svg className="context-inspector-ring" viewBox="0 0 24 24" aria-hidden="true">
            <circle className="context-inspector-ring-track" cx="12" cy="12" r={R} />
            <circle
              className="context-inspector-ring-progress"
              cx="12"
              cy="12"
              r={R}
              strokeDasharray={String(C)}
              strokeDashoffset={String(C * (1 - ratio))}
            />
          </svg>
          <span className="context-inspector-ring-value">{percentText}</span>
        </button>
      </div>}
      {ctxTokens !== undefined && <span className="statusline-text">{ctxText}</span>}
      {props.visual}
      {(rate > 0 || (busy && !phase && !thinkingTokens)) && <span className={`statusline-text statusline-rate ${rateEstimated ? 'estimated' : ''}`}>{rateText}</span>}
      {busy && phase && (
        <span className="statusline-text statusline-phase">{phase}</span>
      )}
      {busy && !phase && (thinkingTokens ?? 0) > 0 && (
        <span className="statusline-text statusline-thinking">{T('思考中 ≈ {tokens} tokens', { tokens: fmtTokens(thinkingTokens ?? 0) })}</span>
      )}
      {usage.costUsd !== undefined && usage.costUsd > 0 && (
        <span className="statusline-text">{T('本轮 {cost}', { cost: `$${usage.costUsd.toFixed(4)}` })}</span>
      )}

      {open && (
        <div className="cm-popover context-inspector-popover is-open" role="dialog" aria-label={T('上下文与用量')} style={style}>
          <div className="context-inspector-heading">
            <span className="context-inspector-window">{T('上下文窗口')}</span>
            <span className="context-inspector-heading-percent">{percentText}</span>
          </div>
          <div className="context-inspector-heading-value">
            {ctxTokens !== undefined && ctxWindow
              ? `${fmtTokens(ctxTokens)} / ${fmtTokens(ctxWindow)} tokens`
              : ctxTokens !== undefined
                ? `${fmtTokens(ctxTokens)} tokens`
                : T('还没有用量数据')}
          </div>
          <div className="usage-scope-tabs" role="tablist" aria-label={T('统计范围')}>
            {SCOPE_TABS.map((tab) => {
              const selected = scope === tab.key
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className="usage-scope-tab"
                  data-active={selected}
                  onClick={() => setScope(tab.key)}
                >
                  {T(tab.label)}
                </button>
              )
            })}
          </div>
          {activeScope ? (
            <div className="context-inspector-kpis">
              <div>
                <span>{T('输入（含缓存）')}</span>
                <strong>{fmtTokens(activeScope.promptTokens)}</strong>
              </div>
              <div>
                <span>{T('未命中')}</span>
                <strong>{fmtTokens(activeScope.inputTokens)}</strong>
              </div>
              <div>
                <span>{T('缓存读取')}</span>
                <strong>{fmtTokens(activeScope.cacheReadTokens)}</strong>
              </div>
              <div>
                <span>{T('缓存写入')}</span>
                <strong>{fmtTokens(activeScope.cacheWriteTokens)}</strong>
              </div>
              <div>
                <span>{T('输出')}</span>
                <strong>{fmtTokens(activeScope.outputTokens)}</strong>
              </div>
              <div>
                <span>{T('合计')}</span>
                <strong>{fmtTokens(activeScope.totalTokens)}</strong>
              </div>
              <div>
                <span>{T('请求次数')}</span>
                <strong>{activeScope.requests > 0 ? activeScope.requests : '—'}</strong>
              </div>
              {activeScope.contextTokens !== undefined && (
                <div>
                  <span>{T('上下文占用')}</span>
                  <strong>{fmtTokens(activeScope.contextTokens)}</strong>
                </div>
              )}
              {activeScope.durationMs !== undefined && (
                <div>
                  <span>{T('耗时')}</span>
                  <strong>{`${(activeScope.durationMs / 1000).toFixed(1)} s`}</strong>
                </div>
              )}
              {activeScope.throughput !== undefined && (
                <div>
                  <span>{T('生成速度')}</span>
                  <strong>{`${activeScope.throughput} tokens/s`}</strong>
                </div>
              )}
              {scope === 'lastTurn' && usage.costUsd !== undefined && (
                <div>
                  <span>{T('费用')}</span>
                  <strong>{`$${usage.costUsd.toFixed(4)}`}</strong>
                </div>
              )}
            </div>
          ) : (
            <p className="usage-scope-empty">{T('该范围还没有用量数据')}</p>
          )}
        </div>
      )}
    </div>
  )
}
