import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { AgentHost, type PermissionDecisionResult } from './agent'
import { buildPreflight } from './preflight'
import type {
  AttachmentPayload,
  ChatItem,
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
  SessionRef,
  StartAgentInput,
  WindowControlAction
} from '../shared/types'
import { resolveClaudeHome } from './config'
import { ATTACHMENT_EXTS, readAttachment, searchFiles } from './files'
import {
  deleteSessionById,
  forkSessionById,
  listProjectSessions,
  loadSessionItems,
  listSubagentIds,
  loadSubagentItems,
  renameSessionTitle,
  setSessionArchived,
  watchProjects
} from './sessions'

let mainWindow: BrowserWindow | null = null
let host: AgentHost | null = null
const pendingPermissions = new Map<string, (result: PermissionDecisionResult) => void>()

let projectsWatcher: { dispose: () => void } | null = null

function notifySessionsChanged(): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('sessions:changed')
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 920,
    minHeight: 620,
    title: 'CC Desktop',
    backgroundColor: '#0f1115',
    show: false,
    // 仿 PI-Desktop：无系统标题栏，标题栏由渲染层自绘（含拖拽区与窗口按钮）
    frame: false,
    autoHideMenuBar: true,
    ...(process.platform === 'win32' ? { thickFrame: false } : {}),
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.mjs'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.on('maximize', () => mainWindow?.webContents.send('window:maximized', { maximized: true }))
  mainWindow.on('unmaximize', () => mainWindow?.webContents.send('window:maximized', { maximized: false }))

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void mainWindow.loadURL(devUrl)
  else void mainWindow.loadFile(path.join(import.meta.dirname, '../renderer/index.html'))

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

async function stopAgent(): Promise<void> {
  const current = host
  host = null
  for (const [id, resolve] of pendingPermissions) {
    pendingPermissions.delete(id)
    resolve({ decision: 'deny' })
  }
  if (current) await current.dispose()
}

function registerIpc(): void {
  ipcMain.handle('preflight:get', () => buildPreflight())

  // 自绘标题栏的窗口控制（与 PI-Desktop 相同的 action 命名）
  ipcMain.handle('window:control', (_event, action: WindowControlAction) => {
    const win = mainWindow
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

  ipcMain.handle('dialog:pickDirectory', async () => {
    const win = mainWindow
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: '选择项目目录' })
      : await dialog.showOpenDialog({ properties: ['openDirectory'], title: '选择项目目录' })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  // ---------- 会话与项目（M1） ----------
  ipcMain.handle('sessions:list', async (_event, opts?: { limit?: number; offset?: number }): Promise<SessionListResult> =>
    listProjectSessions(opts)
  )

  ipcMain.handle('sessions:messages', async (_event, ref: SessionRef): Promise<ChatItem[]> => {
    try {
      return await loadSessionItems(ref)
    } catch {
      return []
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
    async (_event, ref: SessionRef & { title?: string }): Promise<ForkResult> => {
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

  ipcMain.handle('sessions:delete', async (_event, ref: SessionRef): Promise<MutationResult> => {
    const res = await deleteSessionById(ref)
    if (res.ok) notifySessionsChanged()
    return res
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
      await stopAgent()
      const next = new AgentHost({
        cwd: input.cwd,
        model: input.model,
        resume: input.resume,
        permissionMode: input.permissionMode,
        effort: input.effort,
        appVersion: app.getVersion(),
        onEvent: (event) => {
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('agent:event', event)
        },
        requestPermission: (prompt) =>
          new Promise<PermissionDecisionResult>((resolve) => {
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
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('permission:request', payload)
            } else {
              pendingPermissions.delete(id)
              resolve({ decision: 'deny' })
            }
          })
      })
      host = next
      next.start()
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  ipcMain.handle('agent:send', (_event, input: OutgoingMessage) => {
    try {
      if (!host) throw new Error('尚未启动会话')
      host.send(input)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  ipcMain.handle('agent:setPermissionMode', async (_event, mode: PermissionModeName): Promise<MutationResult> => {
    try {
      if (!host) throw new Error('尚未启动会话')
      await host.setPermissionMode(mode)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  ipcMain.handle('agent:setModel', async (_event, model: string): Promise<MutationResult> => {
    try {
      if (!host) throw new Error('尚未启动会话')
      await host.setModel(model)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  ipcMain.handle('agent:setEffort', async (_event, effort: EffortLevelName): Promise<MutationResult> => {
    try {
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

  ipcMain.handle('dialog:pickAttachments', async (): Promise<AttachmentPayload[]> => {
    const win = mainWindow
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

  ipcMain.handle('agent:interrupt', async () => {
    await host?.interrupt()
  })

  ipcMain.handle('agent:stop', async () => {
    await stopAgent()
  })

  ipcMain.handle(
    'permission:answer',
    (_event, payload: { id: string; decision: PermissionDecision; destination?: string }) => {
      const resolve = pendingPermissions.get(payload.id)
      if (!resolve) return
      pendingPermissions.delete(payload.id)
      resolve({
        decision: payload.decision,
        ...(payload.destination
          ? { destination: payload.destination as PermissionDecisionResult['destination'] }
          : {})
      })
    }
  )
}

app.whenReady().then(async () => {
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
  try {
    const home = await resolveClaudeHome()
    projectsWatcher = watchProjects(path.join(home, 'projects'), notifySessionsChanged)
  } catch {
    projectsWatcher = null
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  projectsWatcher?.dispose()
  void stopAgent()
})
