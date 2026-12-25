// 向上滚轮意图（对齐 PI-Desktop PR #3139，修 #3132）。
// follow 模式只信「输入后短时间内到达」的 scroll 事件，主线程忙时真实向上滚轮的 scroll 事件
// 会晚到并被当成布局 clamp，下一帧又把读者拉回底部。改成按有限帧数保留意图：卡顿时 rAF
// 同样不跑，意图与 scroll 事件一起延后；向上位移认领一次后清空，其它滚动输入 / 新一轮 /
// jump-to-latest 直接取消。

export const UPWARD_WHEEL_INTENT_FRAMES = 8 // 8 帧 ≥ 6 帧 settle + 余量

export interface WheelGesture {
  deltaX: number
  deltaY: number
  ctrlKey: boolean
  nested: boolean
}

export interface WheelIntent {
  frames: number
}

// 只认明确向上的滚轮：排除 Ctrl+滚轮缩放、横向滑动和嵌套滚动条。
export function isUpwardWheel(g: WheelGesture): boolean {
  return g.deltaY < 0 && !g.ctrlKey && Math.abs(g.deltaX) <= Math.abs(g.deltaY) && !g.nested
}

export function createWheelIntent(): WheelIntent {
  return { frames: 0 }
}

export function armWheelIntent(i: WheelIntent, frames = UPWARD_WHEEL_INTENT_FRAMES): void {
  i.frames = Number.isFinite(frames) && frames > 0 ? Math.floor(frames) : 0
}

// 每帧 -1，下限 0；非法值视为无意图。
export function tickWheelIntent(i: WheelIntent): void {
  i.frames = Number.isFinite(i.frames) && i.frames > 1 ? Math.floor(i.frames) - 1 : 0
}

export function hasWheelIntent(i: WheelIntent): boolean {
  return Number.isFinite(i.frames) && i.frames > 0
}

// 真实向上的位移（> 1px）才认领意图；认领后清空，返回是否认领。
export function claimWheelIntent(i: WheelIntent, fromTop: number, toTop: number): boolean {
  if (!hasWheelIntent(i)) return false
  if (!(toTop < fromTop - 1)) return false
  i.frames = 0
  return true
}

export function cancelWheelIntent(i: WheelIntent): void {
  i.frames = 0
}
