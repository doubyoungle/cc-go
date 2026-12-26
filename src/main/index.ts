import { listRegistryBackups, previewRegistry, restoreRegistry, cleanProjects, scanProjects, recordPath } from './projectData'
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, Notification, screen, shell, Tray } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import path from 'node:path'
import { registerCodeActions } from './codeActions'
import { mkdir, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { AgentHost, type PermissionDecisionResult } from './agent'
import { buildPreflight } from './preflight'
import type {
  AppSettings,
  AttachmentPayload,
  BulkArchiveResult,
  BulkDeleteResult,
  ChatItem,
  DeletedSessionBackup,
  EffortLevelName,
  FileSearchInput,
  ForkResult,
  MutationResult,
  OutgoingMessage,
  PermissionDecision,
  PermissionModeName,
  PermissionDestination,
  PermissionRequestPayload,
  SessionListResult,
  SessionDeleteResult,
  SessionRef,
  SessionSummary,
  SessionRestoreResult,
  SessionUsage,
  SessionUsageScopes,
  StartAgentInput,
  WindowControlAction,
  DiagnosticsSnapshot,
  MenuAction
} from '../shared/types'
import { resolveClaudeHome } from './config'
import { appSettingsPath, applyThemeSource, getSettings, resolveNewPermission, updateSettings } from './settings'
import { buildDiagnostics, clearDiagnostics, recordEvent } from './diagnostics'
import { resolveClaudeExecutable } from './binary'
import { ATTACHMENT_EXTS, readAttachment, searchFiles } from './files'
import { refreshSearchIndex, searchAllSessions } from './search'
import { createDebouncedRunner, type DebouncedRunner } from '../shared/sessionSync'
import { SessionSyncService } from './sessionSync'
import {
  checkForUpdates,
  downloadUpdate,
  getUpdateState,
  initUpdater,
  installUpdate,
  onUpdateState
} from './updater'
import {
  DELETED_PROJECTS_BACKUP_SUBDIR,
  DELETED_SESSIONS_BACKUP_SUBDIR,
  deleteProjectByCwd,
  deleteSessionById,
  forkSessionById,
  listDeletedSessionBackups,
  listProjectSessions,
  loadSessionItems,
  loadSessionUsage,
  loadSessionUsageScopes,
  listSubagentIds,
  loadSubagentItems,
  renameSessionTitle,
  restoreDeletedSessionBackup,
  setSessionArchived,
  watchProjects
} from './sessions'
import { bulkDelete, bulkSetSessionArchived } from './bulkOps'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null

let quitting = false
let claudeHomeCache = ''

let projectsWatcher: { dispose: () => void } | null = null
interface WindowState {
  win: BrowserWindow
  slot: number
  host: AgentHost | null
  starting: boolean
  revision: number
  sessionId: string
  cwd: string
  busy: boolean
  initial?: SessionSummary
  pendingPermissions: Map<string, (result: PermissionDecisionResult) => void>
  sessionSync: SessionSyncService
}
const windows = new Map<number, WindowState>()
function stateFor(event: Electron.IpcMainInvokeEvent): WindowState {
  const state = windows.get(event.sender.id)
  if (!state) throw new Error('窗口已关闭')
  return state
}
function broadcast(channel: string, value?: unknown): void {
  for (const {win} of windows.values()) if (!win.isDestroyed()) win.webContents.send(channel, value)
}
function owner(id: string) {
  return id ? [...windows.values()].find(w => w.sessionId === id) : undefined
}
function focusWindow(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  if (!win.isVisible()) win.show()
  if (win.isMinimized()) win.restore()
  win.focus()
}
function activity(self: WindowState) {
  return [...windows.values()].filter(w => w !== self && w.sessionId).map(w => ({
    id: w.sessionId, busy: w.busy, waiting: w.pendingPermissions.size > 0
  }))
}
function publishActivity(): void {
  for (const w of windows.values()) if (!w.win.isDestroyed()) w.win.webContents.send('windows:activity', activity(w))
}
const deleting = new Set<string>()
const projectKey = (cwd: string) => 'dir:' + path.resolve(cwd).toLowerCase()
function conflicts(ids: string[], projects: string[]) {
  const dirs = projects.map(projectKey)
  return [...windows.values()].some(w => (w.busy || w.starting || w.host) &&
    ((w.sessionId && ids.includes(w.sessionId)) || (w.cwd && dirs.includes(projectKey(w.cwd)))))
}
async function guardedDelete<T>(ids: string[], dirs: string[], run: () => Promise<T>, denied: T): Promise<T> {
  const keys = [...ids, ...dirs.map(projectKey)]
  if (conflicts(ids, dirs) || keys.some(key => deleting.has(key))) return denied
  keys.forEach(key => deleting.add(key))
  try { return await run() } finally { keys.forEach(key => deleting.delete(key)) }
}
let searchRefreshRunner: DebouncedRunner | null = null

/** 后台刷新正文搜索索引：启动与文件变化时防抖调用 search.ts 导出的 refreshSearchIndex() */
function createSearchIndexRefresher(): DebouncedRunner {
  return createDebouncedRunner(() => refreshSearchIndex(), 600)
}

function scheduleSearchIndexRefresh(delayOverride?: number): void {
  try {
    searchRefreshRunner ??= createSearchIndexRefresher()
    searchRefreshRunner.trigger(delayOverride)
  } catch (err) {
    console.error('后台刷新搜索索引失败：', err)
  }
}

function onProjectsChanged(): void {
  notifySessionsChanged()
  for (const {sessionSync} of windows.values()) sessionSync?.notifyFileChange()
  scheduleSearchIndexRefresh()
}

function notifySessionsChanged(): void {
  broadcast('sessions:changed')
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (!mainWindow.isVisible()) mainWindow.show()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.focus()
}

function sendMenuAction(action: MenuAction): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('menu:action', action)
}

function trayIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'tray.png')
    : path.join(import.meta.dirname, '../../build/tray.png')
}

/** M4：托盘（点击显示窗口；菜单可新会话 / 诊断 / 退出） */
function createTray(): void {
  if (tray) return
  try {
    const img = nativeImage.createFromPath(trayIconPath())
    if (img.isEmpty()) return
    tray = new Tray(process.platform === 'win32' ? img.resize({ width: 16, height: 16 }) : img)
    tray.setToolTip('CC Go')
    const items: MenuItemConstructorOptions[] = [
      { label: '显示 CC Go', click: () => showMainWindow() },
      {
        label: '新会话',
        click: () => {
          showMainWindow()
          sendMenuAction('new-session')
        }
      },
      {
        label: '诊断中心',
        click: () => {
          showMainWindow()
          sendMenuAction('open-diagnostics')
        }
      },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          quitting = true
          app.quit()
        }
      }
    ]
    tray.setContextMenu(Menu.buildFromTemplate(items))
    tray.on('click', () => showMainWindow())
    tray.on('double-click', () => showMainWindow())
  } catch (err) {
    console.error('托盘初始化失败：', err)
    tray = null
  }
}

async function getClaudeHome(): Promise<string> {
  if (claudeHomeCache) return claudeHomeCache
  try {
    claudeHomeCache = await resolveClaudeHome()
  } catch {
    claudeHomeCache = ''
  }
  return claudeHomeCache
}

