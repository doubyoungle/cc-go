import { useLayoutEffect, useRef, useState } from 'react'
import { armWheelIntent, cancelWheelIntent, claimWheelIntent, createWheelIntent, hasWheelIntent, isUpwardWheel, tickWheelIntent } from './upwardWheelIntent'

interface Bookmark {
  index: number
  offset: number
  bottom: boolean
  expanded: string[]
  thoughts: string[]
  tools: string[]
}

// Keep only positions and disclosure state, never a second copy of the conversation.
export function useReadingPosition(items: readonly unknown[]) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const marks = useRef(new Map<string, Bookmark>())
  const restore = useRef<Bookmark | undefined>(undefined)
  const settling = useRef(false)
  const intent = useRef(createWheelIntent())
  const lastTop = useRef(0)
  const pumping = useRef(false)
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
      thoughts: Array.from(el.querySelectorAll<HTMLDetailsElement>('details.thinking'), (n) =>
        n.open ? n.dataset.thinkingKey ?? '' : '').filter(Boolean),
      tools: ids('.row.tool:has(.tool-body)')
    })
  }

  function prepare(id: string): void {
    cancelWheelIntent(intent.current)
    restore.current = marks.current.get(id)
    stick.current = restore.current?.bottom ?? true
    setAway(!stick.current)
  }

  function scrollBottom(): void {
    cancelWheelIntent(intent.current)
    stick.current = true
    setAway(false)
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }

  function onScroll(): void {
    const el = scrollRef.current
    if (!el) return
    if (claimWheelIntent(intent.current, lastTop.current, el.scrollTop)) {
      // 真实向上位移认领意图：跳过 36px 贴底判据，避免贴底小位移把刚认领的意图反悔掉。
      stick.current = false
      setAway(true)
      lastTop.current = el.scrollTop
      return
    }
    lastTop.current = el.scrollTop
    if (settling.current) return
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36
    setAway(!stick.current)
  }

  // 目标到滚动容器之间（不含容器自身）是否有可滚动祖先。
  function nestedScroller(target: EventTarget | null, root: HTMLElement): boolean {
    let n = target instanceof Element ? target : null
    while (n && n !== root) {
      const overflowY = getComputedStyle(n).overflowY
      if ((overflowY === 'auto' || overflowY === 'scroll') && n.scrollHeight > n.clientHeight) return true
      n = n.parentElement
    }
    return false
  }

  function onWheel(e: React.WheelEvent<HTMLDivElement>): void {
    const el = scrollRef.current
    const nested = !!el && nestedScroller(e.target, el)
    if (isUpwardWheel({ deltaX: e.deltaX, deltaY: e.deltaY, ctrlKey: e.ctrlKey, nested })) {
      armWheelIntent(intent.current)
      // 自持 rAF 循环是帧计数的唯一时钟：卡顿时意图与 scroll 一起延后。
      if (!pumping.current) {
        pumping.current = true
        const pump = (): void => {
          tickWheelIntent(intent.current)
          if (hasWheelIntent(intent.current)) requestAnimationFrame(pump)
          else pumping.current = false
        }
        requestAnimationFrame(pump)
      }
    } else {
      cancelWheelIntent(intent.current)
    }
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
      el.querySelectorAll<HTMLDetailsElement>('details.thinking').forEach((n) => {
        n.open = mark.thoughts.includes(n.dataset.thinkingKey ?? '')
      })
      el.querySelectorAll<HTMLElement>('.row.tool').forEach((n) => {
        if (mark.tools.includes(n.dataset.callId!) && !n.querySelector('.tool-body')) n.querySelector<HTMLButtonElement>('.tool-head')?.click()
      })
    }
    // Lazy off-screen layout and reopening tool cards can resize the thread after the first paint.
    const follow = stick.current && !hasWheelIntent(intent.current)
    function align(): void {
      if (!el) return
      const anchor = mark && el.querySelectorAll('.thread > *')[mark.index]
      if (mark && !mark.bottom && anchor) {
        el.scrollTop += anchor.getBoundingClientRect().top - el.getBoundingClientRect().top - mark.offset
      } else if (follow && !hasWheelIntent(intent.current)) el.scrollTop = el.scrollHeight
    }
    if (!mark && !follow) return
    settling.current = true
    let frame = 0
    let passes = 0
    const stop = (): void => {
      settling.current = false
      cancelAnimationFrame(frame)
      el.removeEventListener('wheel', stop)
      el.removeEventListener('pointerdown', onInteract)
      el.removeEventListener('keydown', onInteract)
    }
    // 其它滚动输入取消意图；stop() 之后取消，因为 stop 也是 effect cleanup，不能杀掉刚 arm 的意图。
    const onInteract = (): void => {
      stop()
      cancelWheelIntent(intent.current)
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
    el.addEventListener('pointerdown', onInteract)
    el.addEventListener('keydown', onInteract)
    settle()
    return stop
  }, [items])

  return { scrollRef, remember, prepare, onScroll, onWheel, away, scrollBottom }
}
