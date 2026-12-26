/**
 * 会话同步接线回归（只读源码 / 类型，不启动 Electron、不读真实用户数据）：
 *  - SessionSearchHit 新字段、assistant 原生 uuid
 *  - 启动 + 文件变化后台防抖调用 refreshSearchIndex
 *  - 主进程 sessions:watch IPC、preload 透传、会话列表刷新保留已加载分页
 *  - 渲染层同步只动消息条目：保留阅读位置与草稿（不在同步路径清草稿 / 改 sessionId），
 *    同步准备保持 fresh 提示（prepare(id, true) 的 keepFresh 语义）
 *
 * 用法：node scripts/test-sync-wiring.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

const types = read('src/shared/types.ts')
const mainIndex = read('src/main/index.ts')
const sessions = read('src/main/sessions.ts')
const preload = read('src/preload/index.ts')
const mainSync = read('src/main/sessionSync.ts')
const app = read('src/renderer/src/App.tsx')
const readingPosition = read('src/renderer/src/useReadingPosition.ts')

const syncBlockStart = app.indexOf('/* ----------------------------- 外部 CLI 会话增量同步')
const syncBlockEnd = app.indexOf('/* ----------------------------- 预检', syncBlockStart)
const syncBlock = syncBlockStart >= 0 && syncBlockEnd > syncBlockStart ? app.slice(syncBlockStart, syncBlockEnd) : ''
const loadSessionsBlock = (() => {
  const start = app.indexOf('const loadSessions = useCallback(')
  const end = app.indexOf('const applyEvent = useCallback(', start)
  return start >= 0 && end > start ? app.slice(start, end) : ''
})()

const checks = []
const check = (name, ok, extra = '') => checks.push([name, !!ok, extra])

const hitBlock = (() => {
  const start = types.indexOf('export interface SessionSearchHit')
  const end = types.indexOf('}', start)
  return start >= 0 ? types.slice(start, end) : ''
})()
check('SessionSearchHit 保留原字段', /sessionId:\s*string/.test(hitBlock) && /snippet:\s*string/.test(hitBlock) && /count:\s*number/.test(hitBlock), hitBlock)
check('SessionSearchHit 新增可选 messageUuid/role/timestamp/score',
  /messageUuid\?:\s*string/.test(hitBlock) && /role\?:\s*'user'\s*\|\s*'assistant'/.test(hitBlock) && /timestamp\?:\s*string/.test(hitBlock) && /score\?:\s*number/.test(hitBlock), hitBlock)
check('ChatItem assistant 带原生 uuid 字段', /kind:\s*'assistant'[^\n]*uuid\?:\s*string/.test(types), '')
check('sessions.ts 导出 mapSessionMessages / findSessionFiles', /export function mapSessionMessages/.test(sessions) && /export async function findSessionFiles/.test(sessions), '')
check('assistant 映射写入原生 uuid', /\.\.\.\(m\.uuid \? \{ uuid: m\.uuid \} : \{\}\)/.test(sessions), '')

check('主进程启动时后台调用 refreshSearchIndex', /scheduleSearchIndexRefresh\(0\)/.test(mainIndex) && /import \{[^}]*refreshSearchIndex[^}]*\} from '\.\/search'/.test(mainIndex), '')
check('文件变化防抖刷新搜索索引 + 会话同步 + 侧栏刷新',
  /function onProjectsChanged\(\)[\s\S]*?notifySessionsChanged\(\)[\s\S]*?windows\.values\(\)[\s\S]*?sessionSync\?\.notifyFileChange\(\)[\s\S]*?scheduleSearchIndexRefresh\(\)/.test(mainIndex) &&
    /watchProjects\(path\.join\(home, 'projects'\), onProjectsChanged\)/.test(mainIndex), '')
check('createDebouncedRunner 用于搜索索引刷新（防抖）', /createDebouncedRunner\(\(\) => refreshSearchIndex\(\), 600\)/.test(mainIndex), '')
check('主进程注册 sessions:watch 并转给 SessionSyncService', /ipcMain\.handle\(\s*'sessions:watch'[\s\S]*?stateFor\(_event\)[\s\S]*?sessionSync\.setActive\(/.test(mainIndex), '')
check('preload 暴露 watchSession / onSessionSynced',
  /watchSession:[\s\S]*?ipcRenderer\.invoke\('sessions:watch'/.test(preload) &&
    /onSessionSynced:[\s\S]*?ipcRenderer\.on\('sessions:synced'/.test(preload), '')

check('App 监听会话同步并在切换时重挂 token',
  syncBlock.includes('onSessionSynced') && syncBlock.includes('watchSession({ sessionId: id') && syncBlock.includes('syncTokenRef.current'),
  '')
check('App 同步决策使用 decideSessionSync + applySessionSyncItems',
  syncBlock.includes('decideSessionSync(') && syncBlock.includes('applySessionSyncItems('), '')
check('App 同步应用前保留阅读位置并保留 fresh 提示（prepare keepFresh=true）',
  syncBlock.includes('reading.remember(view.sessionId)') &&
    syncBlock.includes('reading.prepare(view.sessionId, true)') &&
    /function prepare\(id: string, keepFresh = false\)/.test(readingPosition) &&
    /if \(!keepFresh\) setFreshState\(false\)/.test(readingPosition),
  '')
check('App 同步路径不清草稿 / 不改当前会话 id', syncBlock.length > 0 && !/setInput\(|setAttachments\(|clearSent\(|discardDraft\(|setSessionId\(|setActiveSessionId\(/.test(syncBlock), '')
check('App 兼容旧 mock 无 watchSession / onSessionSynced',
  syncBlock.includes("typeof window.cc.watchSession !== 'function'") &&
    syncBlock.includes("typeof window.cc.onSessionSynced !== 'function'"), '')
check('App 不再因 startedRef 长驻而永久忽略外部追加（改用外部新用户轮次判定）',
  syncBlock.includes('findExternalUserTurnIndex(') && !/if \(startedRef\.current\) return\s*$/.test(syncBlock), '')
check('App 外部轮次同步后只重置 startedRef，绝不在同步路径强停任务',
  /if \(resetSdk\)[\s\S]*?startedRef\.current = false/.test(syncBlock) &&
    !/stopAgent\(/.test(syncBlock), '')
check('主进程首次读取原 JSONL 只建基线（不推送 snapshot）',
  mainSync.includes('awaitingNewFile') &&
    /原始 JSONL 首次读取只建基线/.test(mainSync), '')
check('App 刷新会话列表保留已加载分页',
  loadSessionsBlock.includes('Math.max(PAGE_SIZE, loaded)') &&
    loadSessionsBlock.includes('append && prev ? loaded : 0') &&
    loadSessionsBlock.includes('loadedCountRef.current = next.projects.reduce'),
  '')

let failed = 0
for (const [name, ok, extra] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST SYNC WIRING OK' : `TEST SYNC WIRING FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
