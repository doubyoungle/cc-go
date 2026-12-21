/**
 * 诊断中心（仿 PLAN §4.7 / §10.5 的轻量替代 + M5 移入的环境预检）。
 * 展示环境版本、预检结果、最近结构性事件、stderr 原文、API 错误；支持一键复制诊断报告与 `claude --resume` 命令。
 */
import { useCallback, useEffect, useState } from 'react'
import type { DiagnosticsEntry, DiagnosticsSnapshot, PreflightSnapshot } from '../../shared/types'
import { PreflightView } from './PreflightView'
import { T } from './i18n'

export interface DiagnosticsProps {
  open: boolean
  /** 当前活动会话（优先于主进程记录的最近会话） */
  sessionId?: string
  preflight: PreflightSnapshot | null
  preflightError: string | null
  onReloadPreflight: () => void
  onClose: () => void
}

type Tab = 'events' | 'stderr' | 'errors' | 'preflight'

function buildReport(s: DiagnosticsSnapshot, resumeId: string): string {
  const lines: string[] = []
  lines.push(T('## CC Go 诊断报告'))
  lines.push(T('时间: {at}', { at: s.at }))
  lines.push(
    T('版本: CC Go {appVersion} · Electron {electron} · Chrome {chrome} · Node {node}', {
      appVersion: s.appVersion,
      electron: s.electron,
      chrome: s.chrome,
      node: s.node
    })
  )
  lines.push(T('平台: {platform}', { platform: s.platform }))
  lines.push(T('claude 目录: {path}', { path: s.claudeHome || T('(未知)') }))
  lines.push(T('应用设置文件: {path}', { path: s.settingsPath }))
  lines.push(T('会话: {id}', { id: resumeId || s.sessionId || T('(尚未创建)') }))
  lines.push('')
  lines.push(T('### 最近 API 错误（{n}）', { n: s.apiErrors.length }))
  for (const e of s.apiErrors) lines.push(`${e.at} [${e.kind}] ${e.text}`)
  lines.push('')
  lines.push(T('### stderr（{n}）', { n: s.stderr.length }))
  for (const e of s.stderr) lines.push(`${e.at} ${e.text}`)
  lines.push('')
  lines.push(T('### 最近事件（{n}）', { n: s.events.length }))
  for (const e of s.events) lines.push(`${e.at} [${e.kind}] ${e.text}`)
  return lines.join('\n')
}

