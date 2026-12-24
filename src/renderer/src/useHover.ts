/**
 * 悬停交互的 React 包装：定时器在这里，判定规则全在纯函数 usageHover.ts。
 *
 * 用法：`const [hover, dispatch] = useHover(1)`，元素事件里 dispatch 对应动作即可。
 *  - pointer-enter → 等 hoverDelay（一级 100ms / 二级 130ms）后 open-timer → 展开；
 *  - pointer-leave / blur → 等 140ms 宽限后 close-timer → 收起（被钉住时状态机自己拒绝收起）；
 *  - activate / escape / focus → 立即生效，并取消未到点的定时器。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { HOVER_IDLE, hoverDelay, reduceHover, type HoverAction, type HoverState } from './usageHover'

export function useHover(level: 1 | 2 = 1): [HoverState, (action: HoverAction) => void] {
  const [state, setState] = useState<HoverState>(HOVER_IDLE)
  const openTimer = useRef<number | undefined>(undefined)
  const closeTimer = useRef<number | undefined>(undefined)

  const cancelOpen = useCallback((): void => {
    if (openTimer.current === undefined) return
    window.clearTimeout(openTimer.current)
    openTimer.current = undefined
  }, [])
  const cancelClose = useCallback((): void => {
    if (closeTimer.current === undefined) return
    window.clearTimeout(closeTimer.current)
    closeTimer.current = undefined
  }, [])

  useEffect(() => () => {
    cancelOpen()
    cancelClose()
  }, [cancelOpen, cancelClose])

  const dispatch = useCallback(
    (action: HoverAction): void => {
      setState((prev) => reduceHover(prev, action))
      switch (action) {
        case 'pointer-enter': {
          cancelClose()
          if (openTimer.current !== undefined) return
          const delay = hoverDelay(action, level) ?? 0
          openTimer.current = window.setTimeout(() => {
            openTimer.current = undefined
            setState((prev) => reduceHover(prev, 'open-timer'))
          }, delay)
          return
        }
        case 'pointer-leave':
        case 'blur': {
          cancelOpen()
          cancelClose()
          const delay = hoverDelay(action, level) ?? 0
          closeTimer.current = window.setTimeout(() => {
            closeTimer.current = undefined
            setState((prev) => reduceHover(prev, 'close-timer'))
          }, delay)
          return
        }
        default:
          cancelOpen()
          cancelClose()
      }
    },
    [level, cancelOpen, cancelClose]
  )

  return [state, dispatch]
}
