/**
 * 诊断中心（仿 PLAN §4.7 / §10.5 的轻量替代 + M5 移入的环境预检）。
 * 展示环境版本、预检结果、最近结构性事件、stderr 原文、API 错误；支持一键复制诊断报告与 `claude --resume` 命令。
 */
import { useCallback, useEffect, useState } from 'react'
import type { DiagnosticsEntry, DiagnosticsSnapshot, PreflightSnapshot } from '../../shared/types'
import { PreflightView } from './PreflightView'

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
  lines.push('## CC Desktop 诊断报告')
  lines.push(`时间: ${s.at}`)
  lines.push(`版本: CC Desktop ${s.appVersion} · Electron ${s.electron} · Chrome ${s.chrome} · Node ${s.node}`)
  lines.push(`平台: ${s.platform}`)
  lines.push(`claude 目录: ${s.claudeHome || '(未知)'}`)
  lines.push(`应用设置文件: ${s.settingsPath}`)
  lines.push(`会话: ${resumeId || s.sessionId || '(尚未创建)'}`)
  lines.push('')
  lines.push(`### 最近 API 错误（${s.apiErrors.length}）`)
  for (const e of s.apiErrors) lines.push(`${e.at} [${e.kind}] ${e.text}`)
  lines.push('')
  lines.push(`### stderr（${s.stderr.length}）`)
  for (const e of s.stderr) lines.push(`${e.at} ${e.text}`)
  lines.push('')
  lines.push(`### 最近事件（${s.events.length}）`)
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
      setStatus(`读取诊断信息失败：${(err as Error).message}`)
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
      setStatus(`已复制${label}`)
    } catch {
      setStatus(`复制${label}失败（剪贴板不可用）`)
    }
  }

  const clearAll = async (): Promise<void> => {
    await window.cc.clearDiagnostics()
    await load()
    setStatus('已清空缓冲')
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
      <div className="modal modal-diag" role="dialog" aria-modal="true" aria-label="诊断中心">
        <div className="diag-head">
          <h2>诊断中心</h2>
          <button onClick={onClose} title="关闭 (Esc)">
            关闭
          </button>
        </div>

        {!snap && tab !== 'preflight' && <p className="hint">{loading ? '读取中…' : '暂无诊断数据'}</p>}

        {snap && (
          <>
            <dl className="kv diag-kv">
              <dt>版本</dt>
              <dd className="mono">
                CC Desktop {snap.appVersion} · Electron {snap.electron} · Chrome {snap.chrome} · Node {snap.node}
              </dd>
              <dt>平台</dt>
              <dd className="mono">{snap.platform}</dd>
              <dt>claude 目录</dt>
              <dd className="mono">{snap.claudeHome || '（未知）'}</dd>
              <dt>设置文件</dt>
              <dd className="mono">{snap.settingsPath}</dd>
              <dt>会话</dt>
              <dd className="mono">{resumeId || '（尚未创建）'}</dd>
            </dl>

            <div className="diag-actions">
              <button onClick={() => void copy(buildReport(snap, resumeId), '诊断报告')}>复制诊断报告</button>
              <button
                onClick={() => void copy(resumeCmd, '终端续聊命令')}
                disabled={!resumeCmd}
                title={resumeCmd || '还没有会话'}
              >
                复制终端续聊命令
              </button>
              <button onClick={() => void load()} disabled={loading}>
                {loading ? '刷新中…' : '刷新'}
              </button>
              <button onClick={() => void clearAll()}>清空缓冲</button>
            </div>
            {status && <p className="hint">{status}</p>}

            <div className="diag-tabs" role="tablist">
              <button
                role="tab"
                aria-selected={tab === 'events'}
                className={tab === 'events' ? 'active' : ''}
                onClick={() => setTab('events')}
              >
                最近事件（{snap.events.length}）
              </button>
              <button
                role="tab"
                aria-selected={tab === 'stderr'}
                className={tab === 'stderr' ? 'active' : ''}
                onClick={() => setTab('stderr')}
              >
                stderr（{snap.stderr.length}）
              </button>
              <button
                role="tab"
                aria-selected={tab === 'errors'}
                className={tab === 'errors' ? 'active' : ''}
                onClick={() => setTab('errors')}
              >
                API 错误（{snap.apiErrors.length}）
              </button>
              <button
                role="tab"
                aria-selected={tab === 'preflight'}
                className={tab === 'preflight' ? 'active' : ''}
                onClick={() => setTab('preflight')}
              >
                预检
              </button>
            </div>

            {tab === 'preflight' ? (
              <div className="diag-list diag-preflight">
                {preflightError && <p className="bad">预检失败：{preflightError}</p>}
                {!preflight && !preflightError && <p className="hint">尚未预检</p>}
                {preflight && <PreflightView p={preflight} />}
                <div className="diag-actions">
                  <button onClick={onReloadPreflight} disabled={loading}>
                    重跑预检
                  </button>
                </div>
              </div>
            ) : (
              <div className="diag-list">
                {list.length === 0 && <p className="hint">暂无记录</p>}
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
            {preflightError && <p className="bad">预检失败：{preflightError}</p>}
            {!preflight && !preflightError && <p className="hint">尚未预检</p>}
            {preflight && <PreflightView p={preflight} />}
            <div className="diag-actions">
              <button onClick={onReloadPreflight} disabled={loading}>
                重跑预检
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
