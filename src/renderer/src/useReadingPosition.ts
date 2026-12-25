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

/** 距离底部小于该值时视为「贴底跟随」 */
export const FOLLOW_BOTTOM_THRESHOLD = 36
/** 用户主动上移的最小可辨识位移（px） */
export const SCROLL_EPSILON = 2
/** 展开/收起后锚点校正的最小可辨识位移（px） */
export const ANCHOR_EPSILON = 0.5

/**
 * 滚动后是否继续贴底跟随。
 * - 真实向上滚轮意图认领：立即停止跟随（无论是否还在 36px 阈值内）
 * - 恢复会话 / 布局 settle 期间的滚动：由 settle 自己对齐，不改状态
 * - 用户主动上移即使仍在阈值内也停止跟随；但内容折叠导致浏览器把 scrollTop 夹到底部时保持跟随
 * - 贴底时恢复跟随并清掉「有新内容」
 */
export function scrollFollowAfterMove(input: {
  stick: boolean
  fresh: boolean
  lastTop: number
  top: number
  scrollHeight: number
  clientHeight: number
  settling: boolean
  claimedUpward: boolean
}): { stick: boolean; fresh: boolean } {
  if (input.claimedUpward) return { stick: false, fresh: input.fresh }
  if (input.settling) return { stick: input.stick, fresh: input.fresh }
  const distance = Math.max(0, input.scrollHeight - input.top - input.clientHeight)
  const atBottom = distance < FOLLOW_BOTTOM_THRESHOLD
  const movedUp = input.top < input.lastTop - SCROLL_EPSILON
  if (movedUp && distance > SCROLL_EPSILON) return { stick: false, fresh: input.fresh }
  if (atBottom) return { stick: true, fresh: false }
  return { stick: false, fresh: input.fresh }
}

/** 会话内容变化后，是否要亮起「有新内容」底部提示 */
export function markFreshAfterItems(input: {
  stick: boolean
  restoring: boolean
  bookmarkBottom?: boolean
  hadContent: boolean
}): boolean {
  if (!input.hadContent) return false
  if (input.restoring) return input.bookmarkBottom === false
  return !input.stick
}

/** 展开/收起或内容重排后，为保持锚点视口位置需要给 scrollTop 加的修正量 */
export function anchorScrollCorrection(currentTop: number, targetTop: number): number {
  const delta = currentTop - targetTop
  return Math.abs(delta) > ANCHOR_EPSILON ? delta : 0
}

/**
 * 阅读位置 & 跟随状态。
 * 只保存位置与展开状态，不复制会话内容；离屏行由 CSS content-visibility 跳过布局/绘制，
 * 行仍留在 DOM 里，因此查找、问题导航与按索引恢复阅读位置都继续可用。
 */
