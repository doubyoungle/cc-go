/**
 * 英文文案：Library.tsx / Reading.tsx / Markdown.tsx / ThreadSearch.tsx / main.tsx（key = 中文原文，与源码里 T('…') 的文案逐字一致）。
 */
export const EN: Record<string, string> = {
  '解锁悬停预览': 'Unlock hover preview',
  '锁定：悬停时不展开预览': 'Lock to disable hover preview',
  '本轮 {n} 次工具调用': '{n} tool calls in this turn',
  '定位助手消息': 'Jump to assistant message',
  '会话分支树': 'Session branches',
  '分支树': 'Branches',
  '当前会话所在的分支树': 'Branches of the current conversation',
  '定位当前会话': 'Locate current session',
  '定位根节点': 'Locate root',
  '原始会话': 'Original session',
  '缺少会话记录': 'Session record unavailable',
  '正在读取分支…': 'Loading branches…',
  '分支读取不完整，请重试': 'Incomplete branch list. Please retry.',
  '关系成环，已在此断开': 'Circular link cut here',
  '当前分支': 'Current',
  '暂无其他分支': 'No other branches yet',
  '重新读取分支': 'Reload branches',
  '↑ ↓ 移动 · ← 来源 · → 子分支 · Enter 打开': '↑ ↓ Move · ← Parent · → Child · Enter Open',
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

  // ---- activityGroups.ts：活动分组摘要 / 当前活动 ----
  '探索 {n} 个文件': 'Explored {n} files',
  '搜索 {n} 次': 'Searched {n} times',
  '探索 {n} 次': 'Explored {n} times',
  '修改 {n} 个文件': 'Modified {n} files',
  '修改 {n} 次': 'Modified {n} times',
  '运行 {n} 条命令': 'Ran {n} commands',
  '联网 {n} 次': '{n} web calls',
  '子代理 {n} 个': '{n} subagents',
  '其他 {n} 次': '{n} other calls',
  '执行中：{activity}': 'Running: {activity}',
  '正在执行 {name}': 'Running {name}',
  '正在执行 {name}：{target}': 'Running {name}: {target}',
  '正在搜索 {target}': 'Searching {target}',
  '正在读取 {target}': 'Reading {target}',
  '正在修改 {target}': 'Editing {target}',
  '正在运行 {target}': 'Running {target}',
  '正在联网 {target}': 'Browsing {target}',
  '正在运行子代理 {target}': 'Running subagent: {target}',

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
