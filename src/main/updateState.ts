/**
 * 自动更新的状态机（纯函数，无 Electron 依赖，方便单测）。
 *
 * electron-updater 的事件 → UpdateState 的映射集中在这里；
 * 真正挂监听、发起检查在 ./updater。
 */
import type { UpdateState } from '../shared/types'

export type UpdateEvent =
  | { type: 'checking' }
  | { type: 'available'; version?: string }
  | { type: 'not-available' }
  | { type: 'progress'; percent: number; version?: string }
  | { type: 'downloaded'; version?: string }
  | { type: 'error'; message?: string }
  | { type: 'disabled'; message?: string }

/** 初始状态：还没检查过 */
export function initialState(currentVersion: string): UpdateState {
  return { status: 'idle', currentVersion }
}

const clampPercent = (n: number): number => Math.max(0, Math.min(100, Math.round(n)))

/** 把一个事件折叠进当前状态，返回新状态（不改原对象） */
export function reduceUpdateState(current: UpdateState, ev: UpdateEvent): UpdateState {
  switch (ev.type) {
    case 'checking':
      return { ...current, status: 'checking', message: undefined }
    case 'available':
      return {
        ...current,
        status: 'available',
        version: ev.version ?? current.version,
        percent: 0,
        message: undefined,
        checkedAt: Date.now()
      }
    case 'not-available':
      return { ...current, status: 'not-available', message: undefined, checkedAt: Date.now() }
    case 'progress':
      return {
        ...current,
        status: 'downloading',
        percent: clampPercent(ev.percent),
        version: ev.version ?? current.version
      }
    case 'downloaded':
      return {
        ...current,
        status: 'downloaded',
        version: ev.version ?? current.version,
        percent: 100,
        message: undefined
      }
    case 'error':
      return { ...current, status: 'error', message: ev.message ?? 'unknown error' }
    case 'disabled':
      return { ...current, status: 'disabled', message: ev.message }
    default:
      return current
  }
}
