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

function findTargetRow(uuid: string): HTMLElement | null {
  const rows = document.querySelectorAll<HTMLElement>('.thread [data-message-uuid]')
  for (const row of rows) if (row.dataset.messageUuid === uuid) return row
  return null
}

function rowOfNode(node: Node | null): HTMLElement | null {
  const el = node instanceof Element ? node : node?.parentElement
  return el?.closest<HTMLElement>('.thread .row.user, .thread .row.assistant') ?? null
}

function clearTargetMark(): void {
  document.querySelectorAll<HTMLElement>('.thread [data-find-target]')
    .forEach(el => el.removeAttribute('data-find-target'))
}

export function ThreadSearch({ initial, messageUuid, items, close }: {
  initial: string; messageUuid?: string; items: ChatItem[]; close: () => void
}): React.JSX.Element {
  const [query, setQuery] = useState(initial)
  const [index, setIndex] = useState(0)
  const [hits, setHits] = useState<Range[]>([])
  const input = useRef<HTMLInputElement>(null)
  const hitsRef = useRef<Range[]>([])
  const navigated = useRef(false)
  const markedRow = useRef<HTMLElement | null>(null)
  const scrollTimer = useRef(0)
  const settleTimer = useRef(0)
  const scrollFrame = useRef(0)
  const pendingTimer = useRef(0)
  useEffect(() => { input.current?.select() }, [])
  useEffect(() => () => {
    clearTargetMark()
    CSS.highlights.delete('cc-current')
    window.clearTimeout(scrollTimer.current)
    window.clearTimeout(settleTimer.current)
    window.clearTimeout(pendingTimer.current)
    cancelAnimationFrame(scrollFrame.current)
  }, [])
  useLayoutEffect(() => {
    const term = query.trim()
    const found = term ? Array.from(document.querySelectorAll<HTMLElement>('.thread .user .bubble, .thread .assistant .md'))
      .flatMap(el => ranges(el, term)) : []
    hitsRef.current = found
    setHits(found)
    CSS.highlights.set('cc-match', new Highlight(...found))
    return () => { CSS.highlights.delete('cc-match') }
  }, [query, items])
  const current = hits.length ? (index < hits.length ? index : 0) : 0
  useLayoutEffect(() => {
    const target = hits[current]
    if (!target) return
    CSS.highlights.set('cc-current', new Highlight(target))
    return () => { CSS.highlights.delete('cc-current') }
  }, [current, hits])

  // 滚动前先把折叠代码展开；等布局稳定（图片 / content-visibility）后再校正一次居中
  const scheduleScroll = (el: HTMLElement, range?: Range, delay = 40): void => {
    window.clearTimeout(scrollTimer.current)
    window.clearTimeout(settleTimer.current)
    cancelAnimationFrame(scrollFrame.current)
    scrollTimer.current = window.setTimeout(() => {
      if (!el.isConnected) return
      const container = el.closest<HTMLElement>('.messages')
      if (!container) return
      const rangeParent = range && range.startContainer.isConnected
        ? (range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)
        : null
      rangeParent?.closest('.folded pre')?.dispatchEvent(new Event('reveal-code'))
      if (!range && el.matches('.row')) {
        el.querySelectorAll('.folded pre').forEach(pre => pre.dispatchEvent(new Event('reveal-code')))
      }
      const adjust = (): void => {
        if (!el.isConnected) return
        const box = container.getBoundingClientRect()
        let rect = el.getBoundingClientRect()
        if (range && range.startContainer.isConnected) {
          const rr = range.getBoundingClientRect()
          if (rr.height || rr.width) rect = rr
        }
        container.scrollTop += rect.top + rect.height / 2 - (box.top + container.clientHeight / 2)
      }
      el.scrollIntoView({ block: 'center', inline: 'nearest' })
      scrollFrame.current = requestAnimationFrame(() => {
        adjust()
        scrollFrame.current = requestAnimationFrame(adjust)
      })
      settleTimer.current = window.setTimeout(adjust, 140)
    }, delay)
  }

  useLayoutEffect(() => {
    window.clearTimeout(pendingTimer.current)
    window.clearTimeout(scrollTimer.current)
    window.clearTimeout(settleTimer.current)
    cancelAnimationFrame(scrollFrame.current)
    const container = document.querySelector<HTMLElement>('.messages')
    if (!container) return
    const initialQuery = Boolean(initial) && query === initial
    const delay = initialQuery ? 180 : 40
    const targetEligible = Boolean(messageUuid) && !navigated.current && query === initial
    const row = targetEligible ? findTargetRow(messageUuid!) : null
    if (targetEligible && row) {
      if (markedRow.current !== row) {
        clearTargetMark()
        row.setAttribute('data-find-target', '')
        markedRow.current = row
      }
      const inRow = hits
        .map((range, i) => ({ range, i }))
        .filter(({ range }) => row.contains(range.startContainer))
      if (inRow.length && !inRow.some(({ i }) => i === current)) {
        setIndex(inRow[0].i)
        scheduleScroll(row, inRow[0].range, delay)
        return
      }
      const range = hits[current] && row.contains(hits[current].startContainer) ? hits[current] : undefined
      scheduleScroll(row, range, delay)
      return
    }
    if (targetEligible) {
      // 目标消息可能随历史记录异步挂载：短暂等待，仍找不到则回退到关键词命中
      pendingTimer.current = window.setTimeout(() => {
        if (navigated.current) return
        const lateRow = findTargetRow(messageUuid!)
        if (lateRow) {
          if (markedRow.current !== lateRow) {
            clearTargetMark()
            lateRow.setAttribute('data-find-target', '')
            markedRow.current = lateRow
          }
          const hit = hitsRef.current[current]
          const range = hit && lateRow.contains(hit.startContainer) ? hit : undefined
          scheduleScroll(lateRow, range, 40)
          return
        }
        const hit = hitsRef.current[current]
        if (hit) {
          const el = rowOfNode(hit.startContainer) ?? hit.startContainer.parentElement
          if (el) scheduleScroll(el, hit, 40)
        }
      }, items.length ? 120 : 1000)
      return
    }
    const target = hits[current]
    if (!target) return
    const el = rowOfNode(target.startContainer)
    if (!el) return
    scheduleScroll(el, target, delay)
  }, [messageUuid, initial, query, items, hits, current])

  const step = (n: number): void => {
    if (!hits.length) return
    navigated.current = true
    window.clearTimeout(pendingTimer.current)
    clearTargetMark()
    markedRow.current = null
    setIndex((current + n + hits.length) % hits.length)
  }
  return (
    <div className="thread-find" role="search">
      <input ref={input} autoFocus placeholder={T('查找对话正文')} value={query}
        onChange={e => {
          navigated.current = true
          window.clearTimeout(pendingTimer.current)
          clearTargetMark()
          markedRow.current = null
          setIndex(0)
          setQuery(e.target.value)
        }}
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
