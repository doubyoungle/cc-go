import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChatItem } from '../../shared/types'
import { T } from './i18n'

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

export function QuestionRail({ items }: { items: ChatItem[] }): React.JSX.Element | null {
  const questions = items.filter(i => i.kind === 'user')
  const [current, setCurrent] = useState(0)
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
  if (questions.length < 2) return null
  return (
    <nav className="question-rail" aria-label={T('按提问跳转')}>
      {questions.map((q,i) => (
        <button key={q.id} aria-current={i === current} title={q.text.slice(0, 140)}
          aria-label={T('第 {n} 条提问 {text}', { n: i + 1, text: q.text.slice(0, 64) })}
          onClick={() => document.querySelectorAll('.thread .row.user')[i]?.scrollIntoView({ block: 'start' })}>
          <span />
        </button>
      ))}
    </nav>
  )
}