export function useReadingPosition(items: readonly unknown[]) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const marks = useRef(new Map<string, Bookmark>())
  const restore = useRef<Bookmark | undefined>(undefined)
  const settling = useRef(false)
  const restoring = useRef(false)
  const intent = useRef(createWheelIntent())
  const lastTop = useRef(0)
  const pumping = useRef(false)
  const seen = useRef<readonly unknown[]>([])
  const awayRef = useRef(false)
  const freshRef = useRef(false)
  const [away, setAway] = useState(false)
  const [fresh, setFresh] = useState(false)

  function setAwayState(next: boolean): void {
    if (awayRef.current === next) return
    awayRef.current = next
    setAway(next)
  }

  function setFreshState(next: boolean): void {
    if (freshRef.current === next) return
    freshRef.current = next
    setFresh(next)
  }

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

  function prepare(id: string, keepFresh = false): void {
    cancelWheelIntent(intent.current)
    restore.current = marks.current.get(id)
    stick.current = restore.current?.bottom ?? true
    setAwayState(!stick.current)
    if (!keepFresh) setFreshState(false)
    // 切换会话时把「已有内容」基线清空：随后的历史记录首次挂载不应误报新内容
    if (!id) seen.current = []
  }

  function scrollBottom(): void {
    cancelWheelIntent(intent.current)
    stick.current = true
    setAwayState(false)
    setFreshState(false)
    const el = scrollRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
      lastTop.current = el.scrollTop
    }
  }

  function onScroll(): void {
    const el = scrollRef.current
    if (!el) return
    const top = el.scrollTop
    const claimed = claimWheelIntent(intent.current, lastTop.current, top)
    const next = scrollFollowAfterMove({
      stick: stick.current,
      fresh: freshRef.current,
      lastTop: lastTop.current,
      top,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      settling: settling.current,
      claimedUpward: claimed
    })
    lastTop.current = top
    if (next.stick !== stick.current) {
      stick.current = next.stick
      setAwayState(!next.stick)
    }
    if (next.fresh !== freshRef.current) setFreshState(next.fresh)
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

  // 展开 / 收起工具卡、思考行、执行组、轮次摘要时，锚定被点击行的顶部，避免内容重排让视口跳动。
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let frame = 0
    let anchor: { node: Element; top: number } | null = null
    let passes = 0
    let timer = 0
    const fix = (): void => {
      if (!anchor) return
      if (!anchor.node.isConnected) {
        anchor = null
        return
      }
      const boxTop = el.getBoundingClientRect().top
      const correction = anchorScrollCorrection(anchor.node.getBoundingClientRect().top - boxTop, anchor.top)
      if (correction) el.scrollTop += correction
      // 展开后内容把底部推远：停止自动跟随，后续流式 token 不会把刚展开的位置滚走。
      if (stick.current && el.scrollHeight - el.scrollTop - el.clientHeight > SCROLL_EPSILON) {
        stick.current = false
        setAwayState(true)
      }
      if (++passes < 6) frame = requestAnimationFrame(fix)
      else anchor = null
    }
    const onControlClick = (event: MouseEvent): void => {
      // 只处理真实用户点击：恢复会话 / 「全部展开」的程序化 click 不在这里改滚动位置
      if (!event.isTrusted || restoring.current || settling.current) return
      const target = event.target instanceof Element ? event.target : null
      const control = target?.closest('summary, .run-toggle, .tool-head, .turn-toggle')
      if (!control || !el.contains(control)) return
      const row = control.closest('.thread > *') ?? control
      anchor = { node: row, top: row.getBoundingClientRect().top - el.getBoundingClientRect().top }
      passes = 0
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      frame = requestAnimationFrame(fix)
      timer = window.setTimeout(() => { anchor = null }, 600)
    }
    el.addEventListener('click', onControlClick, true)
    return () => {
      el.removeEventListener('click', onControlClick, true)
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const mark = restore.current
    restore.current = undefined
    const hadContent = seen.current.length > 0
    if (markFreshAfterItems({
      stick: stick.current,
      restoring: !!mark,
      bookmarkBottom: mark?.bottom,
      hadContent
    })) {
      setFreshState(true)
    }
    seen.current = items
    const follow = !mark && stick.current && !hasWheelIntent(intent.current)
    if (!mark && !follow) return

    if (mark) {
      restoring.current = true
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

    // 贴底跟随：同步对齐 + 几帧兜底（懒布局 / content-visibility 重新量高）。
    if (stick.current) {
      const pin = (): void => {
        if (!stick.current || hasWheelIntent(intent.current)) return
        el.scrollTop = el.scrollHeight
      }
      pin()
      let frame = 0
      let passes = 0
      const tick = (): void => {
        pin()
        if (++passes < 3) frame = requestAnimationFrame(tick)
      }
      frame = requestAnimationFrame(tick)
      return () => {
        cancelAnimationFrame(frame)
        restoring.current = false
      }
    }

    // 恢复历史阅读位置：展开状态恢复后可能经历多轮懒布局，用 rAF + ResizeObserver 持续对齐。
    const rows = () => el.querySelectorAll('.thread > *')
    let anchorNode = mark ? rows()[mark.index] : undefined
    const align = (): void => {
      if (stick.current) {
        if (!hasWheelIntent(intent.current)) el.scrollTop = el.scrollHeight
        return
      }
      if (!mark || mark.bottom) return
      if (anchorNode && !anchorNode.isConnected) anchorNode = rows()[mark.index]
      if (!anchorNode) return
      const boxTop = el.getBoundingClientRect().top
      const correction = anchorScrollCorrection(
        anchorNode.getBoundingClientRect().top - boxTop,
        mark.offset
      )
      if (correction) el.scrollTop += correction
    }
    let frame = 0
    let passes = 0
    let observer: ResizeObserver | undefined
    if (anchorNode && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        if (settling.current) align()
      })
      observer.observe(anchorNode)
    }
    settling.current = true
    let timer = 0
    const stop = (cancelIntent: boolean): void => {
      settling.current = false
      restoring.current = false
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      observer?.disconnect()
      el.removeEventListener('wheel', onWheelNative)
      el.removeEventListener('pointerdown', onInteract)
      el.removeEventListener('keydown', onInteract)
      if (cancelIntent) cancelWheelIntent(intent.current)
    }
    const finish = (): void => {
      if (!settling.current) return
      stop(false)
      onScroll()
    }
    const onWheelNative = (): void => stop(false)
    const onInteract = (): void => stop(true)
    const settle = (): void => {
      if (!settling.current) return
      align()
      if (++passes < 10) frame = requestAnimationFrame(settle)
    }
    timer = window.setTimeout(finish, 600)
    el.addEventListener('wheel', onWheelNative)
    el.addEventListener('pointerdown', onInteract)
    el.addEventListener('keydown', onInteract)
    settle()
    return () => stop(false)
  }, [items])

  return { scrollRef, remember, prepare, onScroll, onWheel, away, fresh, scrollBottom }
}
