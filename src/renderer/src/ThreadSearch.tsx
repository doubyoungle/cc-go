import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ChatItem } from '../../shared/types'
import { T } from './i18n'
import {
  QUESTION_PREVIEW_WIDTH,
  placeQuestionPreview,
  type PreviewAnchor,
  type QuestionPreviewPlacement
} from './questionPreview'

function ranges(root: HTMLElement, term: string): Range[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: { node: Text; start: number; end: number }[] = []
  let text = ''
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent || n.parentElement?.closest('.code-head, .katex-mathml, button')) continue
    const start = text.length
    text += n.textContent
    nodes.push({ node: n as Text, start, end: text.length })
  }
  const result: Range[] = []
  const expr = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  let pos = 0
  for (const hit of text.matchAll(expr)) {
    const start = hit.index, end = start + hit[0].length
    while (nodes[pos].end <= start) pos++
    const a = nodes[pos]
    while (nodes[pos].end < end) pos++
    const b = nodes[pos]
    const range = new Range()
    range.setStart(a.node, start - a.start)
    range.setEnd(b.node, end - b.start)
    result.push(range)
  }
  return result
}

export function ThreadSearch({ initial, items, close }: {
  initial: string; items: ChatItem[]; close: () => void
}): React.JSX.Element {
  const [query, setQuery] = useState(initial)
  const [index, setIndex] = useState(0)
  const [hits, setHits] = useState<Range[]>([])
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.select() }, [])
  useLayoutEffect(() => {
    const term = query.trim()
    const found = term ? Array.from(document.querySelectorAll<HTMLElement>('.thread .user .bubble, .thread .assistant .md'))
      .flatMap(el => ranges(el, term)) : []
    setHits(found)
    CSS.highlights.set('cc-match', new Highlight(...found))
    return () => { CSS.highlights.delete('cc-match') }
  }, [query, items])
  const current = index < hits.length ? index : 0
  useEffect(() => {
    const target = hits[current]
    if (!target) return
    CSS.highlights.set('cc-current', new Highlight(target))
    const el = target.startContainer.parentElement!
    const container = el.closest('.messages')!
    el.closest('.folded pre')?.dispatchEvent(new Event('reveal-code'))
    let frame = 0
    const timer = window.setTimeout(() => {
      el.scrollIntoView({ block: 'center', inline: 'nearest' })
      frame = requestAnimationFrame(() => {
        const rect = target.getBoundingClientRect()
        container.scrollTop += rect.top - container.getBoundingClientRect().top - container.clientHeight / 2
      })
    }, initial && query === initial ? 180 : 40)
    return () => { clearTimeout(timer); cancelAnimationFrame(frame); CSS.highlights.delete('cc-current') }
  }, [current, hits, initial, query])
  const step = (n: number) => hits.length && setIndex((current + n + hits.length) % hits.length)
  return (
    <div className="thread-find" role="search">
      <input ref={input} autoFocus placeholder={T('查找对话正文')} value={query}
        onChange={e => { setIndex(0); setQuery(e.target.value) }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') step(e.shiftKey ? -1 : 1)
          if (e.key === 'Escape') close()
        }} />
      <span>{hits.length ? current + 1 : 0} / {hits.length}</span>
      <button title={T('上一处 (Shift+Enter)')} disabled={!hits.length} onClick={() => step(-1)}>↑</button>
      <button title={T('下一处 (Enter)')} disabled={!hits.length} onClick={() => step(1)}>↓</button>
      <button title={T('关闭查找 (Esc)')} onClick={close}>×</button>
    </div>
  )
}

function previewText(q: Extract<ChatItem, { kind: 'user' }>): string {
  return q.text.trim() || (q.hasFiles ? T('[附件]') : '…')
}

