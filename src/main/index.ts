import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { AgentHost } from './agent'
import { buildPreflight } from './preflight'
import type {
  ChatItem,
  ForkResult,
  MutationResult,
  PermissionDecision,
  PermissionRequestPayload,
  SessionListResult,
  SessionRef,
  StartAgentInput
} from '../shared/types'
import { resolveClaudeHome } from './config'
import {
  deleteSessionById,
  forkSessionById,
  listProjectSessions,
  loadSessionItems,
  renameSessionTitle,
  setSessionArchived,
  watchProjects
} from './sessions'

let mainWindow: BrowserWindow | null = null
let host: AgentHost | null = null
const pendingPermissions = new Map<string, (decision: PermissionDecision) => void>()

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
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.mjs'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())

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
    resolve('deny')
  }
  if (current) await current.dispose()
}

function registerIpc(): void {
  ipcMain.handle('preflight:get', () => buildPreflight())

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

  ipcMain.handle('agent:start', async (_event, input: StartAgentInput) => {
    try {
      await stopAgent()
      const next = new AgentHost({
        cwd: input.cwd,
        model: input.model,
        resume: input.resume,
        permissionMode: input.permissionMode,
        appVersion: app.getVersion(),
        onEvent: (event) => {
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('agent:event', event)
        },
        requestPermission: (prompt) =>
          new Promise<PermissionDecision>((resolve) => {
            const id = randomUUID()
            pendingPermissions.set(id, resolve)
            const payload: PermissionRequestPayload = {
              id,
              toolName: prompt.toolName,
              input: prompt.input,
              hasSuggestions: Boolean(prompt.suggestions?.length)
            }
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('permission:request', payload)
            } else {
              pendingPermissions.delete(id)
              resolve('deny')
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

  ipcMain.handle('agent:send', (_event, text: string) => {
    try {
      if (!host) throw new Error('尚未启动会话')
      host.send(text)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  ipcMain.handle('agent:interrupt', async () => {
    await host?.interrupt()
  })

  ipcMain.handle('agent:stop', async () => {
    await stopAgent()
  })

  ipcMain.handle('permission:answer', (_event, payload: { id: string; decision: PermissionDecision }) => {
    const resolve = pendingPermissions.get(payload.id)
    if (!resolve) return
    pendingPermissions.delete(payload.id)
    resolve(payload.decision)
  })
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
