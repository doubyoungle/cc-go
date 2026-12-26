import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChatItem } from '../../shared/types'
import { T } from './i18n'
import { buildMinimapTurns } from './minimapModel'
import './questionRail.css'

const lockKey = 'cc-go.minimap.locked'
function readLock(): boolean {
  try { return localStorage.getItem(lockKey) === '1' } catch { return false }
}

export function minimapGap(count: number, height: number): number {
  return count < 2 ? 0 : Math.max(0, Math.min(50, (height - 60) / (count - 1)))
}

export function QuestionRail({ items }: { items: ChatItem[] }): React.JSX.Element | null {
  const turns = useMemo(() => buildMinimapTurns(items), [items])
  const rail = useRef<HTMLElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const [height, resize] = useState(600)
  const [current, setCurrent] = useState(0)
  const [hovered, hover] = useState<number | null>(null)
  const [open, show] = useState(false)
  const [locked, lock] = useState(readLock)
  const count = turns.length
  const gap = minimapGap(count, height)
  const located = hovered ?? current

  useLayoutEffect(() => {
    const el = rail.current
    const box = el?.parentElement?.querySelector('.messages')
    if (!el || !box) return
    const rows = box.querySelectorAll<HTMLElement>('.row.user')
    const update = () => {
      const top = box.getBoundingClientRect().top + 60
      let lo = 0, hi = rows.length
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2)
        if (rows[mid].getBoundingClientRect().top <= top) lo = mid + 1
        else hi = mid
      }
      setCurrent(box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 2
        ? rows.length - 1 : Math.max(0, lo - 1))
    }
    const observer = new ResizeObserver(() => { resize(el.clientHeight); update() })
    observer.observe(el)
    if (box.firstElementChild) observer.observe(box.firstElementChild)
    update()
    box.addEventListener('scroll', update, { passive: true })
    return () => { observer.disconnect(); box.removeEventListener('scroll', update) }
  }, [turns])

  function hide() { clearTimeout(timer.current); show(false); hover(null) }
  function reveal() { clearTimeout(timer.current); if (!locked) show(true) }
  function leave() { clearTimeout(timer.current); timer.current = window.setTimeout(hide, 250) }
  useEffect(() => {
    if (!open) return
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') hide() }
    window.addEventListener('keydown', escape)
    window.addEventListener('blur', hide)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('blur', hide)
      clearTimeout(timer.current)
    }
  }, [open])

  useLayoutEffect(() => {
    const box = panel.current
    const row = box?.querySelector<HTMLElement>('[data-turn-index="' + located + '"]')
    if (box && row) box.scrollTop = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2
  }, [open, located])

  if (count < 2) return null
  function jump(index: number, reply?: number, heading?: number) {
    const box = rail.current?.parentElement?.querySelector('.messages')
    const row = reply === undefined ? box?.querySelectorAll('.row.user')[index]
      : box?.querySelector('[data-minimap-id="' + reply + '"]')
    const target = heading === undefined ? row : row?.querySelectorAll('.md h1,.md h2,.md h3')[heading] ?? row
    target?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }
  const label = locked ? T('解锁悬停预览') : T('锁定：悬停时不展开预览')
  return (
    <nav ref={rail} className="question-rail" aria-label={T('按提问跳转')}
      onMouseEnter={reveal} onMouseLeave={leave}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) hide() }}>
      <div className="mm-track" onMouseEnter={reveal} onPointerDown={e => {
        if (e.button !== 0) return
        if (e.pointerType === 'touch') reveal()
        e.currentTarget.setPointerCapture(e.pointerId)
      }} onPointerMove={e => {
        if (!gap) return
        const y = e.clientY - e.currentTarget.getBoundingClientRect().top - 12
        const index = Math.max(0, Math.min(count - 1, Math.round(y / gap)))
        if (Math.abs(y - gap * index) > Math.max(10, gap / 2)) { hover(null); return }
        if (e.buttons === 1 && index !== hovered) jump(index)
        hover(index)
      }} onPointerUp={e => {
        if (e.button !== 0 || !gap) return
        const y = e.clientY - e.currentTarget.getBoundingClientRect().top - 12
        const index = Math.max(0, Math.min(count - 1, Math.round(y / gap)))
        if (Math.abs(y - gap * index) <= Math.max(10, gap / 2)) jump(index)
      }}>
        <i className="mm-axis" style={{height: gap * (count - 1)}}/>
        {turns.map((turn, i) => (
          <button type="button" key={turn.userId} className="mm-node"
            style={{top: 12 + gap * i, height: Math.max(1, gap)}}
            data-minimap-node-index={i} data-minimap-node-active={i === current ? '' : undefined}
            data-hover={open && hovered === i} aria-current={i === current}
            aria-label={T('第 {n} 条提问 {text}', {n: turn.number, text: turn.text.slice(0, 64)})}
            onPointerEnter={() => hover(i)}
            onFocus={() => { reveal(); hover(i) }}
            onClick={e => { if (e.detail === 0) jump(i) }}
            onKeyDown={e => {
              const dir = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
              if (dir) {
                e.preventDefault()
                rail.current?.querySelectorAll<HTMLButtonElement>('.mm-node')[i + dir]?.focus()
              } else if (e.key === 'ArrowLeft' && open) {
                panel.current?.querySelectorAll<HTMLButtonElement>('.mm-user')[i]?.focus()
              }
            }}><span/></button>
        ))}
      </div>
      <button type="button" className="mm-lock" data-minimap-lock={locked ? 'on':'off'}
        aria-label={label} aria-pressed={locked} onClick={() => {
          if (!locked) hide()
          lock(!locked)
          try { localStorage.setItem(lockKey, locked ? '0' : '1') } catch { /* optional persistence */ }
        }}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="4" y="10" width="16" height="12" rx="3"/>
          <path d={locked ? 'M7 10V7a5 5 0 0 1 10 0v3' : 'M7 10V7a5 5 0 0 1 10 0'}/>
        </svg>
      </button>
      {open && <div ref={panel} className="mm-preview" data-minimap-preview-box="" onMouseEnter={reveal}>
        {turns.map((turn, i) => <div className="mm-turn" key={turn.userId} data-turn-index={i} data-located={i === located}>
          <div className="mm-number">{String(turn.number).padStart(2, '0')}
            {turn.tools > 0 && <span className="mm-tools" aria-label={T('本轮 {n} 次工具调用', {n: turn.tools})}>{turn.tools > 99 ? '99+' : turn.tools}</span>}
          </div>
          <div className="mm-content">
            <button type="button" className="mm-user" onClick={() => jump(i)}><span>{turn.text || T('[附件]')}</span></button>
            {turn.assistants.map(reply => <div className="mm-assistant" key={reply.id}>
              <button type="button" className="mm-jump" aria-label={T('定位助手消息')} onClick={() => jump(i, reply.id)}>↳</button>
              {!reply.outline.length && <button type="button" className="mm-entry" onClick={() => jump(i, reply.id)}>{T('定位助手消息')}</button>}
              {reply.outline.map((entry, k) => <button type="button" key={k} className="mm-entry" data-level={entry.level}
                onClick={() => jump(i, reply.id, entry.level ? entry.index : undefined)}>{entry.text}</button>)}
            </div>)}
          </div>
        </div>)}
      </div>}
    </nav>
  )
}
