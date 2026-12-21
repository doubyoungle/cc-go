/**
 * 自动更新（electron-updater / NSIS）。
 *
 * - 只在打包版启用：开发模式没有 app-update.yml，直接给 'disabled' 状态；
 * - 启动后延迟自动检查一次（受设置 autoCheckUpdates 控制）；
 * - 检查到新版本后不自动下载，由用户在「设置 → 关于」里点「下载更新」→「重启并安装」；
 * - 状态变化通过 IPC 广播（'updater:state'）给渲染层。
 */
import { app } from 'electron'
import { createRequire } from 'node:module'
import type { UpdateState } from '../shared/types'
import { initialState, reduceUpdateState, type UpdateEvent } from './updateState'

// electron-updater 是 CommonJS 包，而主进程产物是 ESM：用 createRequire 加载，
// 否则命名导入（import { autoUpdater }）在运行时会报 “Named export not found”。
const require = createRequire(import.meta.url)
const { autoUpdater } = require('electron-updater') as typeof import('electron-updater')

/** 启动后多久自动检查一次更新（ms） */
const AUTO_CHECK_DELAY_MS = 4000

let state: UpdateState = initialState(app.getVersion())
let initialized = false
const listeners = new Set<(s: UpdateState) => void>()

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function emit(ev: UpdateEvent): void {
  state = reduceUpdateState(state, ev)
  for (const l of listeners) l(state)
}

export function getUpdateState(): UpdateState {
  return state
}

export function onUpdateState(cb: (s: UpdateState) => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** 只能在 app ready 之后调用一次 */
export function initUpdater(opts: { autoCheck: boolean }): void {
  if (initialized) return
  initialized = true
  if (!app.isPackaged) {
    emit({ type: 'disabled', message: 'dev' })
    return
  }
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('checking-for-update', () => emit({ type: 'checking' }))
  autoUpdater.on('update-available', (info) => emit({ type: 'available', version: info?.version }))
  autoUpdater.on('update-not-available', () => emit({ type: 'not-available' }))
  autoUpdater.on('download-progress', (p) =>
    emit({ type: 'progress', percent: Number(p?.percent ?? 0) })
  )
  autoUpdater.on('update-downloaded', (info) => emit({ type: 'downloaded', version: info?.version }))
  autoUpdater.on('error', (err) => emit({ type: 'error', message: errMsg(err) }))
  if (opts.autoCheck) {
    setTimeout(() => {
      void checkForUpdates()
    }, AUTO_CHECK_DELAY_MS)
  }
}

export async function checkForUpdates(): Promise<UpdateState> {
  if (!app.isPackaged) {
    emit({ type: 'disabled', message: 'dev' })
    return state
  }
  try {
    emit({ type: 'checking' })
    await autoUpdater.checkForUpdates()
  } catch (err) {
    emit({ type: 'error', message: errMsg(err) })
  }
  return state
}

export async function downloadUpdate(): Promise<UpdateState> {
  if (!app.isPackaged) return state
  if (state.status !== 'available') return state
  try {
    await autoUpdater.downloadUpdate()
  } catch (err) {
    emit({ type: 'error', message: errMsg(err) })
  }
  return state
}

export function installUpdate(): void {
  if (!app.isPackaged) return
  if (state.status !== 'downloaded') return
  autoUpdater.quitAndInstall()
}
