import type { PermissionModeName } from '../../shared/types'

export const permissionLabels: Record<PermissionModeName, string> = {
  default: '默认（逐次询问）',
  acceptEdits: '自动接受编辑',
  plan: '计划模式',
  auto: '自动（分类器判定）',
  dontAsk: '不询问（拒绝未授权）',
  bypassPermissions: '跳过全部权限'
}

export const validPermission = (value: unknown): value is PermissionModeName =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(permissionLabels, value)

/** Only pristine new conversations follow preferences. Late reads must never change a manual choice. */
export function newPermissionState(display: (mode: PermissionModeName) => void) {
  let mode: PermissionModeName = 'default'
  let pristine = true
  let revision = 0
  let pending: Promise<void> | undefined

  function show(value: PermissionModeName) {
    mode = value
    display(value)
  }
  function select(value: PermissionModeName) {
    revision++
    pending = undefined
    pristine = false
    show(value)
  }
  function refresh() {
    if (!pristine) return
    const request = ++revision
    pending = (async () => {
      let next: unknown
      try { next = await window.cc.resolveNewPermission?.() } catch { /* default if unavailable */ }
      if (revision === request) show(validPermission(next) ? next : 'default')
    })()
  }
  return {
    refresh,
    select,
    fresh() {
      pristine = true
      show('default')
      refresh()
    },
    async forStart() {
      while (pending) {
        const read = pending
        await read
        if (read === pending) pending = undefined
      }
      pristine = false
      return mode
    }
  }
}
