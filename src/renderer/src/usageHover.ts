/**
 * 用量明细的「悬停展开」状态机（对齐 PI-Desktop PR #2949 的时长：进 100ms / 二级 130ms / 离开 140ms 宽限）。
 *
 * 纯函数（无 React 依赖），方便无 GUI 单测；定时器由渲染层（TurnUsageCapsule / ModelCallDetails）持有，
 * 到点后把 `open-timer` / `close-timer` 喂进来。
 *
 * 语义：
 *  - `pointer-enter` / `pointer-leave` 本身不改状态，只决定「该起哪个定时器」（见 hoverDelay）；
 *  - `focus`（键盘 Tab 到触发按钮）立即展开，`blur` 按离开的宽限收起；
 *  - `activate`（点击 / Enter / Space）是「钉住」开关：钉住后鼠标移开也不收；
 *  - `escape` 任何情况下都收起并解除钉住。
 */

/** 一级面板（回复用量明细）悬停进入延迟 */
export const HOVER_OPEN_DELAY_MS = 100
/** 二级（「模型调用明细」）悬停进入延迟 */
export const HOVER_SUBLEVEL_DELAY_MS = 130
/** 离开后的宽限：期间回到面板上就继续展开 */
export const HOVER_LEAVE_GRACE_MS = 140

export interface HoverState {
  /** 面板是否展开 */
  open: boolean
  /** 是否被点击 / 键盘钉住（离开不再自动收起） */
  pinned: boolean
}

export const HOVER_IDLE: HoverState = { open: false, pinned: false }

export type HoverAction =
  | 'pointer-enter'
  | 'pointer-leave'
  | 'focus'
  | 'blur'
  | 'activate'
  | 'escape'
  | 'open-timer'
  | 'close-timer'

/** 该动作要不要等定时器：返回延迟毫秒；不需要定时器返回 undefined */
export function hoverDelay(action: HoverAction, level: 1 | 2 = 1): number | undefined {
  switch (action) {
    case 'pointer-enter':
      return level === 2 ? HOVER_SUBLEVEL_DELAY_MS : HOVER_OPEN_DELAY_MS
    case 'pointer-leave':
    case 'blur':
      return HOVER_LEAVE_GRACE_MS
    default:
      return undefined
  }
}

/** 悬停状态机：定时器到点后把 open-timer / close-timer 传进来 */
export function reduceHover(state: HoverState, action: HoverAction): HoverState {
  switch (action) {
    case 'open-timer':
      return state.open ? state : { open: true, pinned: state.pinned }
    case 'close-timer':
      return state.pinned ? state : HOVER_IDLE
    case 'focus':
      return state.open ? state : { open: true, pinned: state.pinned }
    case 'activate':
      // 点击 / Enter / Space：钉住与解除钉住的开关
      return state.pinned ? HOVER_IDLE : { open: true, pinned: true }
    case 'escape':
      return state.pinned || state.open ? HOVER_IDLE : state
    default:
      return state
  }
}
