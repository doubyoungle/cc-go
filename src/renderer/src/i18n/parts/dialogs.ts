/**
 * 英文文案：ProjectDialogs.tsx / ProjectData.tsx / PreflightView.tsx / ExportDialog.tsx / exportHtml.tsx（key = 中文原文，与源码里 T('…') 的文案逐字一致）。
 */
export const EN: Record<string, string> = {
  // ---- ProjectDialogs.tsx：删除项目 ----
  '删除项目': 'Delete project',
  '将永久删除 {name}，此操作无法撤销。': 'This will permanently delete {name}. This cannot be undone.',
  '{count} 个会话及其对话记录将被永久删除（删除前会先把会话记录整体备份到':
    '{count} sessions and their transcripts will be permanently deleted (their transcripts are backed up first to',
  '，保留最近 10 份 / 30 天）。': ', keeping the latest 10 copies / 30 days).',
  '该项目中还有 {count} 个会话正在运行，删除项目会将其停止。':
    '{count} sessions in this project are still running; deleting the project stops them.',
  '磁盘上的文件夹不会被删除。': 'The folder on disk is not deleted.',
  '同时会从': 'The project record is also removed from',
  '中移除该项目的记录（原文件已备份到': '(the original file was backed up to ',
  '）。': ').',
  '取消': 'Cancel',
  '删除中…': 'Deleting…',
  '停止任务并删除': 'Stop tasks and delete',

  // ---- ProjectDialogs.tsx：编辑项目 ----
  '编辑项目': 'Edit project',
  '显示名称': 'Display name',
  '只改本应用侧栏里的显示名称（留空即恢复为文件夹名），不改动':
    "Only changes the display name in this app's sidebar (leave empty to restore the folder name); it does not touch",
  '或磁盘上的文件夹。': 'or the folder on disk.',
  '项目文件夹': 'Project folder',
  '打开': 'Open',
  '项目指令与项目记忆（CLAUDE.md / memory）在该目录或终端 claude 里管理。':
    'Project instructions and project memory (CLAUDE.md / memory) are managed in that folder or with claude in a terminal.',
  '保存更改': 'Save changes',

  // ---- ProjectData.tsx ----
  '将先备份当前登记表，再恢复以下项目及原有信任和 MCP 配置。确认恢复？':
    'The current registry is backed up first, then the following projects are restored along with their original trust and MCP config. Restore?',
  '已恢复 {count} 项。恢复前备份位于 {path}': 'Restored {count} items. The pre-restore backup is at {path}',
  '将先备份 ~/.claude.json，再移除以下 {count} 项登记及其信任和 MCP 配置。保留源码、会话目录和记忆。':
    '~/.claude.json is backed up first, then the following {count} registrations and their trust and MCP config are removed. Source code, session folders and memory are kept.',
  '项目数据管理': 'Project data management',
  '仅清理没有会话文件的登记。清理前自动备份 ~/.claude.json，保留项目文件和记忆。':
    'Only cleans registrations that have no session files. ~/.claude.json is backed up automatically first; project files and memory are kept.',
  '处理中…': 'Working…',
  '扫描项目数据': 'Scan project data',
  '登记 {total} · 仅登记 {registry} · 有目录无会话 {dirOnly} · 有会话 {withSessions}':
    'Registered {total} · registry only {registry} · folder without sessions {dirOnly} · with sessions {withSessions}',
  '{count} 个会话文件': '{count} session files',
  '有目录无会话': 'Folder without sessions',
  '仅登记': 'Registry only',
  '已信任': 'Trusted',
  '未信任': 'Not trusted',
  '有 MCP 配置': 'MCP config set',
  '无 MCP 配置': 'No MCP config',
  '记忆文件 {count}': 'Memory files {count}',
  '备份并清理所选登记（{count}）': 'Back up and clean selected registrations ({count})',
  '清理成功，备份位于 {path}。需要撤销时，点击下方「查看登记备份」。':
    'Cleaned. The backup is at {path}. To undo, click "View registry backups" below.',
  '恢复项目登记': 'Restore project registry',
  '清理「仅登记」和「有目录无会话」后，在这里选择备份。只列出当前缺少的项目，保留已有登记和其他配置。':
    'After cleaning "registry only" and "folder without sessions", pick a backup here. Only projects you currently lack are listed; existing registrations and other config are kept.',
  '查看登记备份': 'View registry backups',
  '暂无登记备份。': 'No registry backups yet.',
  '选择登记备份': 'Choose registry backup',
  '备份 {index}': 'Backup {index}',
  '可恢复 {count} 项 · 恢复时会一并找回原有信任和 MCP 配置。':
    '{count} items can be restored · restoring also brings back their original trust and MCP config.',
  '全选可恢复项': 'Select all restorable items',
  '恢复所选登记（{count}）': 'Restore selected registrations ({count})',
  '。如需在侧栏查看，打开「排序 → 显示空项目」。': '. To see them in the sidebar, open "Sort → Show empty projects".',

  // ---- PreflightView.tsx ----
  '设置文件': 'Settings file',
  '（未找到 settings.json）': '(settings.json not found)',
  '默认模型': 'Default model',
  '（未设置）': '(not set)',
  '供应商': 'Provider',
  '官方 Anthropic 端点': 'Official Anthropic endpoint',
  '模型列表': 'Models',
  '{count} 项（{picker} 来自 modelPicker）': '{count} models ({picker} from modelPicker)',
  '认证': 'Authentication',
  '未知': 'Unknown',
  '已登录': 'Signed in',
  '未登录': 'Not signed in',
  'CLI 版本': 'CLI version',
  '系统 {system} · SDK 自带 {bundled}': 'System {system} · bundled with SDK {bundled}',
  'Claude 目录': 'Claude folder',

  // ---- ExportDialog.tsx ----
  '没有读到可导出的历史消息': 'No conversation history to export',
  '已导出 HTML': 'HTML exported',
  '导出离线 HTML': 'Export offline HTML',
  '包含提问目录、用户消息、助手正文、代码高亮和公式。':
    'Includes a question outline, user messages, assistant text, syntax highlighting and math.',
  '包含思考记录': 'Include thinking',
  '包含工具输入与结果预览': 'Include tool inputs and result previews',
  '隐藏常见密钥和密码': 'Hide common keys and passwords',
  '自动隐藏可能有遗漏。分享前请检查私人信息和工具输出。':
    'Automatic hiding can miss things. Review private information and tool output before sharing.',
  '完成': 'Done',
  '正在导出…': 'Exporting…',
  '选择保存位置': 'Choose save location',

  // ---- exportHtml.tsx ----
  '无法内嵌公式字体': 'Could not inline the math fonts',
  '已复制': 'Copied',
  '请手动复制': 'Copy manually',
  '复制': 'Copy',
  '[已隐藏]': '[redacted]',
  '会话记录': 'Conversation log',
  '切换主题': 'Switch theme',
  '打印': 'Print',
  '{questions} 条提问 · {answers} 条回复': '{questions} questions · {answers} replies',
  '提问目录': 'Question outline',
  '用户': 'User',
  '思考': 'Thinking',
  '助手': 'Assistant',
  '失败': 'Failed',
  '无结果': 'No result'
}