export function Diagnostics({
  open,
  sessionId,
  preflight,
  preflightError,
  onReloadPreflight,
  onClose
}: DiagnosticsProps): React.JSX.Element | null {
  const [snap, setSnap] = useState<DiagnosticsSnapshot | null>(null)
  const [tab, setTab] = useState<Tab>('events')
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState('')

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      setSnap(await window.cc.getDiagnostics())
    } catch (err) {
      setStatus(T('读取诊断信息失败：{message}', { message: (err as Error).message }))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) void load()
  }, [open, load])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const resumeId = sessionId || snap?.sessionId || ''
  const resumeCmd = resumeId ? `claude --resume ${resumeId}` : ''

  const copy = async (text: string, label: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      setStatus(T('已复制{label}', { label }))
    } catch {
      setStatus(T('复制{label}失败（剪贴板不可用）', { label }))
    }
  }

  const clearAll = async (): Promise<void> => {
    await window.cc.clearDiagnostics()
    await load()
    setStatus(T('已清空缓冲'))
  }

  const list: DiagnosticsEntry[] = snap
    ? tab === 'events'
      ? snap.events
      : tab === 'stderr'
        ? snap.stderr
        : tab === 'errors'
          ? snap.apiErrors
          : []
    : []

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal modal-diag" role="dialog" aria-modal="true" aria-label={T('诊断中心')}>
        <div className="diag-head">
          <h2>{T('诊断中心')}</h2>
          <button onClick={onClose} title={T('关闭 (Esc)')}>
            {T('关闭')}
          </button>
        </div>

        {!snap && tab !== 'preflight' && <p className="hint">{loading ? T('读取中…') : T('暂无诊断数据')}</p>}

        {snap && (
          <>
            <dl className="kv diag-kv">
              <dt>{T('版本')}</dt>
              <dd className="mono">
                CC Go {snap.appVersion} · Electron {snap.electron} · Chrome {snap.chrome} · Node {snap.node}
              </dd>
              <dt>{T('平台')}</dt>
              <dd className="mono">{snap.platform}</dd>
              <dt>{T('claude 目录')}</dt>
              <dd className="mono">{snap.claudeHome || T('（未知）')}</dd>
              <dt>{T('设置文件')}</dt>
              <dd className="mono">{snap.settingsPath}</dd>
              <dt>{T('会话')}</dt>
              <dd className="mono">{resumeId || T('（尚未创建）')}</dd>
            </dl>

            <div className="diag-actions">
              <button onClick={() => void copy(buildReport(snap, resumeId), T('诊断报告'))}>{T('复制诊断报告')}</button>
              <button
                onClick={() => void copy(resumeCmd, T('终端续聊命令'))}
                disabled={!resumeCmd}
                title={resumeCmd || T('还没有会话')}
              >
                {T('复制终端续聊命令')}
              </button>
              <button onClick={() => void load()} disabled={loading}>
                {loading ? T('刷新中…') : T('刷新')}
              </button>
              <button onClick={() => void clearAll()}>{T('清空缓冲')}</button>
            </div>
            {status && <p className="hint">{status}</p>}

            <div className="diag-tabs" role="tablist">
              <button
                role="tab"
                aria-selected={tab === 'events'}
                className={tab === 'events' ? 'active' : ''}
                onClick={() => setTab('events')}
              >
                {T('最近事件（{n}）', { n: snap.events.length })}
              </button>
              <button
                role="tab"
                aria-selected={tab === 'stderr'}
                className={tab === 'stderr' ? 'active' : ''}
                onClick={() => setTab('stderr')}
              >
                {T('stderr（{n}）', { n: snap.stderr.length })}
              </button>
              <button
                role="tab"
                aria-selected={tab === 'errors'}
                className={tab === 'errors' ? 'active' : ''}
                onClick={() => setTab('errors')}
              >
                {T('API 错误（{n}）', { n: snap.apiErrors.length })}
              </button>
              <button
                role="tab"
                aria-selected={tab === 'preflight'}
                className={tab === 'preflight' ? 'active' : ''}
                onClick={() => setTab('preflight')}
              >
                {T('预检')}
              </button>
            </div>

            {tab === 'preflight' ? (
              <div className="diag-list diag-preflight">
                {preflightError && <p className="bad">{T('预检失败：{message}', { message: preflightError })}</p>}
                {!preflight && !preflightError && <p className="hint">{T('尚未预检')}</p>}
                {preflight && <PreflightView p={preflight} />}
                <div className="diag-actions">
                  <button onClick={onReloadPreflight} disabled={loading}>
                    {T('重跑预检')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="diag-list">
                {list.length === 0 && <p className="hint">{T('暂无记录')}</p>}
                {list.map((e, i) => (
                  <div key={`${e.at}-${i}`} className="diag-entry">
                    <span className="diag-time">{e.at.slice(11, 23)}</span>
                    <span className="diag-kind">{e.kind}</span>
                    <span className="diag-text">{e.text}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {!snap && tab === 'preflight' && (
          <>
            {preflightError && <p className="bad">{T('预检失败：{message}', { message: preflightError })}</p>}
            {!preflight && !preflightError && <p className="hint">{T('尚未预检')}</p>}
            {preflight && <PreflightView p={preflight} />}
            <div className="diag-actions">
              <button onClick={onReloadPreflight} disabled={loading}>
                {T('重跑预检')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
