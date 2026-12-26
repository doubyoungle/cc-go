import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChatItem } from '../../shared/types'
import { T } from './i18n'
export { QuestionRail } from './QuestionRail'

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
