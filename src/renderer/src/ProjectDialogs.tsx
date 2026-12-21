/**
 * 项目对话框（M5.3）：删除项目确认 / 编辑项目。
 * 文案与流程对齐 PI-Desktop 的 project.delete* / project.edit* 对话框。
 */
import { useEffect, useRef } from 'react'
import { T } from './i18n'
import './project.css'

export interface DeleteProjectDialogProps {
  name: string
  cwd: string
  /** 该项目下的会话总数 */
  sessionCount: number
  /** 该项目下正在运行的会话数 */
  runningCount: number
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}

export function DeleteProjectDialog(props: DeleteProjectDialogProps): React.JSX.Element {
  const { name, cwd, sessionCount, runningCount, busy, onCancel, onConfirm } = props
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    ref.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onCancel])

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel()
      }}
    >
      <div
        ref={ref}
        className="modal project-delete-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-delete-title"
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="project-delete-title">{T('删除项目')}</h2>
        <div className="pd-project">
          {name} · {cwd}
        </div>
        <p className="pd-desc">{T('将永久删除 {name}，此操作无法撤销。', { name })}</p>
        <p className="pd-warn">
          <span aria-hidden="true">⚠</span>
          <span>
            {T('{count} 个会话及其对话记录将被永久删除（删除前会先把会话记录整体备份到', {
              count: sessionCount
            })}{' '}
            <code>backups\deleted-projects</code>
            {T('，保留最近 10 份 / 30 天）。')}
          </span>
        </p>
        {runningCount > 0 && (
          <p className="pd-warn">
            <span aria-hidden="true">●</span>
            <span>
              {T('该项目中还有 {count} 个会话正在运行，删除项目会将其停止。', { count: runningCount })}
            </span>
          </p>
        )}
        <p className="pd-kept">{T('磁盘上的文件夹不会被删除。')}</p>
        <p className="hint">
          {T('同时会从')}{' '}
          <code>~/.claude.json</code>{' '}
          {T('中移除该项目的记录（原文件已备份到')}
          <code>%APPDATA%\cc-go\backups</code>
          {T('）。')}
        </p>
        <div className="modal-actions">
          <button type="button" onClick={onCancel} disabled={busy}>
            {T('取消')}
          </button>
          <button type="button" className="danger" onClick={onConfirm} disabled={busy}>
            {busy ? T('删除中…') : runningCount > 0 ? T('停止任务并删除') : T('删除项目')}
          </button>
        </div>
      </div>
    </div>
  )
}

export interface EditProjectDialogProps {
  /** 文件夹原名 */
  baseName: string
  cwd: string
  value: string
  onChange: (v: string) => void
  onOpenFolder: () => void
  onSave: () => void
  onCancel: () => void
}

export function EditProjectDialog(props: EditProjectDialogProps): React.JSX.Element {
  const { baseName, cwd, value, onChange, onOpenFolder, onSave, onCancel } = props

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div
        className="modal project-edit-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-edit-title"
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="project-edit-title">{T('编辑项目')}</h2>
        <label className="field-label" htmlFor="project-alias">
          {T('显示名称')}
        </label>
        <input
          id="project-alias"
          className="text-input"
          autoFocus
          value={value}
          placeholder={baseName}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onSave()
            if (e.key === 'Escape') onCancel()
          }}
        />
        <p className="hint">
          {T('只改本应用侧栏里的显示名称（留空即恢复为文件夹名），不改动')}{' '}
          <code>~/.claude</code>{' '}
          {T('或磁盘上的文件夹。')}
        </p>
        <div className="field-row">
          <span className="field-label">{T('项目文件夹')}</span>
          <code className="pd-path" title={cwd}>
            {cwd}
          </code>
          <button type="button" onClick={onOpenFolder}>
            {T('打开')}
          </button>
        </div>
        <p className="hint">{T('项目指令与项目记忆（CLAUDE.md / memory）在该目录或终端 claude 里管理。')}</p>
        <div className="modal-actions">
          <button type="button" onClick={onCancel}>
            {T('取消')}
          </button>
          <button type="button" className="primary" onClick={onSave}>
            {T('保存更改')}
          </button>
        </div>
      </div>
    </div>
  )
}