export function QuestionRail({ items }: { items: ChatItem[] }): React.JSX.Element | null {
  const questions = useMemo(() => items.filter(i => i.kind === 'user'), [items])
  const [current, setCurrent] = useState(0)
  const [active, setActive] = useState<{ index: number; anchor: PreviewAnchor } | null>(null)
  const [placement, setPlacement] = useState<QuestionPreviewPlacement | null>(null)
  const previewRef = useRef<HTMLDivElement | null>(null)
  const previewId = useId()
  useEffect(() => {
    const box = document.querySelector('.messages')
    if (!box) return
    const rows = Array.from(box.querySelectorAll('.row.user'))
    const update = () => {
      const top = box.getBoundingClientRect().top + 60
      setCurrent(Math.max(0, rows.findLastIndex(row => row.getBoundingClientRect().top <= top)))
    }
    update()
    box.addEventListener('scroll', update, { passive: true })
    return () => box.removeEventListener('scroll', update)
  }, [questions.length, questions[0]])
  const activeQuestion = active ? questions[active.index] : undefined
  // 悬停 / 聚焦时显示预览；滚动、窗口变化或 Esc 时收起
  useEffect(() => {
    if (!active) return
    const hide = (): void => { setActive(null); setPlacement(null) }
    const box = document.querySelector('.messages')
    const rail = document.querySelector('.question-rail')
    const onKeyDown = (event: KeyboardEvent): void => { if (event.key === 'Escape') hide() }
    box?.addEventListener('scroll', hide, { passive: true })
    rail?.addEventListener('scroll', hide, { passive: true })
    window.addEventListener('resize', hide)
    window.addEventListener('blur', hide)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      box?.removeEventListener('scroll', hide)
      rail?.removeEventListener('scroll', hide)
      window.removeEventListener('resize', hide)
      window.removeEventListener('blur', hide)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [active])
  // 卡片挂在 body 上（导航栏本身 overflow:auto 会裁掉它），先量高度再夹进视口
  useLayoutEffect(() => {
    if (!active) return
    if (!activeQuestion) {
      setActive(null)
      setPlacement(null)
      return
    }
    const card = previewRef.current
    if (!card) return
    const pane = document.querySelector('.chat')?.getBoundingClientRect() ?? null
    const next = placeQuestionPreview(
      active.anchor,
      pane ? { left: pane.left, right: pane.right } : null,
      { width: window.innerWidth, height: window.innerHeight },
      { width: QUESTION_PREVIEW_WIDTH, height: card.getBoundingClientRect().height }
    )
    if (!next) {
      setActive(null)
      setPlacement(null)
      return
    }
    setPlacement(next)
  }, [active, activeQuestion])
  if (questions.length < 2) return null
  const show = (index: number, el: HTMLElement): void => {
    const rect = el.getBoundingClientRect()
    setPlacement(null)
    setActive({ index, anchor: { left: rect.left, top: rect.top, bottom: rect.bottom } })
  }
  const hide = (index: number): void => {
    setActive(prev => (prev && prev.index === index ? null : prev))
  }
  const closePreview = (): void => {
    setActive(null)
    setPlacement(null)
  }
  const preview = active && activeQuestion ? createPortal(
    <div
      ref={previewRef}
      id={previewId}
      className="question-preview"
      role="tooltip"
      style={placement
        ? { left: placement.left, top: placement.top, width: placement.width, maxHeight: placement.maxHeight }
        : { left: 0, top: 0, width: QUESTION_PREVIEW_WIDTH, visibility: 'hidden' }}
    >
      <div className="question-preview-index">{T('第 {n} 条提问', { n: active.index + 1 })}</div>
      <div className="question-preview-text">{previewText(activeQuestion)}</div>
    </div>,
    document.body
  ) : null
  return (
    <>
      <nav className="question-rail" aria-label={T('按提问跳转')}>
        {questions.map((q, i) => (
          <button key={q.id} aria-current={i === current}
            aria-label={T('第 {n} 条提问 {text}', { n: i + 1, text: q.text.slice(0, 64) })}
            aria-describedby={active?.index === i ? previewId : undefined}
            onPointerEnter={e => show(i, e.currentTarget)}
            onPointerLeave={() => hide(i)}
            onFocus={e => show(i, e.currentTarget)}
            onBlur={() => hide(i)}
            onClick={() => { closePreview(); document.querySelectorAll('.thread .row.user')[i]?.scrollIntoView({ block: 'start' }) }}>
            <span />
          </button>
        ))}
      </nav>
      {preview}
    </>
  )
}
