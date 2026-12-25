/**
 * 侧栏「批量管理」操作条：已选计数 + 全选 / 取消选择 / 归档 / 恢复 / 删除 / 退出。
 * 纯展示组件：所有状态与动作由 App 通过 props 传入。
 */
import { T } from './i18n'

export interface BulkBarProps {
  /** 已选条目总数（项目 + 会话） */
  count: number
  /** 已选项目数 */
  projectCount: number
  /** 已选会话数 */
  sessionCount: number
  /** 需要归档的条目数（0 时「归档」按钮禁用） */
  archiveCount: number
  /** 需要恢复的条目数（0 时「恢复」按钮禁用） */
  restoreCount: number
  /** 是否已全选（true 时全选按钮显示「取消全选」） */
  allSelected: boolean
  busy: boolean
  onSelectAll: () => void
  onClear: () => void
  onArchive: () => void
  onRestore: () => void
  onDelete: () => void
  onExit: () => void
}

export function BulkBar(props: BulkBarProps): React.JSX.Element {
  const { count, projectCount, sessionCount, archiveCount, restoreCount, allSelected, busy } = props
  const empty = count === 0
  return (
    <div className="bulk-bar" role="group" aria-label={T('批量管理')}>
      <div className="bulk-info">
        <span className="bulk-count">{T('已选 {n} 项', { n: count })}</span>
        {count > 0 && (
          <span className="bulk-split">
            {T('项目 {p} · 会话 {s}', { p: projectCount, s: sessionCount })}
          </span>
        )}
        {empty && <span className="bulk-hint">{T('选择项目或会话后使用批量操作')}</span>}
      </div>

      <div className="bulk-actions">
        <button type="button" onClick={props.onSelectAll} disabled={busy}>
          {allSelected ? T('取消全选') : T('全选')}
        </button>
        <button type="button" onClick={props.onClear} disabled={busy || empty}>
          {T('取消选择')}
        </button>
        <button type="button" onClick={props.onArchive} disabled={busy || archiveCount === 0}>
          {T('归档 {n} 项', { n: archiveCount })}
        </button>
        <button type="button" onClick={props.onRestore} disabled={busy || restoreCount === 0}>
          {T('恢复 {n} 项', { n: restoreCount })}
        </button>
        <button
          type="button"
          className="danger"
          onClick={props.onDelete}
          disabled={busy || empty}
        >
          {T('删除所选')}
        </button>
        <button type="button" onClick={props.onExit} disabled={busy}>
          {T('退出批量')}
        </button>
      </div>

      <div className="bulk-hint">
        {T('勾选项目会归档或删除整个项目；勾选会话只影响这些会话')}
      </div>
    </div>
  )
}
