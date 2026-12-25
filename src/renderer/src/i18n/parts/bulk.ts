/**
 * 英文文案：批量管理区域（App.tsx / ProjectRow.tsx / SessionRow.tsx / BulkBar.tsx 等，key = 中文原文，与源码里 T('…') 的文案逐字一致）。
 */
export const EN: Record<string, string> = {
  // ---- 批量管理入口与工具条 ----
  '批量管理': 'Bulk actions',
  '批量': 'Bulk',
  '退出批量管理': 'Exit bulk actions',
  '退出批量': 'Exit bulk',
  '全选': 'Select all',
  '取消全选': 'Deselect all',
  '取消选择': 'Clear selection',
  '已选 {n} 项': '{n} selected',
  '项目 {p} · 会话 {s}': '{p} projects · {s} sessions',
  '选择项目或会话后使用批量操作': 'Select projects or sessions to use bulk actions',
  '勾选项目会归档或删除整个项目；勾选会话只影响这些会话': 'Checking a project archives or deletes the whole project; checking a session affects only that session',
  '选择项目': 'Select project',
  '选择会话': 'Select session',
  '已选择': 'Selected',

  // ---- 批量操作按钮 ----
  '归档 {n} 项': 'Archive {n}',
  '恢复 {n} 项': 'Restore {n}',
  '删除所选': 'Delete selected',
  '批量删除': 'Bulk delete',

  // ---- 批量删除确认弹窗 ----
  '将永久删除选中的 {sessions} 个会话和 {projects} 个项目，此操作无法撤销。': 'This permanently deletes the {sessions} selected sessions and {projects} selected projects. This cannot be undone.',
  '删除前会自动备份会话记录，可在「设置 → 路径与数据 → 已删除的会话」里恢复。': 'Session records are backed up automatically before deletion and can be restored from Settings → Paths & data → Deleted sessions.',
  '已跳过 {n} 个正在运行的会话或项目': 'Skipped {n} running sessions or projects',

  // ---- 批量操作结果提示 ----
  '批量归档完成，但有 {n} 项失败': 'Bulk archive finished, but {n} items failed',
  '批量删除完成，但有 {n} 项失败': 'Bulk delete finished, but {n} items failed',
  '批量操作失败': 'Bulk action failed',
  '已归档 {n} 项': 'Archived {n}',
  '已恢复 {n} 项': 'Restored {n}',
  '已删除 {n} 项': 'Deleted {n}'
}
