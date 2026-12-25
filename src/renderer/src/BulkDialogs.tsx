/**
 * 批量管理对话框：批量删除确认。
 * 结构与 ProjectDialogs.tsx 的 DeleteProjectDialog 一致。
 */
import { useEffect, useRef } from 'react'
import { T } from './i18n'
import './project.css'

export interface BulkDeleteDialogProps {
  /** 将删除的会话数 */
  sessionCount: number
  /** 将删除的项目数 */
  projectCount: number
  /** 因正在运行而被跳过的条目数 */
  skipped: number
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}

export function BulkDeleteDialog(props: BulkDeleteDialogProps): React.JSX.Element {
  const { sessionCount, projectCount, skipped, busy, onCancel, onConfirm } = props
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
        className="modal bulk-delete-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-delete-title"
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="bulk-delete-title">{T('批量删除')}</h2>
        <p className="pd-desc">
          {T('将删除选中的 {sessions} 个会话和 {projects} 个项目。', {
            sessions: sessionCount,
            projects: projectCount
          })}
        </p>
        <p className="hint">
          {T('删除前会自动备份：会话记录可在「设置 → 路径与数据 → 已删除的会话」里恢复，项目会话记录备份在')}{' '}
          <code>backups\deleted-projects</code>。
        </p>
        {skipped > 0 && (
          <p className="pd-warn">
            <span aria-hidden="true">⚠</span>
            <span>{T('已跳过 {n} 个正在运行的会话或项目', { n: skipped })}</span>
          </p>
        )}
        <div className="modal-actions">
          <button type="button" onClick={onCancel} disabled={busy}>
            {T('取消')}
          </button>
          <button type="button" className="danger" onClick={onConfirm} disabled={busy}>
            {busy ? T('删除中…') : T('删除所选')}
          </button>
        </div>
      </div>
    </div>
  )
}
