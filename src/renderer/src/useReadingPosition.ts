import { useLayoutEffect, useRef, useState } from 'react'

interface Bookmark {
  index: number
  offset: number
  bottom: boolean
  expanded: string[]
  thoughts: number[]
  tools: string[]
}

// Keep only positions and disclosure state, never a second copy of the conversation.
export function useReadingPosition(items: readonly unknown[]) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const marks = useRef(new Map<string, Bookmark>())
  const restore = useRef<Bookmark | undefined>(undefined)
  const settling = useRef(false)
  const [away, setAway] = useState(false)

  function remember(id: string): void {
    const el = scrollRef.current
    if (!id || !el) return
    const top = el.getBoundingClientRect().top
    const rows = Array.from(el.querySelectorAll('.thread > *'))
    const index = rows.findIndex((n) => n.getBoundingClientRect().bottom > top)
    const ids = (selector: string): string[] =>
      Array.from(el.querySelectorAll<HTMLElement>(selector), (n) => n.dataset.callId || '')
    marks.current.set(id, {
      index, offset: index < 0 ? 0 : rows[index].getBoundingClientRect().top - top,
      bottom: stick.current,
      expanded: ids('.run-toggle[aria-expanded="true"]'),
      thoughts: Array.from(el.querySelectorAll('details.thinking')).flatMap((n, i) => n.hasAttribute('open') ? [i] : []),
      tools: ids('.row.tool:has(.tool-body)')
    })
  }

  function prepare(id: string): void {
    restore.current = marks.current.get(id)
    stick.current = restore.current?.bottom ?? true
    setAway(!stick.current)
  }

  function scrollBottom(): void {
    stick.current = true
    setAway(false)
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }

  function onScroll(): void {
    const el = scrollRef.current
    if (!el) return
    if (settling.current) return
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36
    setAway(!stick.current)
  }

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const mark = restore.current
    restore.current = undefined
    if (mark) {
      el.querySelectorAll<HTMLButtonElement>('.run-toggle').forEach((btn) => {
        if (mark.expanded.includes(btn.dataset.callId!)) btn.click()
      })
      el.querySelectorAll<HTMLDetailsElement>('details.thinking').forEach((n, i) => {
        n.open = mark.thoughts.includes(i)
      })
      el.querySelectorAll<HTMLElement>('.row.tool').forEach((n) => {
        if (mark.tools.includes(n.dataset.callId!) && !n.querySelector('.tool-body')) n.querySelector<HTMLButtonElement>('.tool-head')?.click()
      })
    }
    // Lazy off-screen layout and reopening tool cards can resize the thread after the first paint.
    const follow = stick.current
    function align(): void {
      if (!el) return
      const anchor = mark && el.querySelectorAll('.thread > *')[mark.index]
      if (mark && !mark.bottom && anchor) {
        el.scrollTop += anchor.getBoundingClientRect().top - el.getBoundingClientRect().top - mark.offset
      } else if (follow) el.scrollTop = el.scrollHeight
    }
    if (!mark && !follow) return
    settling.current = true
    let frame = 0
    let passes = 0
    const stop = (): void => {
      settling.current = false
      cancelAnimationFrame(frame)
      el.removeEventListener('wheel', stop)
      el.removeEventListener('pointerdown', stop)
      el.removeEventListener('keydown', stop)
    }
    const settle = (): void => {
      align()
      if (++passes < 6) frame = requestAnimationFrame(settle)
      else {
        stop()
        onScroll()
      }
    }
    el.addEventListener('wheel', stop)
    el.addEventListener('pointerdown', stop)
    el.addEventListener('keydown', stop)
    settle()
    return stop
  }, [items])

  return { scrollRef, remember, prepare, onScroll, away, scrollBottom }
}
