/**
 * 思考尾部实时摘录的 React 包装（对齐 PI-Desktop PR #2773 的 use-thinking-excerpt）。
 *
 * 规则全部在纯函数 thinkingExcerpt.ts 里：这里只负责「按 100ms 节流补一次提交」。
 * 一个 ThinkingRow 实例对应一条思考（换消息 = 换实例），所以不需要重置逻辑。
 */
import { useEffect, useRef, useState } from 'react'
import {
  nextThinkingExcerpt,
  thinkingExcerpt,
  thinkingExcerptDelay,
  type ThinkingExcerptCommit
} from './thinkingExcerpt'

export interface ThinkingExcerptView {
  /** 当前可见的尾部摘录（''＝还没有可显示的摘录） */
  excerpt: string
  /** 已提交到的字符数：渲染层拿它当 key，每次提交换一次 key → 上浮动画只播一次 */
  commit: number
  /** 还在流式进行 */
  active: boolean
}

export function useThinkingExcerpt(text: string, settled: boolean): ThinkingExcerptView {
  const commitRef = useRef<ThinkingExcerptCommit | null>(null)
  const textRef = useRef(text)
  textRef.current = text
  const timerRef = useRef<number | undefined>(undefined)
  const [view, setView] = useState<{ excerpt: string; commit: number }>({ excerpt: '', commit: 0 })

  useEffect(() => {
    const flush = (): void => {
      const current = textRef.current
      const now = Date.now()
      const next = nextThinkingExcerpt(commitRef.current, current.length, now, settled)
      if (next) {
        commitRef.current = next
        setView({ excerpt: thinkingExcerpt(current, next.length), commit: next.length })
        return
      }
      // 被 100ms 节流挡住时补一个定时器；「还在攒块」则什么都不做，等下一个 delta 触发渲染
      const delay = thinkingExcerptDelay(commitRef.current, current.length, now, settled)
      if (delay !== undefined) {
        window.clearTimeout(timerRef.current)
        timerRef.current = window.setTimeout(flush, Math.max(1, delay))
      }
    }
    flush()
    return () => window.clearTimeout(timerRef.current)
  }, [text, settled])

  return { excerpt: view.excerpt, commit: view.commit, active: !settled }
}
