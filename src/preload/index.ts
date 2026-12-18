import { contextBridge, ipcRenderer } from 'electron'
import type {
  AgentEvent,
  CcApi,
  PermissionDecision,
  PermissionRequestPayload,
  StartAgentInput
} from '../shared/types'

const api: CcApi = {
  getPreflight: () => ipcRenderer.invoke('preflight:get'),
  pickDirectory: () => ipcRenderer.invoke('dialog:pickDirectory'),
  startAgent: (input: StartAgentInput) => ipcRenderer.invoke('agent:start', input),
  sendPrompt: (text: string) => ipcRenderer.invoke('agent:send', text),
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
