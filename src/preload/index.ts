import { contextBridge, ipcRenderer } from 'electron'
import type {
  AppSettings,
  ParallelActivity,
  AgentEvent,
  AttachmentPayload,
  BulkArchiveResult,
  BulkDeleteResult,
  CcApi,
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
  SessionRestoreResult,
  SessionSyncEvent,
  SessionUsage,
  SessionUsageScopes,
  StartAgentInput,
  WindowControlAction,
  DiagnosticsSnapshot,
  MenuAction
} from '../shared/types'

const api: CcApi = {
  windowSlot: Number(process.argv.find(v => v.startsWith('--cc-window-slot='))?.split('=')[1]) || 0,
  newWindow: ref => ipcRenderer.invoke('windows:open', ref),
  initialSession: () => ipcRenderer.invoke('windows:initial'),
  onParallel: cb => {
    let fresh = true
    const listen = (_event: Electron.IpcRendererEvent, next: ParallelActivity[]) => { fresh = false; cb(next) }
    ipcRenderer.on('windows:activity', listen)
    void ipcRenderer.invoke('windows:list').then(rows => { if (fresh) cb(rows) })
    return () => { fresh = false; ipcRenderer.removeListener('windows:activity', listen) }
  },
  getPreflight: () => ipcRenderer.invoke('preflight:get'),
  pickDirectory: () => ipcRenderer.invoke('dialog:pickDirectory'),

  // 会话与项目
  listSessions: (opts?: { limit?: number; offset?: number }): Promise<SessionListResult> =>
    ipcRenderer.invoke('sessions:list', opts),
  searchSessions: (query: string) => ipcRenderer.invoke('sessions:searchAll', query),
  saveCode: (language, code) => ipcRenderer.invoke('code:save', language, code),
  openSource: (file, editor) => ipcRenderer.invoke('code:open', file, editor),
  saveConversation: (title, html) => ipcRenderer.invoke('sessions:saveHtml', title, html),
  loadMessages: (ref: SessionRef): Promise<ChatItem[]> => ipcRenderer.invoke('sessions:messages', ref),
  watchSession: (ref: (SessionRef & { token?: number }) | null): Promise<void> =>
    ipcRenderer.invoke('sessions:watch', ref),
  onSessionSynced: (cb: (event: SessionSyncEvent) => void) => {
    const listener = (_event: unknown, payload: SessionSyncEvent): void => cb(payload)
    ipcRenderer.on('sessions:synced', listener)
    return () => ipcRenderer.removeListener('sessions:synced', listener)
  },
  loadUsage: (ref: SessionRef): Promise<SessionUsage> => ipcRenderer.invoke('sessions:usage', ref),
  loadUsageScopes: (ref: SessionRef): Promise<SessionUsageScopes> =>
    ipcRenderer.invoke('sessions:usage-scopes', ref),
  renameSession: (ref: SessionRef & { title: string }): Promise<MutationResult> =>
    ipcRenderer.invoke('sessions:rename', ref),
  forkSession: (ref: SessionRef & { title?: string; upToMessageId?: string }): Promise<ForkResult> =>
    ipcRenderer.invoke('sessions:fork', ref),
  setArchived: (ref: SessionRef & { archived: boolean }): Promise<MutationResult> =>
    ipcRenderer.invoke('sessions:archive', ref),
  bulkSetArchived: (payload: { refs: SessionRef[]; archived: boolean }): Promise<BulkArchiveResult> =>
    ipcRenderer.invoke('sessions:bulkArchive', payload),
  bulkDelete: (payload: { sessions: SessionRef[]; projects: string[] }): Promise<BulkDeleteResult> =>
    ipcRenderer.invoke('sessions:bulkDelete', payload),
  deleteSession: (ref: SessionRef): Promise<SessionDeleteResult> => ipcRenderer.invoke('sessions:delete', ref),
  deleteProject: (ref: { cwd: string }): Promise<MutationResult> =>
    ipcRenderer.invoke('sessions:deleteProject', ref),
  deletedSessions: (): Promise<DeletedSessionBackup[]> => ipcRenderer.invoke('sessions:deleted'),
  restoreDeletedSession: (name: string): Promise<SessionRestoreResult> =>
    ipcRenderer.invoke('sessions:restoreDeleted', name),
  registryBackups: () => ipcRenderer.invoke('registry:list'),
  previewRegistry: (name:string) => ipcRenderer.invoke('registry:preview',name),
  restoreRegistry: (keys:string[],version:string,name:string) => ipcRenderer.invoke('registry:restore',keys,version,name),
  scanProjects: () => ipcRenderer.invoke('projects:scan'),
  cleanProjects: (keys:string[], version:string) => ipcRenderer.invoke('projects:clean',keys,version),
  openRecord: (ref:SessionRef) => ipcRenderer.invoke('projects:record',ref),
  openPath: (target: string): Promise<MutationResult> => ipcRenderer.invoke('app:openPath', target),
  copyText: (text: string): Promise<void> => ipcRenderer.invoke('app:copyText', text),
  onSessionsChanged: (cb: () => void) => {
    const listener = (): void => cb()
    ipcRenderer.on('sessions:changed', listener)
    return () => ipcRenderer.removeListener('sessions:changed', listener)
  },

  // 会话执行
  startAgent: (input: StartAgentInput): Promise<MutationResult> => ipcRenderer.invoke('agent:start', input),
  sendPrompt: (input: OutgoingMessage): Promise<MutationResult> => ipcRenderer.invoke('agent:send', input),
  interrupt: () => ipcRenderer.invoke('agent:interrupt'),
  stopAgent: () => ipcRenderer.invoke('agent:stop'),
  setPermissionMode: (mode: PermissionModeName): Promise<MutationResult> =>
    ipcRenderer.invoke('agent:setPermissionMode', mode),
  setModel: (model: string): Promise<MutationResult> => ipcRenderer.invoke('agent:setModel', model),
  setEffort: (effort: EffortLevelName): Promise<MutationResult> => ipcRenderer.invoke('agent:setEffort', effort),
  searchFiles: (input: FileSearchInput): Promise<string[]> => ipcRenderer.invoke('files:search', input),
  pickAttachments: (): Promise<AttachmentPayload[]> => ipcRenderer.invoke('dialog:pickAttachments'),
  answerPermission: (
    id: string,
    decision: PermissionDecision,
    destination?: PermissionDestination
  ) => ipcRenderer.invoke('permission:answer', { id, decision, destination }),
  onAgentEvent: (cb: (event: AgentEvent) => void) => {
    const listener = (_event: unknown, payload: AgentEvent): void => cb(payload)
    ipcRenderer.on('agent:event', listener)
    return () => ipcRenderer.removeListener('agent:event', listener)
  },
  onPermissionRequest: (cb: (req: PermissionRequestPayload) => void) => {
    const listener = (_event: unknown, payload: PermissionRequestPayload): void => cb(payload)
    ipcRenderer.on('permission:request', listener)
    return () => ipcRenderer.removeListener('permission:request', listener)
  },
  listSubagents: (ref: SessionRef): Promise<string[]> => ipcRenderer.invoke('sessions:subagents', ref),
  loadSubagentMessages: (ref: SessionRef & { agentId: string }): Promise<ChatItem[]> =>
    ipcRenderer.invoke('sessions:subagentMessages', ref),

  // 自绘标题栏
  platform: process.platform,
  windowControl: (action: WindowControlAction): Promise<{ maximized: boolean }> =>
    ipcRenderer.invoke('window:control', action),
  onWindowMaximized: (cb: (state: { maximized: boolean }) => void) => {
    const listener = (_event: unknown, payload: { maximized: boolean }): void => cb(payload)
    ipcRenderer.on('window:maximized', listener)
    return () => ipcRenderer.removeListener('window:maximized', listener)
  },

  // M4：应用设置 / 通知 / 诊断中心
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  resolveNewPermission: () => ipcRenderer.invoke('settings:resolveNewPermission'),
  onPermissionPreferencesChanged: cb => {
    const listen = (_event: Electron.IpcRendererEvent, settings: AppSettings) => cb(settings)
    ipcRenderer.on('settings:permissionPreferencesChanged', listen)
    return () => ipcRenderer.removeListener('settings:permissionPreferencesChanged', listen)
  },
  setSettings: (patch: Partial<AppSettings>): Promise<AppSettings> => ipcRenderer.invoke('settings:set', patch),
  notify: (payload: { title: string; body: string }): Promise<void> => ipcRenderer.invoke('notify', payload),
  getDiagnostics: (): Promise<DiagnosticsSnapshot> => ipcRenderer.invoke('diagnostics:get'),
  clearDiagnostics: (): Promise<void> => ipcRenderer.invoke('diagnostics:clear'),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('app:openExternal', url),

  // 自动更新（electron-updater）
  getUpdateState: () => ipcRenderer.invoke('updater:state'),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  onUpdateState: (cb) => {
    const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload)
    ipcRenderer.on('updater:state', listener)
    return () => ipcRenderer.removeListener('updater:state', listener)
  },
  onMenuAction: (cb: (action: MenuAction) => void) => {
    const listener = (_event: unknown, payload: MenuAction): void => cb(payload)
    ipcRenderer.on('menu:action', listener)
    return () => ipcRenderer.removeListener('menu:action', listener)
  }
}

contextBridge.exposeInMainWorld('cc', api)
