/**
 * M4：诊断中心的环形缓冲（最近结构性事件 / stderr 原文 / API 错误）。
 * 纯内存，退出即清空；不写盘，避免把用户内容落到应用目录。
 */
import { app } from 'electron'
import type { AgentEvent, DiagnosticsEntry, DiagnosticsSnapshot } from '../shared/types'

const MAX_EVENTS = 200
const MAX_STDERR = 60
const MAX_ERRORS = 20

const events: DiagnosticsEntry[] = []
const stderr: DiagnosticsEntry[] = []
const apiErrors: DiagnosticsEntry[] = []
let currentSessionId = ''

const now = (): string => new Date().toISOString()

function push(list: DiagnosticsEntry[], entry: DiagnosticsEntry, max: number): void {
  list.push(entry)
  if (list.length > max) list.splice(0, list.length - max)
}

export function setDiagnosticsSession(id: string): void {
  currentSessionId = id
}

function summarize(ev: AgentEvent): string {
  switch (ev.type) {
    case 'init':
      return `session=${ev.sessionId} model=${ev.model ?? '?'} mode=${ev.permissionMode ?? '?'} cli=${ev.cliVersion ?? '?'} tools=${ev.tools.length} commands=${ev.slashCommands.length}`
    case 'tool-use':
      return `${ev.name} ${JSON.stringify(ev.input).slice(0, 240)}${ev.parentToolUseId ? ` (subagent of ${ev.parentToolUseId})` : ''}`
    case 'tool-result':
      return `${ev.id} ok=${ev.ok} ${ev.preview.replace(/\s+/g, ' ').slice(0, 200)}`
    case 'notice':
      return `[${ev.level}] ${ev.text}`
    case 'ignored-event':
      return `unknown event types: ${ev.types.join(', ')}`
    case 'stderr':
      return ev.text.trim().slice(0, 400)
    case 'subagent-text':
      return `subagent(${ev.parentToolUseId}) ${ev.text.slice(0, 160)}`
    case 'result':
      return `subtype=${ev.subtype} isError=${ev.isError} durationMs=${ev.durationMs ?? '?'} costUsd=${ev.costUsd ?? '?'} turns=${ev.numTurns ?? '?'}${ev.text ? ` text=${ev.text.slice(0, 160)}` : ''}`
    case 'closed':
      return `reason=${ev.reason}`
    case 'mode-changed':
      return `permissionMode=${ev.permissionMode}`
    case 'model-changed':
      return `model=${ev.model}`
    case 'effort-changed':
      return `effort=${ev.effort}`
    default:
      return ev.type
  }
}

export function recordEvent(ev: AgentEvent): void {
  // 流式 delta 太密，不进事件环（只记结构性事件）
  if (ev.type === 'text-delta' || ev.type === 'thinking-delta') return
  const at = now()
  if (ev.type === 'init') setDiagnosticsSession(ev.sessionId)
  push(events, { at, kind: ev.type, text: summarize(ev) }, MAX_EVENTS)
  if (ev.type === 'stderr') {
    for (const line of ev.text.split(/\r?\n/)) {
      if (line.trim()) push(stderr, { at, kind: 'stderr', text: line.trim() }, MAX_STDERR)
    }
  }
  if (ev.type === 'notice' && ev.level === 'error') {
    push(apiErrors, { at, kind: 'notice', text: ev.text }, MAX_ERRORS)
  }
  if (ev.type === 'result' && ev.isError) {
    push(apiErrors, { at, kind: 'result', text: summarize(ev) }, MAX_ERRORS)
  }
}

export function clearDiagnostics(): void {
  events.length = 0
  stderr.length = 0
  apiErrors.length = 0
}

export function buildDiagnostics(claudeHome: string, settingsPath: string): DiagnosticsSnapshot {
  return {
    at: now(),
    appVersion: app.getVersion(),
    electron: process.versions.electron ?? '?',
    chrome: process.versions.chrome ?? '?',
    node: process.versions.node,
    platform: `${process.platform} ${process.arch}`,
    claudeHome,
    settingsPath,
    sessionId: currentSessionId,
    stderr: [...stderr],
    apiErrors: [...apiErrors],
    events: [...events]
  }
}