function createWindow(initial?: SessionSummary): void {
  // 高 DPI（如 125% = 5/4）下，Chromium 把客户区物理像素换算成 CSS 像素时会取整：
  // 内容尺寸（DIP）× 缩放比不是整数时，视口会比客户区多出 1 个物理像素，
  // 最外圈的 1px 窗口边框被裁掉 → 只看得见左、上有边线。
  // 对齐到「缩放比分母」的整数倍，DIP × 缩放比就是整数物理像素（125% → 4 的倍数：1184 × 1.25 = 1480）。
  const sf = screen.getPrimaryDisplay().scaleFactor || 1
  let denom = 1
  for (let q = 1; q <= 8; q++) {
    if (Math.abs(Math.round(sf * q) / q - sf) < 1e-6) {
      denom = q
      break
    }
  }
  const alignDip = (dip: number): number => Math.ceil(dip / denom) * denom
  let slot = 0
  while ([...windows.values()].some(w => w.slot === slot)) slot++
  const win = new BrowserWindow({
    width: alignDip(1180),
    height: alignDip(820),
    minWidth: alignDip(920),
    minHeight: alignDip(620),
    title: 'CC Go',
    backgroundColor: '#0f1115',
    show: false,
    // 仿 PI-Desktop：无系统标题栏，标题栏由渲染层自绘（含拖拽区与窗口按钮）
    frame: false,
    autoHideMenuBar: true,
    // 宽高按「内容区」算：配合 alignDip 才能保证内容区正好落在整数物理像素上
    useContentSize: true,
    // thickFrame 保持默认 true：无边框窗口只有带 WS_THICKFRAME 才有 Windows 原生阴影、
    // 窗口动画，以及拖窗口边缘缩放（最初误设为 false，结果没有阴影、也不能拖边缩放）
    hasShadow: true,
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.mjs'),
      additionalArguments: ['--cc-window-slot=' + slot],
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  // 创建后按真实内容尺寸再校一次（Windows 会按窗口边框微调请求值）；拖边缩放结束时也校一次
  const alignContent = (): void => {
    if (!win || win.isDestroyed()) return
    if (denom === 1 || win.isMaximized() || win.isFullScreen()) return
    const [w, h] = win.getContentSize()
    const nw = alignDip(w)
    const nh = alignDip(h)
    if (nw !== w || nh !== h) win.setContentSize(nw, nh)
  }

  const id = win.webContents.id
  const state: WindowState = {
    win, slot, initial, pendingPermissions: new Map(), host: null, revision: 0,
    sessionId: '', cwd: '', busy: false, starting: false,
    sessionSync: new SessionSyncService({
      onEvent: event => { if (!win.isDestroyed()) win.webContents.send('sessions:synced', event) }
    })
  }
  windows.set(id, state)
  mainWindow ??= win
  win.webContents.on('render-process-gone', () => { void stopAgent(state) })
  win.webContents.on('did-start-navigation', (_e, _url, inPlace, main) => {
    if (main && !inPlace && (state.host || state.starting)) void stopAgent(state)
  })
  win.once('ready-to-show', () => {
    alignContent()
    win?.show()
  })
  win.on('resized', alignContent)
  win.on('maximize', () => win?.webContents.send('window:maximized', { maximized: true }))
  win.on('unmaximize', () => win?.webContents.send('window:maximized', { maximized: false }))
  win.on('close', (e) => {
    if (quitting || win !== mainWindow) return
    if (!getSettings().minimizeToTray) return
    e.preventDefault()
    win?.hide()
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(path.join(import.meta.dirname, '../renderer/index.html'))

  win.on('closed', () => {
    windows.delete(id)
    state.sessionSync.dispose()
    if (win === mainWindow) mainWindow = windows.values().next().value?.win ?? null
    void stopAgent(state)
  })
}

async function stopAgent(state: WindowState): Promise<void> {
  const {host: current, pendingPermissions} = state
  const revision = ++state.revision
  state.host = null
  state.starting = false
  if (current) state.busy = true
  for (const [id, resolve] of pendingPermissions) {
    pendingPermissions.delete(id)
    resolve({ decision: 'deny' })
  }
  try { if (current) await current.dispose() } finally {
    if (revision === state.revision) {
      state.sessionId = ''
      state.cwd = ''
      state.busy = false
      publishActivity()
    }
  }
}

function registerIpc(): void {
  ipcMain.handle('windows:open', (_event, initial?: SessionSummary) => {
    stateFor(_event)
    const current = initial && owner(initial.sessionId)
    if (current) focusWindow(current.win)
    else createWindow(initial)
  })
  ipcMain.handle('windows:initial', event => {
    const state = stateFor(event)
    const initial = state.initial
    state.initial = undefined
    return initial
  })
  ipcMain.handle('windows:list', event => activity(stateFor(event)))
  ipcMain.handle('preflight:get', () => buildPreflight())

  // ---------- M4：应用设置 / 通知 / 诊断中心 ----------
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:resolveNewPermission', async () => resolveNewPermission(await getClaudeHome()))
  ipcMain.handle('settings:set', (_event, patch: Partial<AppSettings>) => {
    const prev = getSettings()
    const next = updateSettings(patch)
    if (prev.permissionStrategy !== next.permissionStrategy ||
        prev.fixedPermissionMode !== next.fixedPermissionMode ||
        prev.lastPermissionMode !== next.lastPermissionMode) {
      broadcast('settings:permissionPreferencesChanged', next)
    }
    return next
  })

  // 自动更新（electron-updater）：状态由主进程广播 'updater:state'
  ipcMain.handle('updater:state', () => getUpdateState())
  ipcMain.handle('updater:check', () => checkForUpdates())
  ipcMain.handle('updater:download', () => downloadUpdate())
  ipcMain.handle('updater:install', () => installUpdate())
  ipcMain.handle('notify', (_event, payload: { title: string; body: string }) => {
    if (!getSettings().notifications) return
    if (!Notification.isSupported()) return
    const n = new Notification({ title: payload.title, body: payload.body })
    const {win} = stateFor(_event)
    n.on('click', () => focusWindow(win))
    n.show()
  })
  ipcMain.handle('diagnostics:get', async (): Promise<DiagnosticsSnapshot> =>
    buildDiagnostics(await getClaudeHome(), appSettingsPath())
  )
  ipcMain.handle('diagnostics:clear', () => clearDiagnostics())

  // Markdown 里的链接用系统浏览器打开，避免把应用窗口导航走
  ipcMain.handle('app:openExternal', async (_event, url: string) => {
    if (typeof url !== 'string') return
    if (!/^https?:\/\//i.test(url) && !/^mailto:/i.test(url)) return
    await shell.openExternal(url)
  })

  // 自绘标题栏的窗口控制（与 PI-Desktop 相同的 action 命名）
  ipcMain.handle('window:control', (_event, action: WindowControlAction) => {
    const win = stateFor(_event).win
    if (!win || win.isDestroyed()) return { maximized: false }
    switch (action) {
      case 'getState':
        break
      case 'minimize':
        win.minimize()
        break
      case 'toggleMaximize':
        if (win.isMaximized()) win.unmaximize()
        else win.maximize()
        break
      case 'close':
        win.close()
        break
      default:
        throw new Error(`unsupported window control action: ${String(action)}`)
    }
    return { maximized: win.isMaximized() }
  })

  ipcMain.handle('dialog:pickDirectory', async (_event) => {
    const win = stateFor(_event).win
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: '选择项目目录' })
      : await dialog.showOpenDialog({ properties: ['openDirectory'], title: '选择项目目录' })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  // ---------- 会话与项目（M1） ----------
  ipcMain.handle('sessions:list', async (_event, opts?: { limit?: number; offset?: number }): Promise<SessionListResult> =>
    listProjectSessions(opts)
  )

  registerCodeActions()

  // Ctrl+K 正文搜索：主进程索引一次返回所有命中（见 src/main/search.ts）
  ipcMain.handle('sessions:searchAll', (_event, query: string) => searchAllSessions(query))

  // 当前打开会话的外部文件同步：切换监听目标（null 取消）；事件走 sessions:synced
  ipcMain.handle(
    'sessions:watch',
    async (_event, ref: (SessionRef & { token?: number }) | null): Promise<void> => {
      const {sessionSync} = stateFor(_event)
      await sessionSync.setActive(ref ?? null)
    }
  )

  ipcMain.handle('sessions:saveHtml', async (event, title: string, html: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return null
    const name = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 90) || 'CC Go'
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: '导出离线 HTML', defaultPath: name + '.html',
      filters: [{ name: 'HTML', extensions: ['html'] }]
    })
    if (canceled || !filePath) return null
    if (path.extname(filePath).toLowerCase() !== '.html') throw new Error('请选择 .html 文件')
    await writeFile(filePath, html, 'utf8')
    return filePath
  })

  ipcMain.handle('sessions:messages', async (_event, ref: SessionRef): Promise<ChatItem[]> => {
    try {
      return await loadSessionItems(ref)
    } catch {
      return []
    }
  })

  // 历史会话「上一次用量状态」（从转录推导）：重开 CC Go / 打开历史会话时恢复状态行
  ipcMain.handle('sessions:usage', async (_event, ref: SessionRef): Promise<SessionUsage> => {
    try {
      return await loadSessionUsage(ref, getSettings().modelContextWindows ?? {})
    } catch {
      return {}
    }
  })

  // 会话级三档用量统计（最近请求 / 本轮 / 全会话）：顺序读完整条转录，按需（展开用量面板时）调用
  ipcMain.handle('sessions:usage-scopes', async (_event, ref: SessionRef): Promise<SessionUsageScopes> => {
    try {
      return await loadSessionUsageScopes(ref, getSettings().modelContextWindows ?? {})
    } catch {
      return {}
    }
  })

  ipcMain.handle(
    'sessions:rename',
    async (_event, ref: SessionRef & { title: string }): Promise<MutationResult> => {
      const res = await renameSessionTitle(ref)
      if (res.ok) notifySessionsChanged()
      return res
    }
  )

  ipcMain.handle(
    'sessions:fork',
    async (_event, ref: SessionRef & { title?: string; upToMessageId?: string }): Promise<ForkResult> => {
      const res = await forkSessionById(ref)
      if (res.ok) notifySessionsChanged()
      return res
    }
  )

  ipcMain.handle(
    'sessions:archive',
    async (_event, ref: SessionRef & { archived: boolean }): Promise<MutationResult> => {
      const res = await setSessionArchived(ref)
      if (res.ok) notifySessionsChanged()
      return res
    }
  )

  ipcMain.handle('sessions:delete', async (_event, ref: SessionRef): Promise<SessionDeleteResult> => {
    const res = await guardedDelete<SessionDeleteResult>([ref.sessionId], [], () => deleteSessionById(ref, {
      backupDir: path.join(app.getPath('userData'), 'backups')
    }), { ok: false, error: '会话已被窗口占用，请先停止并切走' })
    if (res.ok) notifySessionsChanged()
    return res
  })

  // 已删除会话的备份列表 + 一键恢复（设置 → 路径与数据 → 已删除的会话）
  ipcMain.handle('sessions:deleted', async (): Promise<DeletedSessionBackup[]> =>
    listDeletedSessionBackups(path.join(app.getPath('userData'), 'backups'))
  )
  ipcMain.handle(
    'sessions:restoreDeleted',
    async (_event, name: string): Promise<SessionRestoreResult> => {
      const res = await restoreDeletedSessionBackup(path.join(app.getPath('userData'), 'backups'), name)
      if (res.ok) notifySessionsChanged()
      return res
    }
  )

  ipcMain.handle('sessions:deleteProject', async (_event, ref: { cwd: string }) => {
    const res = await guardedDelete([], [ref.cwd], () => deleteProjectByCwd(ref?.cwd ?? '', {
      backupDir: path.join(app.getPath('userData'), 'backups')
    }), { ok: false, error: '会话已被窗口占用，请先停止并切走' })
    if (res.ok) notifySessionsChanged()
    return res
  })

  ipcMain.handle(
    'sessions:bulkArchive',
    async (_event, payload: { refs: SessionRef[]; archived: boolean }): Promise<BulkArchiveResult> => {
      const res = await bulkSetSessionArchived(payload?.refs ?? [], !!payload?.archived)
      if (res.done > 0) notifySessionsChanged()
      return res
    }
  )

  ipcMain.handle(
    'sessions:bulkDelete',
    async (_event, payload: { sessions: SessionRef[]; projects: string[] }): Promise<BulkDeleteResult> => {
      const ids = (payload?.sessions ?? []).map(s => s.sessionId)
      const dirs = payload?.projects ?? []
      const res = await guardedDelete<BulkDeleteResult>(ids, dirs, () => bulkDelete(
        { sessions: payload?.sessions ?? [], projects: payload?.projects ?? [] },
        { backupDir: path.join(app.getPath('userData'), 'backups') }
      ), { ok: false, done: 0, skipped: [], failed: [...ids,...dirs].map(id => ({id,ok:false,error:'存在窗口占用的会话，未删除'})) })
      if (res.done > 0) notifySessionsChanged()
      return res
    }
  )

  // 打开文件夹（项目右键「打开文件夹」/ 编辑项目里的路径）
  const backupDir=path.join(app.getPath('userData'),'backups')
  ipcMain.handle('registry:list',()=>listRegistryBackups(backupDir))
  ipcMain.handle('registry:preview',(_,name:string)=>previewRegistry(backupDir,name))
  ipcMain.handle('registry:restore',async (_,keys:string[],version:string,name:string)=>{
    const backup=await restoreRegistry(keys,version,backupDir,name)
    notifySessionsChanged()
    return backup
  })
  ipcMain.handle('projects:scan',()=>scanProjects())
  ipcMain.handle('projects:clean',async (_,keys:string[],version:string)=>{
    const backup=await cleanProjects(keys,version,path.join(app.getPath('userData'),'backups'))
    notifySessionsChanged()
    return backup
  })
  ipcMain.handle('projects:record',async (_,ref:SessionRef)=>{
    try {
      const target=await recordPath(ref)
      if(ref.sessionId){
        const result=await shell.openPath(target)
        if(result) shell.showItemInFolder(target)
        return result ? '没有可用的关联程序，已在文件夹中定位记录' : ''
      }
      return await shell.openPath(target)
    } catch(err){ return String(err) }
  })

  ipcMain.handle('app:openPath', async (_event, target: string): Promise<MutationResult> => {
    try {
      // 首次备份之前目录可能不存在。仅为应用自己的备份目录创建路径（deleted-projects / deleted-sessions）。
      const backupRoot = path.join(app.getPath('userData'), 'backups')
      const backupDirs = [DELETED_PROJECTS_BACKUP_SUBDIR, DELETED_SESSIONS_BACKUP_SUBDIR].map((s) =>
        path.join(backupRoot, s)
      )
      if (backupDirs.includes(target)) await mkdir(target, { recursive: true })
      const err = await shell.openPath(target)
      return err ? { ok: false, error: err } : { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  // 复制到系统剪贴板（项目右键「复制项目名称 / 路径」）
  ipcMain.handle('app:copyText', async (_event, text: string): Promise<void> => {
    clipboard.writeText(String(text ?? ''))
  })

  // M3：子代理记录
  ipcMain.handle('sessions:subagents', async (_event, ref: SessionRef): Promise<string[]> =>
    listSubagentIds(ref)
  )

  ipcMain.handle(
    'sessions:subagentMessages',
    async (_event, ref: SessionRef & { agentId: string }): Promise<ChatItem[]> => {
      try {
        return await loadSubagentItems(ref)
      } catch {
        return []
      }
    }
  )

  ipcMain.handle('agent:start', async (_event, input: StartAgentInput) => {
    try {
      const state = stateFor(_event)
      if (state.starting || state.busy) throw new Error('当前窗口仍在执行任务')
      const revision = state.revision + 1
      await stopAgent(state)
      if (state.revision !== revision || state.win.isDestroyed()) throw new Error('窗口已切换')
      const {pendingPermissions, win} = state
      const existing = input.resume && owner(input.resume)
      if (existing) {
        focusWindow(existing.win)
        throw new Error('会话已在其他窗口打开，请在原窗口继续')
      }
      if (deleting.has(input.resume || '') || deleting.has(projectKey(input.cwd))) throw new Error('会话正在删除')
      state.starting = true
      state.sessionId = input.resume || ''
      state.cwd = input.cwd
      const next = new AgentHost({
        cwd: input.cwd,
        model: input.model,
        resume: input.resume,
        permissionMode: input.permissionMode,
        effort: input.effort,
        appVersion: app.getVersion(),
        executablePath: resolveClaudeExecutable(app.getAppPath(), process.resourcesPath),
        onEvent: (event) => {
          if (state.host !== next) return
          if (event.type === 'init' || event.type === 'conversation-reset') {
            const id = event.type === 'init' ? event.sessionId : event.newSessionId
            const existing = owner(id)
            if (existing && existing !== state) {
              void stopAgent(state)
              win.webContents.send('agent:event', {type:'closed',reason:'error'})
              return
            }
            state.sessionId = id
            publishActivity()
          }
          if (event.type === 'result') { state.busy = false; publishActivity() }
          recordEvent(event)
          if (!win.isDestroyed()) win.webContents.send('agent:event', event)
          if (event.type === 'closed') void stopAgent(state)
        },
        requestPermission: (prompt) =>
          new Promise<PermissionDecisionResult>((resolve) => {
            if (state.host !== next) return resolve({decision: 'deny'})
            const id = randomUUID()
            pendingPermissions.set(id, resolve)
            const suggestions = prompt.suggestions ?? []
            const byDest = new Map<string, { count: number; summary: string }>()
            for (const s of suggestions as Array<Record<string, unknown>>) {
              const dest = String(s.destination ?? 'session')
              const behavior = String(s.behavior ?? 'allow')
              const rules = (s.rules as Array<Record<string, unknown>> | undefined) ?? []
              const summary = rules.length
                ? `${behavior === 'allow' ? '允许' : '拒绝'} ${rules
                    .map((r) => String(r.toolName ?? '').slice(0, 40))
                    .join(', ')}`
                : String(s.type ?? 'rule') === 'setMode'
                  ? `切换到 ${String(s.mode ?? '?')}（该范围后续不再逐次询问）`
                  : `${behavior === 'allow' ? '允许' : '拒绝'}（${String(s.type ?? 'rule')}）`
              const cur = byDest.get(dest)
              if (cur) {
                cur.count += 1
                if (!cur.summary.includes(summary)) cur.summary += `；${summary}`
              } else {
                byDest.set(dest, { count: 1, summary })
              }
            }
            const payload: PermissionRequestPayload = {
              id,
              toolName: prompt.toolName,
              input: prompt.input,
              hasSuggestions: suggestions.length > 0,
              destinations: [...byDest.entries()].map(([destination, v]) => ({
                destination: destination as PermissionRequestPayload['destinations'][number]['destination'],
                count: v.count,
                summary: v.summary
              }))
            }
            if (!win.isDestroyed()) {
              publishActivity()
              win.webContents.send('permission:request', payload)
            } else {
              pendingPermissions.delete(id)
              resolve({ decision: 'deny' })
            }
          })
      })
      state.host = next
      next.start()
      state.starting = false
      publishActivity()
      return { ok: true }
    } catch (err) {
      const state = windows.get(_event.sender.id)
      if (state?.starting) void stopAgent(state)
      return { ok: false, error: (err as Error).message }
    }
  })

  ipcMain.handle('agent:send', (_event, input: OutgoingMessage) => {
    try {
      const {host} = stateFor(_event)
      if (!host) throw new Error('尚未启动会话')
      const state = stateFor(_event)
      const prior = state.busy
      state.busy = true
      try { host.send(input) } catch (error) { state.busy = prior; throw error }
      publishActivity()
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  ipcMain.handle('agent:setPermissionMode', async (_event, mode: PermissionModeName): Promise<MutationResult> => {
    try {
      const {host} = stateFor(_event)
      if (!host) throw new Error('尚未启动会话')
      await host.setPermissionMode(mode)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  ipcMain.handle('agent:setModel', async (_event, model: string): Promise<MutationResult> => {
    try {
      const {host} = stateFor(_event)
      if (!host) throw new Error('尚未启动会话')
      await host.setModel(model)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  ipcMain.handle('agent:setEffort', async (_event, effort: EffortLevelName): Promise<MutationResult> => {
    try {
      const {host} = stateFor(_event)
      if (!host) throw new Error('尚未启动会话')
      await host.setEffort(effort)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  ipcMain.handle('files:search', async (_event, input: FileSearchInput): Promise<string[]> => {
    try {
      return await searchFiles(input.cwd, input.query, input.limit ?? 60)
    } catch {
      return []
    }
  })

  ipcMain.handle('dialog:pickAttachments', async (_event): Promise<AttachmentPayload[]> => {
    const win = stateFor(_event).win
    const filters = [{ name: '图片 / PDF', extensions: ATTACHMENT_EXTS.map((e) => e.replace('.', '')) }]
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: '选择图片或 PDF',
          properties: ['openFile', 'multiSelections'],
          filters
        })
      : await dialog.showOpenDialog({
          title: '选择图片或 PDF',
          properties: ['openFile', 'multiSelections'],
          filters
        })
    if (result.canceled) return []
    const out: AttachmentPayload[] = []
    for (const file of result.filePaths) {
      const res = await readAttachment(file)
      if (!('error' in res)) out.push(res)
    }
    return out
  })

  ipcMain.handle('agent:interrupt', async event => {
    await stateFor(event).host?.interrupt()
  })

  ipcMain.handle('agent:stop', async event => {
    await stopAgent(stateFor(event))
  })

  ipcMain.handle(
    'permission:answer',
    (_event, payload: { id: string; decision: PermissionDecision; destination?: string }) => {
      const {pendingPermissions} = stateFor(_event)
      const resolve = pendingPermissions.get(payload.id)
      if (!resolve) return
      pendingPermissions.delete(payload.id)
      publishActivity()
      resolve({
        decision: payload.decision,
        ...(payload.destination
          ? { destination: payload.destination as PermissionDecisionResult['destination'] }
          : {})
      })
    }
  )
}

/**
 * 单实例限制：打包版只允许运行一个 CC Go。
 * 第二个进程拿不到锁 → 立即退出（不创建窗口/托盘/IPC）；已有实例收到 second-instance 后把窗口抬到前台。
 * 开发模式（`npm run dev` / 直接用 electron 跑源码）不加锁，免得挡住自动化自检。
 */
const singleInstanceOk = app.isPackaged ? app.requestSingleInstanceLock() : true
if (!singleInstanceOk) {
  app.quit()
} else if (app.isPackaged) {
  let notifying=false
  app.on('second-instance', () => {
    showMainWindow()
    if(notifying || !mainWindow) return
    notifying=true
    void dialog.showMessageBox(mainWindow,{
      type:'info', title:'CC Go', message:'CC Go 已在运行',
      detail:'已切换到现有窗口。一次只能运行一个 CC Go 实例。', buttons:['知道了']
    }).finally(()=>{notifying=false})
  })
}

app.whenReady().then(async () => {
  if (!singleInstanceOk) return
  applyThemeSource(getSettings())
  searchRefreshRunner = createSearchIndexRefresher()
  registerIpc()
  createWindow()
  createTray()
  // 启动后后台预热 / 刷新正文搜索索引（防抖任务，不阻塞窗口创建）
  scheduleSearchIndexRefresh(0)
  // 自动更新：状态变化广播给窗口；启动时按设置延迟自动检查
  onUpdateState((s) => {
    broadcast('updater:state', s)
  })
  initUpdater({ autoCheck: getSettings().autoCheckUpdates })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
  try {
    const home = await resolveClaudeHome()
    claudeHomeCache = home
    projectsWatcher = watchProjects(path.join(home, 'projects'), onProjectsChanged)
  } catch {
    projectsWatcher = null
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  quitting = true
  projectsWatcher?.dispose()
  for (const state of windows.values()) { state.sessionSync.dispose(); void stopAgent(state) }
  searchRefreshRunner?.cancel()
  searchRefreshRunner = null
  tray?.destroy()
  tray = null
})
