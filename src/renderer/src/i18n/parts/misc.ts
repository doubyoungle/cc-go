/**
 * 英文文案：Library.tsx / Reading.tsx / Markdown.tsx / ThreadSearch.tsx / main.tsx（key = 中文原文，与源码里 T('…') 的文案逐字一致）。
 */
export const EN: Record<string, string> = {
  // ---- Library.tsx：会话库 / 全局搜索 ----
  '搜索会话': 'Search sessions',
  '读取会话…': 'Loading sessions…',
  '读取会话失败': 'Failed to load sessions',
  '正在搜索正文…': 'Searching message text…',
  '搜索失败': 'Search failed',
  '快速切换最近会话，或输入关键词搜索': 'Quickly switch recent sessions, or type to search',
  '搜索项目、会话标题及对话正文': 'Search projects, session titles and message text',
  '{n} 项结果': '{n} results',
  '最近会话': 'Recent sessions',
  '项目': 'Project',
  '已归档': 'Archived',
  '{n} 条消息': '{n} messages',
  '没有匹配的项目或会话': 'No matching projects or sessions',
  '↑ ↓ 选择　 Enter 打开　 Esc 关闭　 ·　仅在本机搜索': '↑ ↓ Select　 Enter Open　 Esc Close　 ·　Local search only',

  // ---- Reading.tsx：执行步骤折叠 / 复制按钮 / 侧栏拖拽 ----
  '{n} 次工具调用': '{n} tool calls',
  '{n} 段思考': '{n} thinking blocks',
  '执行中…': 'Running…',
  '{n} 次失败': '{n} failed',
  '有调用未返回': 'A call never returned',
  '已复制': 'Copied',
  '复制失败': 'Copy failed',
  '复制消息': 'Copy message',
  '调整侧栏宽度': 'Resize sidebar',
  '拖动调整侧栏宽度，双击还原': 'Drag to resize the sidebar, double-click to reset',

  // ---- Markdown.tsx：离线模式下的图片占位 ----
  '图片': 'Image',

  // ---- ThreadSearch.tsx：会话内查找 / 提问导航 ----
  '查找对话正文': 'Find in conversation',
  '上一处 (Shift+Enter)': 'Previous match (Shift+Enter)',
  '下一处 (Enter)': 'Next match (Enter)',
  '关闭查找 (Esc)': 'Close find (Esc)',
  '按提问跳转': 'Jump to a question',
  '第 {n} 条提问': 'Question {n}',
  '第 {n} 条提问 {text}': 'Question {n}: {text}',

  // ---- main.tsx：启动失败 ----
  '找不到 #root 容器': 'Cannot find the #root container'
}
