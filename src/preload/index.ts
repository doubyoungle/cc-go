import { contextBridge, ipcRenderer } from 'electron'
import type {
  AgentEvent,
  CcApi,
  ChatItem,
  ForkResult,
  MutationResult,
  PermissionDecision,
  PermissionRequestPayload,
  PreflightSnapshot,
  SessionListResult,
  SessionRef,
  StartAgentInput
} from '../shared/types'

const api: CcApi = {
  getPreflight: () => ipcRenderer.invoke('preflight:get'),
  pickDirectory: () => ipcRenderer.invoke('dialog:pickDirectory'),

  // 会话与项目
  listSessions: (opts?: { limit?: number; offset?: number }): Promise<SessionListResult> =>
    ipcRenderer.invoke('sessions:list', opts),
  loadMessages: (ref: SessionRef): Promise<ChatItem[]> => ipcRenderer.invoke('sessions:messages', ref),
  renameSession: (ref: SessionRef & { title: string }): Promise<MutationResult> =>
    ipcRenderer.invoke('sessions:rename', ref),
  forkSession: (ref: SessionRef & { title?: string }): Promise<ForkResult> =>
    ipcRenderer.invoke('sessions:fork', ref),
  setArchived: (ref: SessionRef & { archived: boolean }): Promise<MutationResult> =>
    ipcRenderer.invoke('sessions:archive', ref),
  deleteSession: (ref: SessionRef): Promise<MutationResult> => ipcRenderer.invoke('sessions:delete', ref),
  onSessionsChanged: (cb: () => void) => {
    const listener = (): void => cb()
    ipcRenderer.on('sessions:changed', listener)
    return () => ipcRenderer.removeListener('sessions:changed', listener)
  },

  // 会话执行
  startAgent: (input: StartAgentInput): Promise<MutationResult> => ipcRenderer.invoke('agent:start', input),
  sendPrompt: (text: string): Promise<MutationResult> => ipcRenderer.invoke('agent:send', text),
  interrupt: () => ipcRenderer.invoke('agent:interrupt'),
  stopAgent: () => ipcRenderer.invoke('agent:stop'),
  answerPermission: (id: string, decision: PermissionDecision) =>
    ipcRenderer.invoke('permission:answer', { id, decision }),
  onAgentEvent: (cb: (event: AgentEvent) => void) => {
    const listener = (_event: unknown, payload: AgentEvent): void => cb(payload)
    ipcRenderer.on('agent:event', listener)
    return () => ipcRenderer.removeListener('agent:event', listener)
  },
  onPermissionRequest: (cb: (req: PermissionRequestPayload) => void) => {
    const listener = (_event: unknown, payload: PermissionRequestPayload): void => cb(payload)
    ipcRenderer.on('permission:request', listener)
    return () => ipcRenderer.removeListener('permission:request', listener)
  }
}

contextBridge.exposeInMainWorld('cc', api)
