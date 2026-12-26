import { useMemo, useRef, useState } from 'react'
import type { ChatItem, ModelCallUsage } from '../../shared/types'
import type { UsageSnapshot } from './usageState'
import { T } from './i18n'
import './contextVisual.css'

interface Props {
  items: ChatItem[]
  usage: UsageSnapshot
  model: string
  cached: boolean
  commands: string[]
  busy: boolean
  draft: boolean
  prefill: (command: string) => void
}

interface Point {
  id: string
  label: string
  size?: number
  call?: ModelCallUsage
  before?: number
  compact?: boolean
}

const valid = (n?: number): n is number => n !== undefined && Number.isFinite(n) && n >= 0
const fmt = (n?: number) => valid(n) ? n.toLocaleString() : '—'

// Each model call already includes cache reads/writes. Never graph the sum of a turn.
export function contextPoints(items: ChatItem[]): Point[] {
  const points: Point[] = []
  let seq = 0
  for (const item of items) {
    if (item.kind === 'result') {
      item.metrics?.calls?.forEach((call, i) => {
        points.push({ id: item.id + '-' + i, label: T('请求 #{n}', { n: ++seq }), size: call.inputTokens, call })
      })
    } else if (item.kind === 'compact') {
      points.push({ id: 'c' + item.id, label: T('上下文压缩'), size: item.postTokens, before: item.preTokens, compact: true })
    }
  }
  return points
}

export function composition(call?: ModelCallUsage): number[] | null {
  if (!call) return null
  const { inputTokens: total, cacheReadTokens: read, cacheWriteTokens: write } = call
  if (!valid(total) || !valid(read) || !valid(write) || read + write > total) return null
  return [total - read - write, read, write]
}

export function ContextVisual(props: Props): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  return <>
    <button className="ctx-open" type="button" aria-haspopup="dialog" onClick={() => {
      dialog.current?.showModal()
      setOpen(true)
    }}>
      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
        <path d="M2 13V8 M6 13V3 M10 13V6 M14 13V1" stroke="currentColor" strokeWidth="2"/>
      </svg>{T('上下文趋势')}
    </button>
    <dialog className="ctx-dialog" aria-label={T('上下文趋势')} ref={dialog}
      onClose={() => setOpen(false)} onKeyDown={e => e.stopPropagation()}>
      {open && <ContextPanel {...props} close={() => dialog.current?.close()}/>}
    </dialog>
  </>
}

export function ContextPanel({ items, usage, model, cached, commands, busy, draft, prefill, close }: Props & { close: () => void }): React.JSX.Element {
  const points = useMemo(() => contextPoints(items), [items])
  const [selected, select] = useState<string>()
  const [offset, setOffset] = useState(0)
  const end = Math.max(0, points.length - offset)
  const page = points.slice(Math.max(0, end - 18), end)
  const point = page.find(p => p.id === selected) ?? page.at(-1)
  const limit = usage.contextWindow
  const used = usage.contextTokens
  const ratio = valid(used) && valid(limit) && limit > 0 ? used / limit : null
  const scale = Math.max(1, ...page.map(p => valid(p.size) ? p.size : 0))
  const parts = composition(point?.call)
  const supported = ['compact', 'context'].filter(name => commands.includes(name))
  return <div className="ctx-panel">
    <header><strong>{T('上下文趋势')}</strong>
      <button type="button" aria-label={T('关闭')} onClick={close}>×</button>
    </header>
    <div className="ctx-between"><b>{ratio === null ? '—' : +(ratio * 100).toFixed(1) + '%'}</b>
      <span>{fmt(used)} / {fmt(limit || undefined)} tokens</span>
    </div>
    <div className="ctx-meter">{ratio !== null && <i style={{ width: Math.min(100, ratio * 100) + '%', background: ratio >= .8 ? 'var(--ds-warning)' : undefined }}/>}</div>
    <small>{model} · {limit ? cached ? T('窗口来自本地缓存') : T('窗口来自 SDK') : T('窗口大小未知')} · {T('最近上下文快照')}</small>
    <section>
      <div className="ctx-between">
        <strong>{T('请求与压缩记录')}</strong>
        <span>
          <button type="button" disabled={end <= 18} onClick={() => { setOffset(offset + 18); select(undefined) }}>{T('更早')}</button>
          <button type="button" disabled={!offset} onClick={() => { setOffset(Math.max(0, offset - 18)); select(undefined) }}>{T('更新记录')}</button>
        </span>
      </div>
      {point ? <>
        <div className="ctx-chart" style={{ gridTemplateColumns: 'repeat(' + page.length + ', 1fr)' }}>
          {page.map(p => <button type="button" key={p.id} className={p.compact ? 'ctx-compact' : ''}
            aria-label={p.label + ' · ' + fmt(p.size)} title={p.label + ' · ' + fmt(p.size)}
            onClick={() => select(p.id)} aria-pressed={point.id === p.id}>
            {!valid(p.size) && '–'}<i style={{height: valid(p.size) ? 100 * p.size / scale + '%' : 0}}/>
          </button>)}
        </div>
        <small>{T('每柱为一次请求输入或压缩后快照，按本页峰值缩放。橙色代表压缩，横线代表未知。')}</small>
        <div className="ctx-between"><strong>{point.label}</strong>
          <span>{point.compact && fmt(point.before) + ' → '}{fmt(point.size)} tokens</span></div>
        {parts ? <>
          <div className="ctx-meter">{parts.map((n,i) => <i key={i} style={{flexGrow:n}}/>)}</div>
          <div className="ctx-legend">{[T('未缓存输入'), T('缓存读取'), T('缓存写入')].map((label,i) => <span key={i}>{label} {fmt(parts[i])}</span>)}</div>
        </> : !point.compact && <small>{T('未记录完整缓存构成')}</small>}
      </> : <small>{T('暂无逐次请求或压缩记录')}</small>}
    </section>
    <footer>
      {supported.map(name => <button key={name} type="button" disabled={draft || busy}
        onClick={() => { if (!busy && !draft) { close(); prefill('/' + name) } }}>/{name}</button>)}
      <small>{!supported.length ? T('当前 SDK 未提供可用的上下文命令') : draft ? T('保留现有草稿，请先清空输入和附件') : busy ? T('请等待当前任务结束') : T('仅填入命令，请在输入框确认发送')}</small>
    </footer>
  </div>
}
